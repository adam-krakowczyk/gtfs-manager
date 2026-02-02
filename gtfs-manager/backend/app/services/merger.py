import os
import csv
import zipfile
from pathlib import Path
from typing import Any, Dict, List, Tuple, Set
import tempfile
import shutil

from ..config import GTFS_RAW_DIR, GTFS_MERGED_DIR


class GtfsMerger:
    """Serwis do łączenia wielu paczek GTFS w jedną"""

    def __init__(self, zip_files: List[Path]):
        self.zip_files = sorted(zip_files)  # Sortowane chronologicznie
        self.temp_dirs: List[Path] = []

    def __enter__(self):
        return self

    def __exit__(self, exc_type, exc_val, exc_tb):
        # Cleanup temp directories
        for temp_dir in self.temp_dirs:
            if temp_dir.exists():
                shutil.rmtree(temp_dir)

    def extract_all(self) -> List[Path]:
        """Rozpakowuje wszystkie pliki ZIP do katalogów tymczasowych"""
        extracted_dirs = []

        for zip_file in self.zip_files:
            temp_dir = Path(tempfile.mkdtemp())
            self.temp_dirs.append(temp_dir)

            with zipfile.ZipFile(zip_file, 'r') as zf:
                zf.extractall(temp_dir)

            extracted_dirs.append(temp_dir)

        return extracted_dirs

    def get_package_prefix(self, zip_path: Path) -> str:
        """Generuje prefix z nazwy pliku"""
        name = zip_path.stem
        parts = name.split('_')
        if len(parts) >= 4:
            return f"p{parts[-2]}_{parts[-1]}"
        return f"p{name[-8:]}"

    def read_csv(self, filepath: Path) -> Tuple[List[str], List[Dict]]:
        """Wczytuje plik CSV"""
        if not filepath.exists():
            return [], []

        with open(filepath, 'r', encoding='utf-8-sig') as f:
            reader = csv.DictReader(f)
            headers = reader.fieldnames or []
            rows = list(reader)
        return headers, rows

    def write_csv(self, filepath: Path, headers: List[str], rows: List[Dict]):
        """Zapisuje plik CSV"""
        if not headers or not rows:
            return

        with open(filepath, 'w', encoding='utf-8', newline='') as f:
            writer = csv.DictWriter(f, fieldnames=headers, extrasaction='ignore')
            writer.writeheader()
            writer.writerows(rows)

    def _write_csv_with_headers(self, filepath: Path, headers: List[str], rows: List[Dict]):
        """Zapisuje plik CSV zawsze z nagłówkami, nawet jeśli rows jest puste"""
        if not headers:
            return

        with open(filepath, 'w', encoding='utf-8', newline='') as f:
            writer = csv.DictWriter(f, fieldnames=headers, extrasaction='ignore')
            writer.writeheader()
            if rows:
                writer.writerows(rows)

    def merge(self, output_name: str = None) -> Tuple[Path, Dict]:
        """Główna metoda łącząca paczki GTFS. Zwraca (ścieżka_zip, statystyki)"""
        extracted_dirs = self.extract_all()
        prefixes = [self.get_package_prefix(zf) for zf in self.zip_files]

        # Statystyki
        stats = {
            "routes": 0,
            "stops": 0,
            "trips": 0,
            "stop_times": 0,
            "calendar": 0,
            "feed_start_date": None,
            "feed_end_date": None,
            "feed_version": None,
            "details": {
                "source_files": [zf.name for zf in self.zip_files],
                "prefixes": prefixes
            }
        }

        # Katalog wyjściowy
        if output_name is None:
            output_name = f"merged_{prefixes[0]}_{prefixes[-1]}"

        output_dir = GTFS_MERGED_DIR / output_name
        output_dir.mkdir(parents=True, exist_ok=True)

        # Mapowanie trip_id
        trip_id_mapping: Dict[Tuple[str, str], str] = {}

        # 1. Łączenie calendar.txt
        all_calendar = []
        headers = []
        for prefix, dir_path in zip(prefixes, extracted_dirs):
            h, rows = self.read_csv(dir_path / 'calendar.txt')
            if h:
                headers = h
            for row in rows:
                row['service_id'] = f"{prefix}_{row['service_id']}"
                all_calendar.append(row)
        self.write_csv(output_dir / 'calendar.txt', headers, all_calendar)
        stats["calendar"] = len(all_calendar)

        # 1b. Łączenie calendar_dates.txt (wyjątki kalendarzowe)
        all_calendar_dates = []
        calendar_dates_headers = ['service_id', 'date', 'exception_type']
        for prefix, dir_path in zip(prefixes, extracted_dirs):
            h, rows = self.read_csv(dir_path / 'calendar_dates.txt')
            if h:
                calendar_dates_headers = h
            for row in rows:
                row['service_id'] = f"{prefix}_{row['service_id']}"
                all_calendar_dates.append(row)
        # Zawsze twórz plik calendar_dates.txt, nawet pusty (z nagłówkami)
        self._write_csv_with_headers(output_dir / 'calendar_dates.txt', calendar_dates_headers, all_calendar_dates)

        # 2. Łączenie trips.txt z zachowaniem trip_id dla identycznych tripów
        all_trips = []
        headers = []
        # Mapowanie: oryginalny trip_id -> przydzielony trip_id (dla zachowania stabilności)
        # Klucz: oryginalny trip_id (bez prefiksu)
        # Wartość: przydzielony trip_id
        stable_trip_ids: Dict[str, str] = {}

        for prefix, dir_path in zip(prefixes, extracted_dirs):
            h, rows = self.read_csv(dir_path / 'trips.txt')
            if h:
                headers = h
            for row in rows:
                old_trip_id = row['trip_id']
                old_service_id = row['service_id']

                # Sprawdź czy ten trip_id już był przydzielony (z wcześniejszej paczki)
                if old_trip_id in stable_trip_ids:
                    # Użyj istniejącego trip_id (z pierwszej paczki gdzie wystąpił)
                    new_trip_id = stable_trip_ids[old_trip_id]
                else:
                    # Pierwszy raz widzimy ten trip - użyj oryginalnego ID (bez prefiksu)
                    new_trip_id = old_trip_id
                    stable_trip_ids[old_trip_id] = new_trip_id

                row['trip_id'] = new_trip_id
                row['service_id'] = f"{prefix}_{old_service_id}"
                trip_id_mapping[(prefix, old_trip_id)] = new_trip_id
                all_trips.append(row)
        self.write_csv(output_dir / 'trips.txt', headers, all_trips)
        stats["trips"] = len(all_trips)

        # 3. Łączenie stop_times.txt (duży plik - strumieniowo)
        stats["stop_times"] = self._merge_stop_times(prefixes, extracted_dirs, trip_id_mapping, output_dir)

        # 4. Deduplikacja shapes.txt
        self._dedupe_shapes(extracted_dirs, output_dir)

        # 5. Deduplikacja pozostałych plików
        dedupe_files = [
            ('agency.txt', 'agency_id'),
            ('stops.txt', 'stop_id'),
            ('routes.txt', 'route_id'),
            ('fare_attributes.txt', 'fare_id'),
            ('stops_ext.txt', 'stop_id'),
            ('routes_ext.txt', 'route_id'),
        ]

        for filename, key_col in dedupe_files:
            count = self._dedupe_file(extracted_dirs, output_dir, filename, key_col)
            if filename == 'stops.txt':
                stats["stops"] = count
            elif filename == 'routes.txt':
                stats["routes"] = count

        # 6. Łączenie trips_ext.txt
        self._merge_with_trip_mapping(prefixes, extracted_dirs, trip_id_mapping, output_dir, 'trips_ext.txt')

        # 7. Łączenie trip_order_ext.txt
        self._merge_with_trip_mapping(prefixes, extracted_dirs, trip_id_mapping, output_dir, 'trip_order_ext.txt')

        # 8. Łączenie service_ext.txt
        all_service_ext = []
        headers = []
        for prefix, dir_path in zip(prefixes, extracted_dirs):
            h, rows = self.read_csv(dir_path / 'service_ext.txt')
            if h:
                headers = h
            for row in rows:
                if 'service_id' in row:
                    row['service_id'] = f"{prefix}_{row['service_id']}"
                all_service_ext.append(row)
        if all_service_ext:
            self.write_csv(output_dir / 'service_ext.txt', headers, all_service_ext)

        # 9. Tworzenie feed_info.txt
        feed_info = self._create_feed_info(extracted_dirs, output_dir)
        stats["feed_start_date"] = feed_info.get("feed_start_date")
        stats["feed_end_date"] = feed_info.get("feed_end_date")
        stats["feed_version"] = feed_info.get("feed_version")

        # 10. Kopiowanie pozostałych plików (deduplikacja)
        for filename in ['communities_ext.txt', 'contracts_ext.txt', 'operators_ext.txt',
                         'stop_vehicle_type_ext.txt', 'stops_attributes_ext.txt', 'vehicles_ext.txt']:
            self._dedupe_file(extracted_dirs, output_dir, filename, None)

        # Tworzenie archiwum ZIP
        zip_path = GTFS_MERGED_DIR / f"{output_name}.zip"
        with zipfile.ZipFile(zip_path, 'w', zipfile.ZIP_DEFLATED) as zf:
            for file_path in output_dir.glob('*.txt'):
                zf.write(file_path, file_path.name)

        return zip_path, stats

    def _merge_stop_times(self, prefixes, extracted_dirs, trip_id_mapping, output_dir) -> int:
        """Łączy stop_times.txt strumieniowo. Zwraca liczbę rekordów."""
        output_path = output_dir / 'stop_times.txt'
        headers = None
        first = True
        count = 0

        with open(output_path, 'w', encoding='utf-8', newline='') as out_f:
            writer = None

            for prefix, dir_path in zip(prefixes, extracted_dirs):
                filepath = dir_path / 'stop_times.txt'
                if not filepath.exists():
                    continue

                with open(filepath, 'r', encoding='utf-8-sig') as in_f:
                    reader = csv.DictReader(in_f)

                    if first:
                        headers = reader.fieldnames
                        writer = csv.DictWriter(out_f, fieldnames=headers, extrasaction='ignore')
                        writer.writeheader()
                        first = False

                    for row in reader:
                        old_trip_id = row['trip_id']
                        new_trip_id = trip_id_mapping.get((prefix, old_trip_id))
                        if new_trip_id:
                            row['trip_id'] = new_trip_id
                            writer.writerow(row)
                            count += 1

        return count

    def _merge_with_trip_mapping(self, prefixes, extracted_dirs, trip_id_mapping, output_dir, filename):
        """Łączy plik z przemapowaniem trip_id"""
        output_path = output_dir / filename
        headers = None
        first = True

        with open(output_path, 'w', encoding='utf-8', newline='') as out_f:
            writer = None

            for prefix, dir_path in zip(prefixes, extracted_dirs):
                filepath = dir_path / filename
                if not filepath.exists():
                    continue

                with open(filepath, 'r', encoding='utf-8-sig') as in_f:
                    reader = csv.DictReader(in_f)

                    if first:
                        headers = reader.fieldnames
                        if headers:
                            writer = csv.DictWriter(out_f, fieldnames=headers, extrasaction='ignore')
                            writer.writeheader()
                            first = False

                    if writer:
                        for row in reader:
                            old_trip_id = row.get('trip_id', '')
                            new_trip_id = trip_id_mapping.get((prefix, old_trip_id))
                            if new_trip_id:
                                row['trip_id'] = new_trip_id
                                writer.writerow(row)

    def _dedupe_shapes(self, extracted_dirs, output_dir):
        """Deduplikuje shapes.txt"""
        seen = set()
        output_path = output_dir / 'shapes.txt'
        headers = None
        first = True

        with open(output_path, 'w', encoding='utf-8', newline='') as out_f:
            writer = None

            for dir_path in extracted_dirs:
                filepath = dir_path / 'shapes.txt'
                if not filepath.exists():
                    continue

                with open(filepath, 'r', encoding='utf-8-sig') as in_f:
                    reader = csv.DictReader(in_f)

                    if first:
                        headers = reader.fieldnames
                        writer = csv.DictWriter(out_f, fieldnames=headers, extrasaction='ignore')
                        writer.writeheader()
                        first = False

                    for row in reader:
                        key = (row.get('shape_id', ''), row.get('shape_pt_sequence', ''))
                        if key not in seen:
                            seen.add(key)
                            writer.writerow(row)

    def _dedupe_file(self, extracted_dirs, output_dir, filename, key_column) -> int:
        """Deduplikuje plik na podstawie klucza. Zwraca liczbę unikalnych rekordów."""
        seen = set()
        unique_rows = []
        headers = []

        for dir_path in extracted_dirs:
            h, rows = self.read_csv(dir_path / filename)
            if h:
                headers = h

            for row in rows:
                if key_column and key_column in row:
                    key = row[key_column]
                else:
                    key = tuple(sorted(row.items()))

                if key not in seen:
                    seen.add(key)
                    unique_rows.append(row)

        if unique_rows:
            self.write_csv(output_dir / filename, headers, unique_rows)

        return len(unique_rows)

    def _create_feed_info(self, extracted_dirs, output_dir) -> Dict:
        """Tworzy feed_info.txt z pełnym zakresem dat. Zwraca dane feed_info."""
        min_date = None
        max_date = None

        for dir_path in extracted_dirs:
            h, rows = self.read_csv(dir_path / 'feed_info.txt')
            for row in rows:
                start = row.get('feed_start_date', '')
                end = row.get('feed_end_date', '')

                if start and (min_date is None or start < min_date):
                    min_date = start
                if end and (max_date is None or end > max_date):
                    max_date = end

        feed_version = f'merged_{min_date}_{max_date}'

        headers = ['feed_publisher_name', 'feed_publisher_url', 'feed_lang',
                   'feed_start_date', 'feed_end_date', 'feed_contact_email', 'feed_version']

        rows = [{
            'feed_publisher_name': 'GZM ZTM',
            'feed_publisher_url': 'https://otwartedane.metropoliagzm.pl',
            'feed_lang': 'pl',
            'feed_start_date': min_date or '',
            'feed_end_date': max_date or '',
            'feed_contact_email': 'kancelaria@metropoliaztm.pl',
            'feed_version': feed_version
        }]

        self.write_csv(output_dir / 'feed_info.txt', headers, rows)

        return {
            "feed_start_date": min_date,
            "feed_end_date": max_date,
            "feed_version": feed_version
        }
