import csv
import zipfile
import io
from pathlib import Path
from datetime import datetime
from typing import Optional, Callable
from sqlalchemy.orm import Session
from sqlalchemy import text
import psycopg2
from psycopg2 import sql as psql

from ..models import Stop, Route, Calendar, Trip, StopTime, FeedInfo, Shape, Dataset
from ..database import engine, Base


class GtfsLoader:
    """Serwis do ładowania danych GTFS do bazy danych"""

    def __init__(self, db: Session, progress_callback: Optional[Callable[[int, int, str], None]] = None):
        self.db = db
        self.progress_callback = progress_callback
        self.dataset_id = None  # ID aktywnego datasetu

    def _report_progress(self, current: int, total: int, message: str):
        """Raportuje postęp ładowania"""
        if self.progress_callback:
            self.progress_callback(current, total, message)

    def _count_lines(self, zf: zipfile.ZipFile, filename: str) -> int:
        """Zlicza linie w pliku ZIP (bez nagłówka)"""
        if filename not in zf.namelist():
            return 0
        with zf.open(filename) as f:
            return sum(1 for _ in f) - 1  # -1 dla nagłówka

    def load_from_zip(self, zip_path: Path, dataset_name: str = None, replace_primary: bool = True) -> dict:
        """
        Ładuje dane GTFS z pliku ZIP do bazy danych.

        Args:
            zip_path: Ścieżka do pliku ZIP
            dataset_name: Nazwa datasetu (opcjonalna, domyślnie z nazwy pliku)
            replace_primary: Czy zastąpić główny dataset (True) czy dodać nowy (False)

        Returns:
            dict ze statystykami i dataset_id
        """
        stats = {}

        self._report_progress(0, 100, "Analizowanie pliku GTFS...")

        with zipfile.ZipFile(zip_path, 'r') as zf:
            # Zlicz rekordy dla stop_times (największy plik)
            stop_times_count = self._count_lines(zf, 'stop_times.txt')
            shapes_count = self._count_lines(zf, 'shapes.txt')
            trips_count = self._count_lines(zf, 'trips.txt')

            # Pobierz info o feedzie
            feed_info = self._read_feed_info(zf)

        # Utwórz lub znajdź dataset
        if dataset_name is None:
            dataset_name = zip_path.stem  # Nazwa pliku bez rozszerzenia

        self._report_progress(2, 100, "Przygotowywanie datasetu...")

        if replace_primary:
            # Usuń poprzedni główny dataset
            self._delete_primary_dataset()

        # Sprawdź czy dataset o tej nazwie już istnieje
        existing_dataset = self.db.query(Dataset).filter(Dataset.name == dataset_name).first()
        if existing_dataset:
            # Usuń istniejący dataset o tej samej nazwie (wraz z danymi przez CASCADE)
            print(f"[LOADER] Dataset '{dataset_name}' już istnieje (id={existing_dataset.id}), usuwam...")
            self._report_progress(2, 100, f"Usuwanie istniejącego datasetu '{dataset_name}'...")
            self.db.query(Dataset).filter(Dataset.id == existing_dataset.id).delete()
            self.db.commit()

        # Sprawdź czy są jakiekolwiek datasety - jeśli nie, ustaw jako główny
        existing_datasets = self.db.query(Dataset).count()
        should_be_primary = replace_primary or (existing_datasets == 0)

        # Utwórz nowy dataset
        dataset = Dataset(
            name=dataset_name,
            source_file=zip_path.name,
            source_type='schedule' if 'schedule' in zip_path.name.lower() else 'gtfs',
            feed_start_date=feed_info.get('feed_start_date'),
            feed_end_date=feed_info.get('feed_end_date'),
            feed_version=feed_info.get('feed_version'),
            is_primary=should_be_primary
        )
        self.db.add(dataset)
        self.db.commit()  # Zapisz dataset do bazy
        self.db.refresh(dataset)  # Odśwież obiekt z bazy
        self.dataset_id = dataset.id

        # Weryfikacja że dataset istnieje
        verify = self.db.execute(text(f"SELECT id FROM datasets WHERE id = {self.dataset_id}")).fetchone()
        if not verify:
            raise Exception(f"Dataset {self.dataset_id} nie został zapisany do bazy!")
        print(f"[LOADER] Dataset {self.dataset_id} utworzony i zweryfikowany")

        self._report_progress(5, 100, "Wyłączanie indeksów...")
        self._disable_indexes()

        # Ponowna weryfikacja po disable_indexes
        verify2 = self.db.execute(text(f"SELECT id FROM datasets WHERE id = {self.dataset_id}")).fetchone()
        if not verify2:
            raise Exception(f"Dataset {self.dataset_id} zniknął po disable_indexes!")
        print(f"[LOADER] Dataset {self.dataset_id} nadal istnieje po disable_indexes")

        with zipfile.ZipFile(zip_path, 'r') as zf:
            # Kolejność ładowania jest ważna (zależności)

            # 1. Stops
            self._report_progress(6, 100, "Ładowanie przystanków...")
            if 'stops.txt' in zf.namelist():
                stats['stops'] = self._load_stops(zf)

            # 2. Routes
            self._report_progress(8, 100, "Ładowanie linii...")
            if 'routes.txt' in zf.namelist():
                stats['routes'] = self._load_routes(zf)

            # 3. Calendar
            self._report_progress(10, 100, "Ładowanie kalendarza...")
            if 'calendar.txt' in zf.namelist():
                stats['calendar'] = self._load_calendar(zf)

            # 4. Trips
            self._report_progress(12, 100, f"Ładowanie {trips_count:,} podróży...")
            if 'trips.txt' in zf.namelist():
                stats['trips'] = self._load_trips(zf, trips_count)

            # 5. Stop Times (największy plik - batch insert z COPY)
            self._report_progress(20, 100, f"Ładowanie {stop_times_count:,} czasów odjazdów...")
            if 'stop_times.txt' in zf.namelist():
                stats['stop_times'] = self._load_stop_times_fast(zf, stop_times_count)

            # 6. Shapes
            self._report_progress(85, 100, f"Ładowanie {shapes_count:,} punktów kształtów...")
            if 'shapes.txt' in zf.namelist():
                stats['shapes'] = self._load_shapes_fast(zf, shapes_count)

            # 7. Feed Info (do tabeli feed_info - dla kompatybilności)
            self._report_progress(95, 100, "Ładowanie informacji o feedzie...")
            if 'feed_info.txt' in zf.namelist() and replace_primary:
                self._clear_feed_info()
                stats['feed_info'] = self._load_feed_info(zf)

        self._report_progress(96, 100, "Odbudowywanie indeksów...")
        self._rebuild_indexes()

        # Zaktualizuj statystyki datasetu
        dataset.routes_count = stats.get('routes', 0)
        dataset.stops_count = stats.get('stops', 0)
        dataset.trips_count = stats.get('trips', 0)
        dataset.stop_times_count = stats.get('stop_times', 0)

        self._report_progress(99, 100, "Finalizowanie...")
        self.db.commit()

        stats['dataset_id'] = self.dataset_id
        stats['dataset_name'] = dataset_name

        self._report_progress(100, 100, "Zakończono ładowanie")
        return stats

    def _read_feed_info(self, zf: zipfile.ZipFile) -> dict:
        """Odczytuje informacje o feedzie bez zapisywania do bazy"""
        if 'feed_info.txt' not in zf.namelist():
            return {}

        with zf.open('feed_info.txt') as f:
            reader = csv.DictReader(line.decode('utf-8-sig') for line in f)
            for row in reader:
                return {
                    'feed_publisher_name': row.get('feed_publisher_name', ''),
                    'feed_start_date': row.get('feed_start_date', ''),
                    'feed_end_date': row.get('feed_end_date', ''),
                    'feed_version': row.get('feed_version', '')
                }
        return {}

    def _delete_primary_dataset(self):
        """Usuwa główny dataset (CASCADE usunie wszystkie powiązane dane)"""
        self.db.execute(text("DELETE FROM datasets WHERE is_primary = TRUE"))
        self.db.commit()

    def _clear_feed_info(self):
        """Czyści tabelę feed_info"""
        self.db.execute(text("TRUNCATE TABLE feed_info CASCADE"))
        self.db.commit()

    def _disable_indexes(self):
        """Wyłącza indeksy na tabelach dla szybszego ładowania"""
        # Usuwamy indeksy które nie są PRIMARY KEY
        indexes_to_drop = [
            "idx_stop_times_trip_seq",
            "ix_stop_times_trip_id",
            "ix_stop_times_stop_id",
            "idx_shape_id_seq",
            "ix_shapes_shape_id",
            "ix_trips_trip_id",
            "ix_trips_route_id",
            "ix_trips_service_id",
        ]
        for idx_name in indexes_to_drop:
            try:
                self.db.execute(text(f"DROP INDEX IF EXISTS {idx_name}"))
                self.db.commit()
            except Exception:
                self.db.rollback()

    def _rebuild_indexes(self):
        """Odbudowuje indeksy po załadowaniu danych"""
        indexes_to_create = [
            "CREATE INDEX IF NOT EXISTS idx_stop_times_trip_seq ON stop_times(trip_id, stop_sequence)",
            "CREATE INDEX IF NOT EXISTS ix_stop_times_trip_id ON stop_times(trip_id)",
            "CREATE INDEX IF NOT EXISTS ix_stop_times_stop_id ON stop_times(stop_id)",
            "CREATE INDEX IF NOT EXISTS idx_shape_id_seq ON shapes(shape_id, shape_pt_sequence)",
            "CREATE INDEX IF NOT EXISTS ix_shapes_shape_id ON shapes(shape_id)",
            "CREATE INDEX IF NOT EXISTS ix_trips_trip_id ON trips(trip_id)",
            "CREATE INDEX IF NOT EXISTS ix_trips_route_id ON trips(route_id)",
            "CREATE INDEX IF NOT EXISTS ix_trips_service_id ON trips(service_id)",
        ]
        for sql in indexes_to_create:
            try:
                self.db.execute(text(sql))
                self.db.commit()
            except Exception:
                self.db.rollback()

    def _clear_tables(self):
        """Czyści wszystkie tabele GTFS - DEPRECATED, używaj delete_primary_dataset"""
        self.db.execute(text("TRUNCATE TABLE stop_times, trips, calendar, routes, stops, feed_info, shapes CASCADE"))
        self.db.execute(text("DELETE FROM datasets"))
        self.db.commit()

    def _load_stops(self, zf: zipfile.ZipFile) -> int:
        """Ładuje przystanki wraz z danymi o miastach z stops_ext.txt"""
        # Najpierw wczytaj dane rozszerzone (miasto, ulica)
        stops_ext = {}
        if 'stops_ext.txt' in zf.namelist():
            with zf.open('stops_ext.txt') as f:
                reader = csv.DictReader(line.decode('utf-8-sig') for line in f)
                for row in reader:
                    stop_id = row.get('stop_id', '')
                    stops_ext[stop_id] = {
                        'city': row.get('city', ''),
                        'street': row.get('street', '')
                    }

        count = 0
        with zf.open('stops.txt') as f:
            reader = csv.DictReader(line.decode('utf-8-sig') for line in f)
            batch = []

            for row in reader:
                stop_id = row.get('stop_id', '')
                ext_data = stops_ext.get(stop_id, {})

                batch.append({
                    'dataset_id': self.dataset_id,
                    'stop_id': stop_id,
                    'stop_code': row.get('stop_code', ''),
                    'stop_name': row.get('stop_name', ''),
                    'stop_lat': float(row.get('stop_lat', 0) or 0),
                    'stop_lon': float(row.get('stop_lon', 0) or 0),
                    'stop_url': row.get('stop_url', ''),
                    'city': ext_data.get('city', ''),
                    'street': ext_data.get('street', '')
                })
                count += 1

                if len(batch) >= 1000:
                    self.db.execute(Stop.__table__.insert(), batch)
                    self.db.commit()
                    batch = []

            if batch:
                self.db.execute(Stop.__table__.insert(), batch)
                self.db.commit()

        return count

    def _load_routes(self, zf: zipfile.ZipFile) -> int:
        """Ładuje linie/trasy"""
        count = 0
        with zf.open('routes.txt') as f:
            reader = csv.DictReader(line.decode('utf-8-sig') for line in f)
            batch = []

            for row in reader:
                batch.append({
                    'dataset_id': self.dataset_id,
                    'route_id': row.get('route_id', ''),
                    'agency_id': row.get('agency_id', ''),
                    'route_short_name': row.get('route_short_name', ''),
                    'route_long_name': row.get('route_long_name', ''),
                    'route_desc': row.get('route_desc', ''),
                    'route_type': int(row.get('route_type', 0) or 0),
                    'route_url': row.get('route_url', ''),
                    'route_color': row.get('route_color', ''),
                    'route_text_color': row.get('route_text_color', '')
                })
                count += 1

            if batch:
                self.db.execute(Route.__table__.insert(), batch)
                self.db.commit()

        return count

    def _load_calendar(self, zf: zipfile.ZipFile) -> int:
        """Ładuje kalendarz serwisów"""
        count = 0
        with zf.open('calendar.txt') as f:
            reader = csv.DictReader(line.decode('utf-8-sig') for line in f)
            batch = []

            for row in reader:
                batch.append({
                    'dataset_id': self.dataset_id,
                    'service_id': row.get('service_id', ''),
                    'monday': int(row.get('monday', 0) or 0),
                    'tuesday': int(row.get('tuesday', 0) or 0),
                    'wednesday': int(row.get('wednesday', 0) or 0),
                    'thursday': int(row.get('thursday', 0) or 0),
                    'friday': int(row.get('friday', 0) or 0),
                    'saturday': int(row.get('saturday', 0) or 0),
                    'sunday': int(row.get('sunday', 0) or 0),
                    'start_date': row.get('start_date', ''),
                    'end_date': row.get('end_date', '')
                })
                count += 1

            if batch:
                self.db.execute(Calendar.__table__.insert(), batch)
                self.db.commit()

        return count

    def _load_trips(self, zf: zipfile.ZipFile, total_count: int = 0) -> int:
        """Ładuje podróże z użyciem PostgreSQL COPY"""
        raw_conn = engine.raw_connection()
        try:
            cursor = raw_conn.cursor()
            count = 0
            batch_size = 50000

            with zf.open('trips.txt') as f:
                reader = csv.DictReader(line.decode('utf-8-sig') for line in f)

                buffer = io.StringIO()
                batch_count = 0

                for row in reader:
                    # Escapuj tabulatory i newline w headsign
                    headsign = (row.get('trip_headsign', '') or '').replace('\t', ' ').replace('\n', ' ')
                    short_name = (row.get('trip_short_name', '') or '').replace('\t', ' ').replace('\n', ' ')

                    line = f"{self.dataset_id}\t{row.get('route_id', '')}\t{row.get('service_id', '')}\t{row.get('trip_id', '')}\t{headsign}\t{short_name}\t{int(row.get('direction_id', 0) or 0)}\t{row.get('shape_id', '')}\n"
                    buffer.write(line)
                    count += 1
                    batch_count += 1

                    if batch_count >= batch_size:
                        buffer.seek(0)
                        cursor.copy_from(
                            buffer,
                            'trips',
                            columns=('dataset_id', 'route_id', 'service_id', 'trip_id', 'trip_headsign', 'trip_short_name', 'direction_id', 'shape_id'),
                            sep='\t'
                        )
                        raw_conn.commit()

                        buffer = io.StringIO()
                        batch_count = 0

                        if total_count > 0:
                            progress = 12 + int((count / total_count) * 8)
                            self._report_progress(progress, 100, f"Ładowanie podróży: {count:,}/{total_count:,}")

                if batch_count > 0:
                    buffer.seek(0)
                    cursor.copy_from(
                        buffer,
                        'trips',
                        columns=('dataset_id', 'route_id', 'service_id', 'trip_id', 'trip_headsign', 'trip_short_name', 'direction_id', 'shape_id'),
                        sep='\t'
                    )
                    raw_conn.commit()

            cursor.close()
        finally:
            raw_conn.close()

        return count

    def _load_stop_times_fast(self, zf: zipfile.ZipFile, total_count: int = 0) -> int:
        """Ładuje czasy odjazdów z użyciem PostgreSQL COPY (10-50x szybsze niż INSERT)"""
        # Użyj surowego połączenia psycopg2 dla COPY
        raw_conn = engine.raw_connection()
        try:
            cursor = raw_conn.cursor()
            count = 0
            batch_size = 100000  # Większy batch dla COPY

            with zf.open('stop_times.txt') as f:
                reader = csv.DictReader(line.decode('utf-8-sig') for line in f)

                # Bufor dla COPY
                buffer = io.StringIO()
                batch_count = 0

                for row in reader:
                    # Format CSV dla COPY: dataset_id,trip_id,arrival_time,departure_time,stop_id,stop_sequence,pickup_type,drop_off_type
                    line = f"{self.dataset_id}\t{row.get('trip_id', '')}\t{row.get('arrival_time', '')}\t{row.get('departure_time', '')}\t{row.get('stop_id', '')}\t{int(row.get('stop_sequence', 0) or 0)}\t{int(row.get('pickup_type', 0) or 0)}\t{int(row.get('drop_off_type', 0) or 0)}\n"
                    buffer.write(line)
                    count += 1
                    batch_count += 1

                    if batch_count >= batch_size:
                        # Wykonaj COPY
                        buffer.seek(0)
                        cursor.copy_from(
                            buffer,
                            'stop_times',
                            columns=('dataset_id', 'trip_id', 'arrival_time', 'departure_time', 'stop_id', 'stop_sequence', 'pickup_type', 'drop_off_type'),
                            sep='\t'
                        )
                        raw_conn.commit()

                        # Reset bufora
                        buffer = io.StringIO()
                        batch_count = 0

                        if total_count > 0:
                            progress = 20 + int((count / total_count) * 65)
                            self._report_progress(progress, 100, f"Ładowanie czasów odjazdów: {count:,}/{total_count:,}")

                # Ostatni batch
                if batch_count > 0:
                    buffer.seek(0)
                    cursor.copy_from(
                        buffer,
                        'stop_times',
                        columns=('dataset_id', 'trip_id', 'arrival_time', 'departure_time', 'stop_id', 'stop_sequence', 'pickup_type', 'drop_off_type'),
                        sep='\t'
                    )
                    raw_conn.commit()

            cursor.close()
        finally:
            raw_conn.close()

        return count

    def _load_shapes_fast(self, zf: zipfile.ZipFile, total_count: int = 0) -> int:
        """Ładuje kształty tras z użyciem PostgreSQL COPY"""
        raw_conn = engine.raw_connection()
        try:
            cursor = raw_conn.cursor()
            count = 0
            batch_size = 100000

            with zf.open('shapes.txt') as f:
                reader = csv.DictReader(line.decode('utf-8-sig') for line in f)

                buffer = io.StringIO()
                batch_count = 0

                for row in reader:
                    lat = float(row.get('shape_pt_lat', 0) or 0)
                    lon = float(row.get('shape_pt_lon', 0) or 0)
                    seq = int(row.get('shape_pt_sequence', 0) or 0)

                    line = f"{self.dataset_id}\t{row.get('shape_id', '')}\t{lat}\t{lon}\t{seq}\n"
                    buffer.write(line)
                    count += 1
                    batch_count += 1

                    if batch_count >= batch_size:
                        buffer.seek(0)
                        cursor.copy_from(
                            buffer,
                            'shapes',
                            columns=('dataset_id', 'shape_id', 'shape_pt_lat', 'shape_pt_lon', 'shape_pt_sequence'),
                            sep='\t'
                        )
                        raw_conn.commit()

                        buffer = io.StringIO()
                        batch_count = 0

                        if total_count > 0:
                            progress = 85 + int((count / total_count) * 10)
                            self._report_progress(progress, 100, f"Ładowanie kształtów: {count:,}/{total_count:,}")

                if batch_count > 0:
                    buffer.seek(0)
                    cursor.copy_from(
                        buffer,
                        'shapes',
                        columns=('dataset_id', 'shape_id', 'shape_pt_lat', 'shape_pt_lon', 'shape_pt_sequence'),
                        sep='\t'
                    )
                    raw_conn.commit()

            cursor.close()
        finally:
            raw_conn.close()

        return count

    def _load_feed_info(self, zf: zipfile.ZipFile) -> int:
        """Ładuje informacje o feedzie"""
        count = 0
        with zf.open('feed_info.txt') as f:
            reader = csv.DictReader(line.decode('utf-8-sig') for line in f)

            for row in reader:
                feed_info = FeedInfo(
                    feed_publisher_name=row.get('feed_publisher_name', ''),
                    feed_start_date=row.get('feed_start_date', ''),
                    feed_end_date=row.get('feed_end_date', ''),
                    feed_version=row.get('feed_version', ''),
                    loaded_at=datetime.utcnow()
                )
                self.db.add(feed_info)
                count += 1

        return count
