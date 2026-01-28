#!/usr/bin/env python3
"""
Skrypt do łączenia wielu paczek GTFS w jedną spójną paczkę.

Strategia:
1. Przemapowanie service_id i trip_id z prefixem paczki
2. Deduplikacja shapes, stops, routes (identyczne dane)
3. Połączenie calendar, trips, stop_times z nowymi ID
4. Aktualizacja feed_info z pełnym zakresem dat
"""

import os
import csv
import zipfile
from pathlib import Path
from collections import OrderedDict
from typing import Dict, List, Set, Tuple


class GTFSMerger:
    def __init__(self, input_dirs: List[Path], output_dir: Path):
        self.input_dirs = sorted(input_dirs)  # Sortowane wg nazwy (chronologicznie)
        self.output_dir = output_dir
        self.output_dir.mkdir(parents=True, exist_ok=True)

        # Pliki wymagające przemapowania ID
        self.files_with_service_id = ['calendar.txt', 'calendar_dates.txt', 'trips.txt']
        self.files_with_trip_id = ['trips.txt', 'stop_times.txt', 'trip_order_ext.txt', 'trips_ext.txt']

        # Pliki do deduplikacji (klucz: nazwa pliku, wartość: kolumna klucza)
        self.files_to_dedupe = {
            'agency.txt': 'agency_id',
            'stops.txt': 'stop_id',
            'routes.txt': 'route_id',
            'shapes.txt': None,  # Deduplikacja po shape_id + shape_pt_sequence
            'fare_attributes.txt': 'fare_id',
            'stops_ext.txt': 'stop_id',
            'routes_ext.txt': 'route_id',
            'stops_attributes_ext.txt': None,  # Całe wiersze
            'communities_ext.txt': None,
            'contracts_ext.txt': None,
            'operators_ext.txt': None,
            'service_ext.txt': None,
            'stop_vehicle_type_ext.txt': None,
            'vehicles_ext.txt': None,
        }

    def get_package_prefix(self, dir_path: Path) -> str:
        """Wyciąga prefix z nazwy katalogu (np. 'p8516' z 'schedule_ztm_8516_0005')"""
        name = dir_path.name
        # Wyciągnij numer paczki (np. 8516_0005)
        parts = name.split('_')
        if len(parts) >= 4:
            return f"p{parts[2]}_{parts[3]}"
        return f"p{name}"

    def read_csv(self, filepath: Path) -> Tuple[List[str], List[Dict]]:
        """Wczytuje plik CSV i zwraca nagłówki oraz wiersze jako słowniki"""
        if not filepath.exists():
            return [], []

        with open(filepath, 'r', encoding='utf-8-sig') as f:
            reader = csv.DictReader(f)
            headers = reader.fieldnames or []
            rows = list(reader)
        return headers, rows

    def write_csv(self, filepath: Path, headers: List[str], rows: List[Dict]):
        """Zapisuje dane do pliku CSV"""
        if not headers or not rows:
            return

        with open(filepath, 'w', encoding='utf-8', newline='') as f:
            writer = csv.DictWriter(f, fieldnames=headers, extrasaction='ignore')
            writer.writeheader()
            writer.writerows(rows)

        print(f"  Zapisano {filepath.name}: {len(rows)} wierszy")

    def merge_calendar(self) -> Tuple[List[str], List[Dict]]:
        """Łączy calendar.txt z przemapowanymi service_id"""
        print("Łączenie calendar.txt...")
        all_rows = []
        headers = []

        for dir_path in self.input_dirs:
            prefix = self.get_package_prefix(dir_path)
            h, rows = self.read_csv(dir_path / 'calendar.txt')
            if h:
                headers = h

            for row in rows:
                # Przemapuj service_id
                old_service_id = row['service_id']
                row['service_id'] = f"{prefix}_{old_service_id}"
                all_rows.append(row)

        print(f"  Połączono {len(all_rows)} wpisów calendar")
        return headers, all_rows

    def merge_calendar_dates(self) -> Tuple[List[str], List[Dict]]:
        """Łączy calendar_dates.txt z przemapowanymi service_id"""
        print("Łączenie calendar_dates.txt...")
        all_rows = []
        headers = []

        for dir_path in self.input_dirs:
            prefix = self.get_package_prefix(dir_path)
            h, rows = self.read_csv(dir_path / 'calendar_dates.txt')
            if h:
                headers = h

            for row in rows:
                if 'service_id' in row:
                    old_service_id = row['service_id']
                    row['service_id'] = f"{prefix}_{old_service_id}"
                all_rows.append(row)

        print(f"  Połączono {len(all_rows)} wpisów calendar_dates")
        return headers, all_rows

    def merge_trips(self) -> Tuple[List[str], List[Dict], Dict[str, str]]:
        """
        Łączy trips.txt z przemapowanymi service_id i trip_id.
        Zwraca również mapowanie starych trip_id na nowe.
        """
        print("Łączenie trips.txt...")
        all_rows = []
        headers = []
        trip_id_mapping = {}  # (prefix, old_trip_id) -> new_trip_id

        for dir_path in self.input_dirs:
            prefix = self.get_package_prefix(dir_path)
            h, rows = self.read_csv(dir_path / 'trips.txt')
            if h:
                headers = h

            for row in rows:
                old_service_id = row['service_id']
                old_trip_id = row['trip_id']

                # Przemapuj ID
                new_service_id = f"{prefix}_{old_service_id}"
                new_trip_id = f"{prefix}_{old_trip_id}"

                row['service_id'] = new_service_id
                row['trip_id'] = new_trip_id

                trip_id_mapping[(prefix, old_trip_id)] = new_trip_id
                all_rows.append(row)

        print(f"  Połączono {len(all_rows)} trips")
        return headers, all_rows, trip_id_mapping

    def merge_stop_times(self, trip_id_mapping: Dict[Tuple[str, str], str]) -> Tuple[List[str], List[Dict]]:
        """Łączy stop_times.txt z przemapowanymi trip_id"""
        print("Łączenie stop_times.txt (to może chwilę potrwać)...")
        all_rows = []
        headers = []

        for dir_path in self.input_dirs:
            prefix = self.get_package_prefix(dir_path)
            filepath = dir_path / 'stop_times.txt'

            if not filepath.exists():
                continue

            print(f"  Przetwarzanie {dir_path.name}...")

            with open(filepath, 'r', encoding='utf-8-sig') as f:
                reader = csv.DictReader(f)
                if not headers:
                    headers = reader.fieldnames or []

                for row in reader:
                    old_trip_id = row['trip_id']
                    new_trip_id = trip_id_mapping.get((prefix, old_trip_id))
                    if new_trip_id:
                        row['trip_id'] = new_trip_id
                        all_rows.append(row)

        print(f"  Połączono {len(all_rows)} stop_times")
        return headers, all_rows

    def merge_trips_ext(self, trip_id_mapping: Dict[Tuple[str, str], str]) -> Tuple[List[str], List[Dict]]:
        """Łączy trips_ext.txt z przemapowanymi trip_id"""
        print("Łączenie trips_ext.txt...")
        all_rows = []
        headers = []

        for dir_path in self.input_dirs:
            prefix = self.get_package_prefix(dir_path)
            h, rows = self.read_csv(dir_path / 'trips_ext.txt')
            if h:
                headers = h

            for row in rows:
                old_trip_id = row.get('trip_id', '')
                new_trip_id = trip_id_mapping.get((prefix, old_trip_id))
                if new_trip_id:
                    row['trip_id'] = new_trip_id
                    all_rows.append(row)

        print(f"  Połączono {len(all_rows)} trips_ext")
        return headers, all_rows

    def merge_trip_order_ext(self, trip_id_mapping: Dict[Tuple[str, str], str]) -> Tuple[List[str], List[Dict]]:
        """Łączy trip_order_ext.txt z przemapowanymi trip_id"""
        print("Łączenie trip_order_ext.txt (to może chwilę potrwać)...")
        all_rows = []
        headers = []

        for dir_path in self.input_dirs:
            prefix = self.get_package_prefix(dir_path)
            filepath = dir_path / 'trip_order_ext.txt'

            if not filepath.exists():
                continue

            print(f"  Przetwarzanie {dir_path.name}...")

            with open(filepath, 'r', encoding='utf-8-sig') as f:
                reader = csv.DictReader(f)
                if not headers:
                    headers = reader.fieldnames or []

                for row in reader:
                    old_trip_id = row.get('trip_id', '')
                    new_trip_id = trip_id_mapping.get((prefix, old_trip_id))
                    if new_trip_id:
                        row['trip_id'] = new_trip_id
                        all_rows.append(row)

        print(f"  Połączono {len(all_rows)} trip_order_ext")
        return headers, all_rows

    def dedupe_file(self, filename: str, key_column: str = None) -> Tuple[List[str], List[Dict]]:
        """Deduplikuje plik na podstawie kolumny klucza lub całego wiersza"""
        print(f"Deduplikacja {filename}...")
        seen = set()
        unique_rows = []
        headers = []

        for dir_path in self.input_dirs:
            h, rows = self.read_csv(dir_path / filename)
            if h:
                headers = h

            for row in rows:
                if key_column and key_column in row:
                    key = row[key_column]
                else:
                    # Użyj całego wiersza jako klucza
                    key = tuple(sorted(row.items()))

                if key not in seen:
                    seen.add(key)
                    unique_rows.append(row)

        print(f"  Zdeduplikowano do {len(unique_rows)} wierszy")
        return headers, unique_rows

    def dedupe_shapes(self) -> Tuple[List[str], List[Dict]]:
        """Deduplikuje shapes.txt (klucz: shape_id + shape_pt_sequence)"""
        print("Deduplikacja shapes.txt (to może chwilę potrwać)...")
        seen = set()
        unique_rows = []
        headers = []

        for dir_path in self.input_dirs:
            filepath = dir_path / 'shapes.txt'
            if not filepath.exists():
                continue

            print(f"  Przetwarzanie {dir_path.name}...")

            with open(filepath, 'r', encoding='utf-8-sig') as f:
                reader = csv.DictReader(f)
                if not headers:
                    headers = reader.fieldnames or []

                for row in reader:
                    key = (row.get('shape_id', ''), row.get('shape_pt_sequence', ''))
                    if key not in seen:
                        seen.add(key)
                        unique_rows.append(row)

        print(f"  Zdeduplikowano do {len(unique_rows)} wierszy")
        return headers, unique_rows

    def create_feed_info(self) -> Tuple[List[str], List[Dict]]:
        """Tworzy feed_info.txt z pełnym zakresem dat"""
        print("Tworzenie feed_info.txt...")

        # Znajdź minimalną i maksymalną datę
        min_date = None
        max_date = None

        for dir_path in self.input_dirs:
            h, rows = self.read_csv(dir_path / 'feed_info.txt')
            for row in rows:
                start = row.get('feed_start_date', '')
                end = row.get('feed_end_date', '')

                if start and (min_date is None or start < min_date):
                    min_date = start
                if end and (max_date is None or end > max_date):
                    max_date = end

        headers = ['feed_publisher_name', 'feed_publisher_url', 'feed_lang',
                   'feed_start_date', 'feed_end_date', 'feed_contact_email', 'feed_version']

        rows = [{
            'feed_publisher_name': 'GZM ZTM',
            'feed_publisher_url': 'https://otwartedane.metropoliagzm.pl/dataset/rozklady-jazdy-i-lokalizacja-przystankow-gtfs-wersja-rozszerzona',
            'feed_lang': 'pl',
            'feed_start_date': min_date or '',
            'feed_end_date': max_date or '',
            'feed_contact_email': 'kancelaria@metropoliaztm.pl',
            'feed_version': f'merged_{min_date}_{max_date}'
        }]

        print(f"  Zakres dat: {min_date} - {max_date}")
        return headers, rows

    def merge_service_ext(self) -> Tuple[List[str], List[Dict]]:
        """Łączy service_ext.txt z przemapowanymi service_id"""
        print("Łączenie service_ext.txt...")
        all_rows = []
        headers = []

        for dir_path in self.input_dirs:
            prefix = self.get_package_prefix(dir_path)
            h, rows = self.read_csv(dir_path / 'service_ext.txt')
            if h:
                headers = h

            for row in rows:
                if 'service_id' in row:
                    old_service_id = row['service_id']
                    row['service_id'] = f"{prefix}_{old_service_id}"
                all_rows.append(row)

        print(f"  Połączono {len(all_rows)} wpisów service_ext")
        return headers, all_rows

    def merge(self):
        """Główna metoda łącząca wszystkie paczki GTFS"""
        print("=" * 60)
        print("Rozpoczynam łączenie paczek GTFS")
        print("=" * 60)
        print(f"Paczki wejściowe: {[d.name for d in self.input_dirs]}")
        print(f"Katalog wyjściowy: {self.output_dir}")
        print()

        # 1. Łączenie calendar
        headers, rows = self.merge_calendar()
        self.write_csv(self.output_dir / 'calendar.txt', headers, rows)

        # 2. Łączenie calendar_dates
        headers, rows = self.merge_calendar_dates()
        if rows:
            self.write_csv(self.output_dir / 'calendar_dates.txt', headers, rows)

        # 3. Łączenie trips (z mapowaniem trip_id)
        headers, rows, trip_id_mapping = self.merge_trips()
        self.write_csv(self.output_dir / 'trips.txt', headers, rows)

        # 4. Łączenie stop_times
        headers, rows = self.merge_stop_times(trip_id_mapping)
        self.write_csv(self.output_dir / 'stop_times.txt', headers, rows)

        # 5. Łączenie trips_ext
        headers, rows = self.merge_trips_ext(trip_id_mapping)
        if rows:
            self.write_csv(self.output_dir / 'trips_ext.txt', headers, rows)

        # 6. Łączenie trip_order_ext
        headers, rows = self.merge_trip_order_ext(trip_id_mapping)
        if rows:
            self.write_csv(self.output_dir / 'trip_order_ext.txt', headers, rows)

        # 7. Łączenie service_ext z przemapowanymi service_id
        headers, rows = self.merge_service_ext()
        if rows:
            self.write_csv(self.output_dir / 'service_ext.txt', headers, rows)

        # 8. Deduplikacja shapes
        headers, rows = self.dedupe_shapes()
        self.write_csv(self.output_dir / 'shapes.txt', headers, rows)

        # 9. Deduplikacja pozostałych plików
        dedupe_files = [
            ('agency.txt', 'agency_id'),
            ('stops.txt', 'stop_id'),
            ('routes.txt', 'route_id'),
            ('fare_attributes.txt', 'fare_id'),
            ('stops_ext.txt', 'stop_id'),
            ('routes_ext.txt', 'route_id'),
            ('stops_attributes_ext.txt', None),
            ('communities_ext.txt', None),
            ('contracts_ext.txt', None),
            ('operators_ext.txt', None),
            ('stop_vehicle_type_ext.txt', None),
            ('vehicles_ext.txt', None),
        ]

        for filename, key_col in dedupe_files:
            headers, rows = self.dedupe_file(filename, key_col)
            if rows:
                self.write_csv(self.output_dir / filename, headers, rows)

        # 10. Tworzenie feed_info
        headers, rows = self.create_feed_info()
        self.write_csv(self.output_dir / 'feed_info.txt', headers, rows)

        print()
        print("=" * 60)
        print("Łączenie zakończone!")
        print("=" * 60)

    def create_zip(self, zip_path: Path):
        """Tworzy archiwum ZIP z połączonych plików GTFS"""
        print(f"\nTworzenie archiwum ZIP: {zip_path}")

        with zipfile.ZipFile(zip_path, 'w', zipfile.ZIP_DEFLATED) as zf:
            for file_path in self.output_dir.glob('*.txt'):
                zf.write(file_path, file_path.name)
                print(f"  Dodano: {file_path.name}")

        # Pokaż rozmiar
        size_mb = zip_path.stat().st_size / (1024 * 1024)
        print(f"\nUtworzono: {zip_path} ({size_mb:.2f} MB)")


def main():
    # Katalogi wejściowe (paczki GTFS)
    base_dir = Path('/home/akrakowczyk/gtfs/gtfs_analysis')
    input_dirs = sorted(base_dir.glob('schedule_ztm_*'))

    if not input_dirs:
        print("Nie znaleziono katalogów z paczkami GTFS!")
        return

    # Katalog wyjściowy
    output_dir = Path('/home/akrakowczyk/gtfs/gtfs_merged')

    # Uruchom łączenie
    merger = GTFSMerger(input_dirs, output_dir)
    merger.merge()

    # Utwórz ZIP
    zip_path = Path('/home/akrakowczyk/gtfs/gtfs_merged.zip')
    merger.create_zip(zip_path)


if __name__ == '__main__':
    main()
