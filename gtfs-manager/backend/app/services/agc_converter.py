"""
Serwis do konwersji backupów bazy AGC na format GTFS.

Struktura bazy AGC:
- tlinie: linie komunikacyjne (id, nazwa, nazwaord)
- twarianty: warianty tras (id, ilinia, nazwa, numer, dlugosc)
- ttrasy: sekwencja przystanków (iwariant, islupek, nr, odleglosc)
- tprzystanki: przystanki (id, nazwa, symbol, iobszar)
- tslupki: słupki przystankowe (id, iprzystanek, nazwa, symbol)
- tobszar: obszary/gminy (id, nazwa)
- trozklady: rozkłady jazdy (id, ilinia, itypdnia, waznyod, waznydo)
- tkursy: kursy (id, irozklad, iwariant, odjazd, przyjazd, noc)
- tczasyjazdy: czasy jazdy (iczastrasy, nr, czas_min, czas_sek)
- tkalendarz: kalendarz (dzien, itypdnia)
- ttypydni: typy dni (id, nazwa)
"""

import os
import re
import csv
import tarfile
import tempfile
import shutil
import json
import configparser
import xml.etree.ElementTree as ET
from pathlib import Path
from datetime import datetime, timedelta, date
from typing import List, Dict, Optional, Tuple, Callable
import zipfile

import paramiko
import pymssql

from ..config import GTFS_MERGED_DIR


# Konfiguracja SFTP dla backupów AGC
AGC_SFTP_PATH = "/agc/BAK"

# Ścieżki do plików konfiguracyjnych
CONFIG_DIR = Path("/app/config")
GTFS_INI_PATH = CONFIG_DIR / "gtfs.ini"
GTFS_CONFIG_XML_PATH = CONFIG_DIR / "gtfs_config.xml"


class GtfsConfigParser:
    """Parser dla plików konfiguracyjnych gtfs.ini i gtfs_config.xml"""

    def __init__(self):
        self.global_config = {}
        self.line_mapping = {}  # Mapowanie nazw linii na kody GTFS
        self.xml_config = {}
        self._load_configs()

    def _load_configs(self):
        """Ładuje konfigurację z plików"""
        self._load_ini()
        self._load_xml()

    def _load_ini(self):
        """Ładuje gtfs.ini"""
        if not GTFS_INI_PATH.exists():
            print(f"[CONFIG] Plik {GTFS_INI_PATH} nie istnieje - używam wartości domyślnych")
            return

        try:
            # Użyj utf-8-sig aby obsłużyć BOM
            config = configparser.ConfigParser()
            config.read(GTFS_INI_PATH, encoding='utf-8-sig')

            # Sekcja [Global]
            if 'Global' in config:
                self.global_config = dict(config['Global'])
                print(f"[CONFIG] Załadowano [Global]: przewoznik={self.global_config.get('przewoznik', 'N/A')}")

            # Sekcja [LINIE] - mapowanie nazw linii na kody
            if 'LINIE' in config:
                for line_name, line_code in config['LINIE'].items():
                    if line_code:  # Pomiń puste wartości
                        self.line_mapping[line_name.upper()] = line_code
                print(f"[CONFIG] Załadowano {len(self.line_mapping)} mapowań linii")

        except Exception as e:
            print(f"[CONFIG] Błąd parsowania gtfs.ini: {e}")

    def _load_xml(self):
        """Ładuje gtfs_config.xml"""
        if not GTFS_CONFIG_XML_PATH.exists():
            print(f"[CONFIG] Plik {GTFS_CONFIG_XML_PATH} nie istnieje - używam wartości domyślnych")
            return

        try:
            tree = ET.parse(GTFS_CONFIG_XML_PATH)
            root = tree.getroot()

            # Podstawowe ustawienia
            days_elem = root.find('daysToExport')
            if days_elem is not None and days_elem.text:
                self.xml_config['days_to_export'] = int(days_elem.text)

            # Publisher
            publisher = root.find('publisher')
            if publisher is not None:
                self.xml_config['publisher_name'] = publisher.get('name', '')
                self.xml_config['publisher_url'] = publisher.get('url', '')

            # Carrier
            carrier = root.find('carrier')
            if carrier is not None:
                self.xml_config['carrier_name'] = carrier.get('name', '')
                self.xml_config['carrier_phone'] = carrier.get('phoneNo', '')
                self.xml_config['carrier_url'] = carrier.get('url', '')

            print(f"[CONFIG] Załadowano gtfs_config.xml: daysToExport={self.xml_config.get('days_to_export', 'N/A')}")

        except Exception as e:
            print(f"[CONFIG] Błąd parsowania gtfs_config.xml: {e}")

    def get_agency_name(self) -> str:
        """Zwraca nazwę agencji"""
        return self.global_config.get('przewoznik',
               self.xml_config.get('carrier_name', 'ZTM Metropolia GZM'))

    def get_agency_url(self) -> str:
        """Zwraca URL agencji"""
        return self.global_config.get('url',
               self.xml_config.get('carrier_url', 'https://metropoliaztm.pl'))

    def get_agency_phone(self) -> str:
        """Zwraca telefon agencji"""
        return self.global_config.get('telefon',
               self.xml_config.get('carrier_phone', ''))

    def get_publisher_name(self) -> str:
        """Zwraca nazwę publishera"""
        return self.global_config.get('publisher_name',
               self.xml_config.get('publisher_name', 'ZTM Metropolia GZM'))

    def get_publisher_url(self) -> str:
        """Zwraca URL publishera"""
        return self.global_config.get('publisher_url',
               self.xml_config.get('publisher_url', 'https://otwartedane.metropoliagzm.pl'))

    def get_publisher_email(self) -> str:
        """Zwraca email publishera"""
        return self.global_config.get('publisher_email', '')

    def get_line_url(self) -> str:
        """Zwraca bazowy URL do rozkładów linii"""
        return self.global_config.get('line_url', 'https://rj.transportgzm.pl/v2/rozklady/')

    def get_stop_url(self) -> str:
        """Zwraca bazowy URL do rozkładów przystanków"""
        return self.global_config.get('stop_url', 'https://rj.transportgzm.pl/v2/rozklady/przystanek/')

    def get_default_days(self) -> int:
        """Zwraca domyślną liczbę dni do eksportu"""
        return self.xml_config.get('days_to_export', 14)

    def get_route_id(self, line_name: str) -> Optional[str]:
        """Zwraca zmapowany route_id dla nazwy linii"""
        return self.line_mapping.get(line_name.upper())

    def has_line_mapping(self) -> bool:
        """Sprawdza czy jest dostępne mapowanie linii"""
        return len(self.line_mapping) > 0


# Globalna instancja parsera konfiguracji
_config_parser: Optional[GtfsConfigParser] = None

def get_gtfs_config() -> GtfsConfigParser:
    """Zwraca globalną instancję parsera konfiguracji"""
    global _config_parser
    if _config_parser is None:
        _config_parser = GtfsConfigParser()
    return _config_parser

# Konfiguracja SQL Server
MSSQL_SERVER = os.getenv("AGC_DB_SERVER", os.getenv("MSSQL_SERVER", "mssql"))
MSSQL_PASSWORD = os.getenv("AGC_DB_PASSWORD", os.getenv("MSSQL_SA_PASSWORD", "AgcSecure123!"))
MSSQL_USER = os.getenv("AGC_DB_USER", "sa")
MSSQL_DATABASE = os.getenv("AGC_DB_NAME", "AGC")


def get_sftp_config() -> dict:
    """Pobiera konfigurację SFTP dla AGC z pliku ustawień"""
    from .downloader import SETTINGS_FILE
    if SETTINGS_FILE.exists():
        with open(SETTINGS_FILE, 'r') as f:
            settings = json.load(f)
            config = settings.get("sftp_agc", {})
            # Domyślna ścieżka dla AGC
            if not config.get("path") or config.get("path") == "/":
                config["path"] = AGC_SFTP_PATH
            return config
    return {"path": AGC_SFTP_PATH}


class AgcBackupManager:
    """Zarządza pobieraniem i listowaniem backupów AGC"""

    @staticmethod
    def get_available_backups(days_limit: int = 30) -> List[Dict]:
        """Pobiera listę dostępnych backupów z SFTP"""
        config = get_sftp_config()

        if not config.get("host") or not config.get("enabled"):
            return []

        files = []
        cutoff_date = (datetime.now() - timedelta(days=days_limit)).date()

        try:
            transport = paramiko.Transport((config["host"], config.get("port", 22)))
            transport.connect(username=config.get("username", ""), password=config.get("password", ""))
            sftp = paramiko.SFTPClient.from_transport(transport)

            sftp_path = config.get("path", AGC_SFTP_PATH)
            file_list = sftp.listdir_attr(sftp_path)

            for file_attr in file_list:
                filename = file_attr.filename
                # Format: cbunicode_n_RRRRmmdd.tar.gz
                if filename.startswith("cbunicode_n_") and filename.endswith(".tar.gz"):
                    match = re.search(r'(\d{4})(\d{2})(\d{2})', filename)
                    if match:
                        try:
                            file_date = date(int(match.group(1)), int(match.group(2)), int(match.group(3)))
                        except ValueError:
                            continue

                        if file_date < cutoff_date:
                            continue

                        files.append({
                            'filename': filename,
                            'date': file_date.strftime('%Y.%m.%d'),
                            'date_raw': file_date.isoformat(),
                            'size': file_attr.st_size,
                            'source': 'agc'
                        })

            sftp.close()
            transport.close()

        except Exception as e:
            print(f"Błąd SFTP AGC: {e}")

        return sorted(files, key=lambda x: x.get('date_raw', ''), reverse=True)

    @staticmethod
    def download_backup(filename: str, local_dir: Path, progress_callback: Callable = None) -> Optional[Path]:
        """Pobiera backup z SFTP z informacją o postępie"""
        config = get_sftp_config()

        if not config.get("host"):
            return None

        local_path = local_dir / filename

        try:
            transport = paramiko.Transport((config["host"], config.get("port", 22)))
            transport.connect(username=config.get("username", ""), password=config.get("password", ""))
            sftp = paramiko.SFTPClient.from_transport(transport)

            sftp_path = config.get("path", AGC_SFTP_PATH)
            remote_path = f"{sftp_path}/{filename}"

            # Pobierz rozmiar pliku
            file_stat = sftp.stat(remote_path)
            total_size = file_stat.st_size

            # Callback dla postępu pobierania
            downloaded = [0]
            def sftp_callback(transferred, total):
                downloaded[0] = transferred
                if progress_callback and total > 0:
                    pct = int((transferred / total) * 100)
                    progress_callback(f"Pobieranie: {transferred // (1024*1024)} / {total // (1024*1024)} MB", pct)

            sftp.get(remote_path, str(local_path), callback=sftp_callback)

            sftp.close()
            transport.close()

            return local_path

        except Exception as e:
            print(f"Błąd pobierania AGC: {e}")
            return None


class AgcTaskLogger:
    """Logger dla zadań AGC z zapisem do bazy danych"""

    def __init__(self, task_id: str, db_session):
        self.task_id = task_id
        self.db = db_session
        self.logs = []
        self.start_time = datetime.now()

    def log(self, message: str, level: str = "info"):
        """Dodaje wpis do logu"""
        entry = {
            "time": datetime.now().isoformat(),
            "elapsed": (datetime.now() - self.start_time).total_seconds(),
            "level": level,
            "message": message
        }
        self.logs.append(entry)
        print(f"[AGC {self.task_id}] [{level.upper()}] {message}")

    def get_logs_json(self) -> str:
        return json.dumps(self.logs, ensure_ascii=False)


class CancelledException(Exception):
    """Wyjątek rzucany gdy zadanie zostało anulowane"""
    pass


class AgcToGtfsConverter:
    """Konwertuje dane z bazy AGC na format GTFS"""

    def __init__(self, task_id: str = None, db_session = None):
        self.task_id = task_id
        self.db = db_session
        self.conn = None
        self.logger = AgcTaskLogger(task_id, db_session) if task_id else None
        self._update_callback = None
        self._cancelled = False

    def set_progress_callback(self, callback: Callable):
        """Ustawia callback do aktualizacji postępu"""
        self._update_callback = callback

    def check_cancelled(self):
        """Sprawdza czy zadanie zostało anulowane"""
        if self._cancelled:
            raise CancelledException("Zadanie zostało anulowane")

        if self.db and self.task_id:
            from ..models import AgcTask
            try:
                task = self.db.query(AgcTask).filter(AgcTask.task_id == self.task_id).first()
                if task and task.cancelled:
                    self._cancelled = True
                    raise CancelledException("Zadanie zostało anulowane przez użytkownika")
            except CancelledException:
                raise
            except Exception:
                pass  # Ignoruj błędy odczytu z bazy

    def _update_progress(self, message: str, progress: int = None, step: str = None):
        """Aktualizuje postęp w bazie danych i wywołuje callback"""
        # Sprawdź anulowanie przy każdej aktualizacji
        self.check_cancelled()

        if self.logger:
            self.logger.log(message)

        if self._update_callback:
            self._update_callback(message, progress, step)

        print(f"[AGC→GTFS] {message}")

    def _connect_mssql(self) -> pymssql.Connection:
        """Łączy się z SQL Server"""
        return pymssql.connect(
            server=MSSQL_SERVER,
            user=MSSQL_USER,
            password=MSSQL_PASSWORD,
            database=MSSQL_DATABASE,
            charset='utf8'
        )

    def extract_bak_from_archive(self, archive_path: Path, extract_dir: Path) -> Optional[Path]:
        """Wypakowuje plik .bak z archiwum tar.gz"""
        self._update_progress("Rozpakowywanie archiwum...", 10, "extract")

        try:
            with tarfile.open(archive_path, 'r:gz') as tar:
                for member in tar.getmembers():
                    if member.name.endswith('.bak'):
                        self._update_progress(f"Wypakowywanie: {member.name}", 12)
                        tar.extract(member, extract_dir)
                        return extract_dir / member.name
            return None
        except Exception as e:
            if self.logger:
                self.logger.log(f"Błąd rozpakowywania: {e}", "error")
            raise

    def restore_backup(self, bak_path: Path) -> bool:
        """Przywraca backup na SQL Server"""
        self._update_progress("Przywracanie backupu na SQL Server...", 15, "restore")

        try:
            # Połącz z master
            conn = pymssql.connect(
                server=MSSQL_SERVER,
                user=MSSQL_USER,
                password=MSSQL_PASSWORD,
                database='master',
                charset='utf8'
            )
            conn.autocommit(True)
            cursor = conn.cursor()

            self._update_progress("Usuwanie starej bazy jeśli istnieje...", 17)

            # Usuń istniejącą bazę jeśli istnieje
            cursor.execute(f"""
                IF EXISTS (SELECT name FROM sys.databases WHERE name = '{MSSQL_DATABASE}')
                BEGIN
                    ALTER DATABASE [{MSSQL_DATABASE}] SET SINGLE_USER WITH ROLLBACK IMMEDIATE;
                    DROP DATABASE [{MSSQL_DATABASE}];
                END
            """)

            # Skopiuj plik do katalogu SQL Server (przez volume)
            mssql_backup_dir = Path("/app/data/mssql_backup")
            mssql_backup_dir.mkdir(exist_ok=True)

            self._update_progress("Kopiowanie pliku backup...", 18)
            dest_path = mssql_backup_dir / bak_path.name
            shutil.copy2(bak_path, dest_path)

            # Ścieżka z perspektywy kontenera mssql
            mssql_path = f"/app/data/mssql_backup/{bak_path.name}"

            self._update_progress("Odczytywanie struktury backupu...", 20)

            # Pobierz nazwy plików logicznych z backupu
            cursor.execute(f"RESTORE FILELISTONLY FROM DISK = '{mssql_path}'")
            files = cursor.fetchall()

            data_file = None
            log_file = None
            for f in files:
                if f[2] == 'D':  # Data file
                    data_file = f[0]
                elif f[2] == 'L':  # Log file
                    log_file = f[0]

            self._update_progress(f"Przywracanie bazy danych (to może potrwać kilka minut)...", 22, "restore_db")

            # Przywróć backup
            restore_sql = f"""
                RESTORE DATABASE [{MSSQL_DATABASE}]
                FROM DISK = '{mssql_path}'
                WITH
                    MOVE '{data_file}' TO '/var/opt/mssql/data/{MSSQL_DATABASE}.mdf',
                    MOVE '{log_file}' TO '/var/opt/mssql/data/{MSSQL_DATABASE}_log.ldf',
                    REPLACE
            """

            cursor.execute(restore_sql)

            cursor.close()
            conn.close()

            self._update_progress("Backup przywrócony pomyślnie", 30)
            return True

        except Exception as e:
            if self.logger:
                self.logger.log(f"Błąd przywracania backupu: {e}", "error")
            raise

    def generate_gtfs(self, output_dir: Path, days_ahead: int = 14) -> Dict:
        """Generuje pliki GTFS z bazy AGC"""
        self._update_progress("Rozpoczynanie generowania plików GTFS...", 32, "generate")

        output_dir.mkdir(parents=True, exist_ok=True)
        stats = {
            'agency': 0,
            'stops': 0,
            'routes': 0,
            'calendar': 0,
            'trips': 0,
            'stop_times': 0
        }

        try:
            self.conn = self._connect_mssql()
            cursor = self.conn.cursor(as_dict=True)

            # Określ zakres dat
            today = date.today()
            valid_from = today
            valid_to = today + timedelta(days=days_ahead)

            self._update_progress(f"Zakres dat: {valid_from} - {valid_to} ({days_ahead} dni)", 33)

            # 1. agency.txt
            self._update_progress("Generowanie agency.txt...", 35, "agency")
            stats['agency'] = self._generate_agency(output_dir)

            # 2. stops.txt
            self._update_progress("Generowanie stops.txt...", 40, "stops")
            stats['stops'] = self._generate_stops(cursor, output_dir, valid_from, valid_to)
            self._update_progress(f"Wygenerowano {stats['stops']} przystanków", 45)

            # 3. routes.txt
            self._update_progress("Generowanie routes.txt...", 48, "routes")
            stats['routes'] = self._generate_routes(cursor, output_dir, valid_from, valid_to)
            self._update_progress(f"Wygenerowano {stats['routes']} linii", 52)

            # 4. calendar.txt i calendar_dates.txt
            self._update_progress("Generowanie calendar.txt...", 55, "calendar")
            stats['calendar'] = self._generate_calendar(cursor, output_dir, valid_from, valid_to)
            self._update_progress(f"Wygenerowano {stats['calendar']} wpisów kalendarza", 60)

            # 5. trips.txt
            self._update_progress("Generowanie trips.txt...", 62, "trips")
            stats['trips'] = self._generate_trips(cursor, output_dir, valid_from, valid_to)
            self._update_progress(f"Wygenerowano {stats['trips']} kursów", 70)

            # 6. stop_times.txt
            self._update_progress("Generowanie stop_times.txt (to może potrwać)...", 72, "stop_times")
            stats['stop_times'] = self._generate_stop_times(cursor, output_dir, valid_from, valid_to)
            self._update_progress(f"Wygenerowano {stats['stop_times']} czasów odjazdów", 85)

            # 7. shapes.txt
            self._update_progress("Generowanie shapes.txt...", 86, "shapes")
            stats['shapes'] = self._generate_shapes(cursor, output_dir, valid_from, valid_to)
            self._update_progress(f"Wygenerowano {stats['shapes']} punktów kształtów", 90)

            # 8. Pliki rozszerzone (ext)
            self._update_progress("Generowanie plików rozszerzonych...", 91, "ext_files")
            self._generate_ext_files(cursor, output_dir)

            # 8. feed_info.txt
            self._update_progress("Generowanie feed_info.txt...", 94, "feed_info")
            self._generate_feed_info(output_dir, valid_from, valid_to)

            cursor.close()
            self.conn.close()

            self._update_progress("Generowanie GTFS zakończone", 95)

            # Dodaj daty do statystyk
            stats['feed_start_date'] = valid_from.strftime('%Y%m%d')
            stats['feed_end_date'] = valid_to.strftime('%Y%m%d')

            return stats

        except Exception as e:
            if self.logger:
                self.logger.log(f"Błąd generowania GTFS: {e}", "error")
            raise

    def _generate_agency(self, output_dir: Path) -> int:
        """Generuje agency.txt z danych konfiguracyjnych"""
        config = get_gtfs_config()

        filepath = output_dir / "agency.txt"
        with open(filepath, 'w', newline='', encoding='utf-8') as f:
            writer = csv.writer(f)
            writer.writerow(['agency_id', 'agency_name', 'agency_url', 'agency_timezone', 'agency_lang', 'agency_phone'])
            writer.writerow([
                'ZTM',
                config.get_agency_name(),
                config.get_agency_url(),
                'Europe/Warsaw',
                'pl',
                config.get_agency_phone()
            ])

        if self.logger:
            self.logger.log(f"Agency: {config.get_agency_name()}, URL: {config.get_agency_url()}")

        return 1

    def _generate_stops(self, cursor, output_dir: Path, valid_from: date, valid_to: date) -> int:
        """Generuje stops.txt z tprzystanki + tslupki + tulice + tgminy - tylko dla aktywnych rozkładów"""
        config = get_gtfs_config()
        stop_url_base = config.get_stop_url()

        # Najpierw znajdź przystanki "na żądanie" - te które mają flagę w ttrasy
        try:
            cursor.execute("""
                SELECT DISTINCT t.islupek as stop_id
                FROM ttrasy t
                JOIN twarianty w ON t.iwariant = w.id
                JOIN tkursy k ON k.iwariant = w.id
                JOIN trozklady r ON k.irozklad = r.id
                WHERE r.deleted != 'Y'
                AND r.waznyod <= %s
                AND r.waznydo >= %s
                AND t.nazadanie = 'Y'
            """, (valid_to, valid_from))
            self._on_request_stops = {row['stop_id'] for row in cursor.fetchall()}
            if self.logger:
                self.logger.log(f"Znaleziono {len(self._on_request_stops)} przystanków na żądanie")
        except Exception as e:
            # Kolumna nazadanie może nie istnieć w starszych wersjach bazy
            self._on_request_stops = set()
            if self.logger:
                self.logger.log(f"Nie można pobrać przystanków na żądanie: {e}")

        cursor.execute("""
            SELECT DISTINCT
                s.id as stop_id,
                s.symbol as stop_code,
                s.nazwa as slupek_nazwa,
                p.nazwa as przystanek_nazwa,
                p.iobszar as community_id,
                o.nazwa as obszar_nazwa,
                u.nazwa as ulica_nazwa,
                g.nazwa as gmina_nazwa,
                g.id as gmina_id,
                s.gps_n as stop_lat,
                s.gps_e as stop_lon
            FROM tslupki s
            JOIN tprzystanki p ON s.iprzystanek = p.id
            LEFT JOIN tobszar o ON p.iobszar = o.id
            LEFT JOIN tulice u ON s.iulica = u.id
            LEFT JOIN tgminy g ON s.igmina = g.id
            WHERE s.id IN (
                SELECT DISTINCT t.islupek
                FROM ttrasy t
                JOIN twarianty w ON t.iwariant = w.id
                JOIN tkursy k ON k.iwariant = w.id
                JOIN trozklady r ON k.irozklad = r.id
                WHERE r.deleted != 'Y'
                AND r.waznyod <= %s
                AND r.waznydo >= %s
            )
            ORDER BY s.id
        """, (valid_to, valid_from))

        rows = cursor.fetchall()
        filepath = output_dir / "stops.txt"

        # Przechowaj dane dla stops_ext
        self._stops_data = rows

        with open(filepath, 'w', newline='', encoding='utf-8') as f:
            writer = csv.writer(f)
            writer.writerow(['stop_id', 'stop_code', 'stop_name', 'stop_lat', 'stop_lon', 'stop_url'])

            for row in rows:
                # Format nazwy: {obszar} {przystanek} (jak w schedule)
                obszar = row['obszar_nazwa'] or ''
                przystanek = row['przystanek_nazwa'] or ''
                if obszar and przystanek:
                    stop_name = f"{obszar} {przystanek}"
                elif przystanek:
                    stop_name = przystanek
                else:
                    stop_name = obszar or f"Przystanek {row['stop_id']}"

                # Dodaj "nż" dla przystanków na żądanie
                if row['stop_id'] in self._on_request_stops:
                    stop_name = f"{stop_name} nż"

                # Współrzędne
                stop_lat = row['stop_lat'] or 0.0
                stop_lon = row['stop_lon'] or 0.0

                # URL do rozkładu
                stop_code = row['stop_code'] or ''
                stop_url = f"{stop_url_base}{stop_code}/" if stop_code else ''

                writer.writerow([
                    row['stop_id'],  # bez prefixu S - zgodnie ze schedule
                    stop_code,
                    stop_name,
                    stop_lat,
                    stop_lon,
                    stop_url
                ])

        return len(rows)

    def _generate_routes(self, cursor, output_dir: Path, valid_from: date, valid_to: date) -> int:
        """Generuje routes.txt z tlinie - tylko aktywne w zakresie dat"""
        config = get_gtfs_config()
        line_url_base = config.get_line_url()

        cursor.execute("""
            SELECT DISTINCT
                l.id,
                l.nazwa,
                l.nazwaord,
                l.Kolor,
                l.KolorLiniiTlo,
                l.itypylini,
                t.nazwa as typ_nazwa,
                t.nocna
            FROM tlinie l
            LEFT JOIN ttypylini t ON l.itypylini = t.id
            WHERE l.id IN (
                SELECT DISTINCT ilinia FROM trozklady
                WHERE deleted != 'Y'
                AND waznyod <= %s
                AND waznydo >= %s
            )
            ORDER BY l.nazwaord
        """, (valid_to, valid_from))

        rows = cursor.fetchall()
        filepath = output_dir / "routes.txt"

        def color_to_hex(color_int):
            """Konwertuje kolor z formatu decimal na hex (bez #)"""
            if not color_int:
                return ''
            # AGC używa formatu BGR (Windows ColorRef): 0xBBGGRR
            b = (color_int >> 16) & 0xFF
            g = (color_int >> 8) & 0xFF
            r = color_int & 0xFF
            return f'{r:02X}{g:02X}{b:02X}'

        def get_route_type(nazwa):
            """Określa route_type na podstawie nazwy linii"""
            nazwa = (nazwa or '').strip().upper()
            # Tramwaje: T0, T1, T2, ... (ale nie T-1, T-2 - to autobusy zastępcze)
            if nazwa.startswith('T') and len(nazwa) > 1 and nazwa[1] != '-':
                if nazwa[1:].replace(' ', '').isdigit() or nazwa[1:2].isdigit():
                    return 0  # Tramwaj
            # Trolejbusy: A, B, C, D, E, F, G, H (jednoliterowe)
            if len(nazwa) == 1 and nazwa in 'ABCDEFGH':
                return 11  # Trolejbus
            # Autobusy: wszystkie inne
            return 3  # Autobus

        # Pobierz route_long_name dla każdej linii (pierwszy i ostatni przystanek głównego wariantu)
        route_long_names = {}
        for row in rows:
            line_id = row['id']
            # Pobierz pierwszy wariant (główny) dla linii
            cursor.execute("""
                SELECT TOP 1 w.id
                FROM twarianty w
                WHERE w.ilinia = %s
                ORDER BY w.numer
            """, (line_id,))
            variant_row = cursor.fetchone()

            if variant_row:
                variant_id = variant_row['id']
                # Pobierz pierwszy i ostatni przystanek wariantu
                # Wyklucz przystanki techniczne (zawierające "tech" w nazwie)
                cursor.execute("""
                    SELECT
                        (SELECT TOP 1 o.nazwa + ' ' + p.nazwa
                         FROM ttrasy t
                         JOIN tslupki s ON t.islupek = s.id
                         JOIN tprzystanki p ON s.iprzystanek = p.id
                         LEFT JOIN tobszar o ON p.iobszar = o.id
                         WHERE t.iwariant = %s
                         AND LOWER(p.nazwa) NOT LIKE '%%tech%%'
                         ORDER BY t.nr ASC) as first_stop,
                        (SELECT TOP 1 o.nazwa + ' ' + p.nazwa
                         FROM ttrasy t
                         JOIN tslupki s ON t.islupek = s.id
                         JOIN tprzystanki p ON s.iprzystanek = p.id
                         LEFT JOIN tobszar o ON p.iobszar = o.id
                         WHERE t.iwariant = %s
                         AND LOWER(p.nazwa) NOT LIKE '%%tech%%'
                         ORDER BY t.nr DESC) as last_stop
                """, (variant_id, variant_id))
                stops_row = cursor.fetchone()

                if stops_row and stops_row['first_stop'] and stops_row['last_stop']:
                    first_stop = (stops_row['first_stop'] or '').strip()
                    last_stop = (stops_row['last_stop'] or '').strip()
                    if first_stop and last_stop:
                        route_long_names[line_id] = f"{first_stop} - {last_stop}"

        # Loguj informację o mapowaniu linii
        if config.has_line_mapping() and self.logger:
            self.logger.log(f"Używam mapowania linii z gtfs.ini ({len(config.line_mapping)} linii)")

        with open(filepath, 'w', newline='', encoding='utf-8') as f:
            writer = csv.writer(f)
            writer.writerow(['route_id', 'agency_id', 'route_short_name', 'route_long_name', 'route_desc',
                           'route_type', 'route_url', 'route_color', 'route_text_color'])

            mapped_count = 0
            for row in rows:
                nazwa = row['nazwa'] or row['nazwaord']
                route_type = get_route_type(nazwa)

                # Kolory: KolorLiniiTlo -> route_color (tło), Kolor -> route_text_color (tekst)
                route_color = color_to_hex(row['KolorLiniiTlo'])
                route_text_color = color_to_hex(row['Kolor'])

                # URL do rozkładu linii - użyj URL z konfiguracji
                route_url = f"{line_url_base}{route_type}-{nazwa}"

                # route_long_name z pierwszego i ostatniego przystanku
                route_long_name = route_long_names.get(row['id'], '')

                # Użyj mapowania route_id z konfiguracji jeśli dostępne
                mapped_route_id = config.get_route_id(nazwa)
                if mapped_route_id:
                    route_id = mapped_route_id
                    mapped_count += 1
                else:
                    route_id = str(row['id'])

                writer.writerow([
                    route_id,
                    'ZTM',
                    nazwa,
                    route_long_name,
                    row['typ_nazwa'] or '',  # route_desc
                    route_type,
                    route_url,
                    route_color,
                    route_text_color
                ])

            if mapped_count > 0 and self.logger:
                self.logger.log(f"Zmapowano {mapped_count} linii na route_id z konfiguracji")

        return len(rows)

    def _map_day_type_to_weekdays(self, type_name: str) -> tuple:
        """Mapuje nazwę typu dnia na dni tygodnia (mon, tue, wed, thu, fri, sat, sun)

        Skróty AGC:
        - Rs, Rns, Rwa, $$R = roboczy (Pn-Pt)
        - Snw, Swa, $$S = sobota
        - H, Hwa, bH, bHw = święto (jak niedziela)
        - Now, Wig, Syl = specjalne dni (jak święto)
        - $$N = niedziela
        - WN1, WN2, BN1, BN2 = specjalne warianty nocne
        - Cme, ZMC = specjalne (mapuj na roboczy)
        """
        name_upper = type_name.strip().upper()
        name_lower = type_name.lower()

        # Skróty AGC - roboczy (R*)
        if name_upper.startswith('R') or name_upper == '$$R':
            return (1, 1, 1, 1, 1, 0, 0)

        # Skróty AGC - sobota (S* ale nie Syl)
        if (name_upper.startswith('S') and name_upper != 'SYL') or name_upper == '$$S':
            return (0, 0, 0, 0, 0, 1, 0)

        # Skróty AGC - święto/niedziela
        # H*, bH* = niedziele/święta
        # WN1, WN2 = Wielkanoc (niedziela, poniedziałek)
        # BN1, BN2 = Boże Narodzenie (25, 26 grudnia)
        # Now, Wig, Syl, Cme = specjalne święta
        if (name_upper.startswith('H') or name_upper.startswith('BH') or
            name_upper in ('NOW', 'WIG', 'SYL', 'CME', '$$N', 'WN1', 'WN2', 'BN1', 'BN2')):
            return (0, 0, 0, 0, 0, 0, 1)

        # Pełne nazwy - dzień powszedni / roboczy
        if any(x in name_lower for x in ['powszedni', 'roboczy', 'pracujący', 'pn-pt', 'pon-pt']):
            return (1, 1, 1, 1, 1, 0, 0)

        # Pełne nazwy - Sobota
        if 'sobota' in name_lower or 'soboty' in name_lower:
            return (0, 0, 0, 0, 0, 1, 0)

        # Pełne nazwy - Niedziela lub święto
        if any(x in name_lower for x in ['niedziela', 'niedziel', 'święto', 'świąt', 'święteczny']):
            return (0, 0, 0, 0, 0, 0, 1)

        # Pełne nazwy - Weekendy (sobota + niedziela)
        if 'weekend' in name_lower:
            return (0, 0, 0, 0, 0, 1, 1)

        # Pełne nazwy - Codziennie
        if any(x in name_lower for x in ['codziennie', 'wszystkie', 'każdy']):
            return (1, 1, 1, 1, 1, 1, 1)

        # Domyślnie - dzień roboczy (najczęstszy przypadek)
        if self.logger:
            self.logger.log(f"Nieznany typ dnia '{type_name}' - mapuję na dni robocze")
        return (1, 1, 1, 1, 1, 0, 0)

    def _generate_calendar(self, cursor, output_dir: Path, valid_from: date, valid_to: date) -> int:
        """Generuje calendar.txt (jak w oficjalnym GTFS - bez calendar_dates.txt)

        Podejście: Grupujemy typy dni AGC według mapowania na dni tygodnia,
        tworzymy jeden service_id dla każdej unikalnej kombinacji dni.
        """
        # Pobierz typy dni które FAKTYCZNIE występują w kalendarzuAGC w zadanym zakresie
        cursor.execute("""
            SELECT DISTINCT t.id, t.nazwa
            FROM tkalendarz k
            JOIN ttypydni t ON k.itypdnia = t.id
            WHERE k.dzien BETWEEN %s AND %s
            ORDER BY t.id
        """, (valid_from, valid_to))

        active_day_types = {row['id']: row['nazwa'] for row in cursor.fetchall()}

        if self.logger:
            self.logger.log(f"Aktywne typy dni w zakresie {valid_from} - {valid_to}: {list(active_day_types.values())}")

        # Grupuj typy dni według mapowania na dni tygodnia
        # weekdays_to_types: {(mon,tue,wed,thu,fri,sat,sun): [type_id1, type_id2, ...]}
        weekdays_to_types = {}
        for type_id, type_name in active_day_types.items():
            weekdays = self._map_day_type_to_weekdays(type_name)
            if weekdays not in weekdays_to_types:
                weekdays_to_types[weekdays] = []
            weekdays_to_types[weekdays].append(type_id)

        if self.logger:
            self.logger.log(f"Zgrupowano w {len(weekdays_to_types)} unikalnych kombinacji dni tygodnia")

        # Mapowanie: stary type_id -> nowy service_id
        # Wszystkie typy dni o tych samych dniach tygodnia dostaną ten sam service_id
        type_to_service = {}
        service_counter = 1

        # calendar.txt - jeden serwis per unikalna kombinacja dni
        filepath = output_dir / "calendar.txt"
        with open(filepath, 'w', newline='', encoding='utf-8') as f:
            writer = csv.writer(f)
            writer.writerow(['service_id', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday', 'start_date', 'end_date'])

            for weekdays, type_ids in weekdays_to_types.items():
                service_id = f"SVC{service_counter}"

                # Mapuj wszystkie stare type_id na nowy service_id
                for type_id in type_ids:
                    type_to_service[type_id] = service_id

                type_names = [active_day_types[tid] for tid in type_ids]
                if self.logger:
                    self.logger.log(f"  {service_id}: dni={weekdays}, typy={type_names}")

                writer.writerow([
                    service_id,
                    *weekdays,
                    valid_from.strftime('%Y%m%d'),
                    valid_to.strftime('%Y%m%d')
                ])
                service_counter += 1

        # Zapisz mapowanie do użycia w _generate_trips
        self._active_day_types = active_day_types
        self._type_to_service = type_to_service

        # calendar_dates.txt - pusty (nie używamy wyjątków)
        filepath = output_dir / "calendar_dates.txt"
        with open(filepath, 'w', newline='', encoding='utf-8') as f:
            writer = csv.writer(f)
            writer.writerow(['service_id', 'date', 'exception_type'])
            # Pusty - wszystko jest w calendar.txt

        return len(weekdays_to_types)

    def _generate_trips(self, cursor, output_dir: Path, valid_from: date, valid_to: date) -> int:
        """Generuje trips.txt z trozklady + tkursy + twarianty + ttabor - tylko aktywne w zakresie dat"""
        # Wczytaj konfigurację mapowania linii
        config = GtfsConfigParser()

        self._update_progress("Analizowanie kierunków linii...", 62, "analyze_directions")

        # KROK 1: Pobierz warianty z liczbą kursów i współrzędnymi GPS ostatniego przystanku
        cursor.execute("""
            SELECT
                w.id as variant_id,
                w.ilinia as line_id,
                first_stop.nazwa as first_stop,
                first_stop.obszar as first_stop_area,
                last_stop.nazwa as last_stop,
                last_stop.obszar as last_stop_area,
                last_stop.gps_lat as last_stop_lat,
                last_stop.gps_lon as last_stop_lon,
                COALESCE(trips.cnt, 0) as trips_count
            FROM twarianty w
            OUTER APPLY (
                SELECT TOP 1 p.nazwa, o.nazwa as obszar
                FROM ttrasy t
                JOIN tslupki s ON t.islupek = s.id
                JOIN tprzystanki p ON s.iprzystanek = p.id
                LEFT JOIN tobszar o ON p.iobszar = o.id
                WHERE t.iwariant = w.id
                ORDER BY t.nr ASC
            ) first_stop
            OUTER APPLY (
                SELECT TOP 1 p.nazwa, o.nazwa as obszar, s.gps_n as gps_lat, s.gps_e as gps_lon
                FROM ttrasy t
                JOIN tslupki s ON t.islupek = s.id
                JOIN tprzystanki p ON s.iprzystanek = p.id
                LEFT JOIN tobszar o ON p.iobszar = o.id
                WHERE t.iwariant = w.id
                AND LOWER(p.nazwa) NOT LIKE '%%tech%%'
                ORDER BY t.nr DESC
            ) last_stop
            OUTER APPLY (
                SELECT COUNT(*) as cnt
                FROM tkursy k
                JOIN trozklady r ON k.irozklad = r.id
                WHERE k.iwariant = w.id
                AND r.deleted != 'Y'
                AND r.waznyod <= %s
                AND r.waznydo >= %s
            ) trips
            WHERE first_stop.nazwa IS NOT NULL
        """, (valid_to, valid_from))

        # Zbierz dane o wariantach
        variants_data = []
        for row in cursor.fetchall():
            variants_data.append({
                'variant_id': row['variant_id'],
                'line_id': row['line_id'],
                'first_stop': row['first_stop'] or '',
                'first_stop_area': row['first_stop_area'] or '',
                'last_stop': row['last_stop'] or '',
                'last_stop_area': row['last_stop_area'] or '',
                'last_stop_lat': float(row['last_stop_lat']) if row['last_stop_lat'] else None,
                'last_stop_lon': float(row['last_stop_lon']) if row['last_stop_lon'] else None,
                'trips_count': row['trips_count'] or 0
            })

        # KROK 2: Dla każdej linii, zbierz statystyki celów (z GPS)
        # {line_id: {last_stop: {'trips': count, 'lat': lat, 'lon': lon}}}
        line_stats = {}
        for v in variants_data:
            line_id = v['line_id']
            last_stop = v['last_stop']
            if line_id not in line_stats:
                line_stats[line_id] = {}
            if last_stop not in line_stats[line_id]:
                line_stats[line_id][last_stop] = {
                    'trips': 0,
                    'lat': v['last_stop_lat'],
                    'lon': v['last_stop_lon']
                }
            line_stats[line_id][last_stop]['trips'] += v['trips_count']
            # Aktualizuj współrzędne jeśli brakowało
            if line_stats[line_id][last_stop]['lat'] is None and v['last_stop_lat']:
                line_stats[line_id][last_stop]['lat'] = v['last_stop_lat']
                line_stats[line_id][last_stop]['lon'] = v['last_stop_lon']

        # KROK 3: Dla każdej linii, przypisz direction_id na podstawie GPS
        # direction_id=0 = kierunek na południe (mniejsza szerokość geograficzna)
        # direction_id=1 = kierunek na północ (większa szerokość geograficzna)
        line_main_destinations = {}  # {line_id: {last_stop: direction_id}}

        for line_id, stops in line_stats.items():
            # Sortuj przystanki według liczby kursów (żeby znaleźć 2 główne)
            sorted_stops = sorted(stops.items(), key=lambda x: x[1]['trips'], reverse=True)

            if len(sorted_stops) >= 2:
                main_dest_1 = sorted_stops[0][0]
                main_dest_2 = sorted_stops[1][0]
                lat_1 = stops[main_dest_1]['lat']
                lat_2 = stops[main_dest_2]['lat']

                # Przypisz direction_id na podstawie szerokości geograficznej
                # Mniejsza lat (bardziej na południe) = direction_id=0
                # Większa lat (bardziej na północ) = direction_id=1
                if lat_1 is not None and lat_2 is not None:
                    if lat_1 <= lat_2:
                        south_dest, north_dest = main_dest_1, main_dest_2
                        south_lat, north_lat = lat_1, lat_2
                    else:
                        south_dest, north_dest = main_dest_2, main_dest_1
                        south_lat, north_lat = lat_2, lat_1
                else:
                    # Brak GPS - użyj alfabetycznego porządku
                    if main_dest_1 < main_dest_2:
                        south_dest, north_dest = main_dest_1, main_dest_2
                    else:
                        south_dest, north_dest = main_dest_2, main_dest_1
                    south_lat = north_lat = None

                line_main_destinations[line_id] = {
                    south_dest: 0,  # kierunek na południe
                    north_dest: 1   # kierunek na północ
                }

                # Pozostałe cele - przypisz na podstawie ich położenia GPS
                for dest, info in sorted_stops[2:]:
                    dest_lat = info['lat']
                    if dest_lat is not None and south_lat is not None and north_lat is not None:
                        # Oblicz który główny cel jest bliżej
                        dist_to_south = abs(dest_lat - south_lat)
                        dist_to_north = abs(dest_lat - north_lat)
                        if dist_to_south <= dist_to_north:
                            line_main_destinations[line_id][dest] = 0
                        else:
                            line_main_destinations[line_id][dest] = 1
                    else:
                        # Sprawdź podobieństwo nazw
                        assigned = False
                        for main_dest, dir_id in [(south_dest, 0), (north_dest, 1)]:
                            if dest in main_dest or main_dest in dest:
                                line_main_destinations[line_id][dest] = dir_id
                                assigned = True
                                break
                        if not assigned:
                            line_main_destinations[line_id][dest] = 0

            elif len(sorted_stops) == 1:
                line_main_destinations[line_id] = {sorted_stops[0][0]: 0}
            else:
                line_main_destinations[line_id] = {}

        # KROK 4: Przypisz direction_id do każdego wariantu
        variant_info = {}
        for v in variants_data:
            variant_id = v['variant_id']
            line_id = v['line_id']
            first_stop = v['first_stop']
            last_stop = v['last_stop']

            # Pobierz direction_id na podstawie OSTATNIEGO przystanku (celu)
            direction_id = line_main_destinations.get(line_id, {}).get(last_stop, 0)

            # trip_headsign = ostatni przystanek (bez [tech])
            headsign = last_stop
            if '[tech]' in headsign.lower():
                headsign = headsign.replace('[tech]', '').replace('[Tech]', '').strip()

            # Dodaj obszar jeśli nie jest zawarty w nazwie
            last_area = v['last_stop_area']
            if last_area and last_area.lower() not in headsign.lower():
                headsign = f"{last_area} {headsign}"

            variant_info[variant_id] = {
                'first_stop': first_stop,
                'last_stop': last_stop,
                'headsign': headsign.strip(),
                'direction_id': direction_id
            }

        # Loguj statystyki kierunków
        if self.logger:
            self.logger.log(f"Przeanalizowano {len(variant_info)} wariantów dla {len(line_main_destinations)} linii")
            # Pokaż przykłady dla kilku linii
            for line_id, destinations in list(line_main_destinations.items())[:5]:
                if len(destinations) >= 2:
                    dir0 = [d for d, dir_id in destinations.items() if dir_id == 0]
                    dir1 = [d for d, dir_id in destinations.items() if dir_id == 1]
                    self.logger.log(f"  Linia {line_id}: dir0 (południe)={dir0[:2]}, dir1 (północ)={dir1[:2]}")

        # Pobierz aktywne typy dni (ustawione w _generate_calendar)
        active_day_type_ids = list(getattr(self, '_active_day_types', {}).keys())
        if not active_day_type_ids:
            # Fallback - pobierz wszystkie jeśli nie ustawione
            active_day_type_ids = list(range(1, 100))

        if self.logger:
            self.logger.log(f"Generowanie kursów tylko dla typów dni: {active_day_type_ids}")

        # Dynamicznie generuj placeholdery dla IN clause
        placeholders = ','.join(['%s'] * len(active_day_type_ids))

        cursor.execute(f"""
            SELECT DISTINCT
                k.id as trip_id,
                r.ilinia as line_id,
                l.nazwa as line_name,
                r.itypdnia as service_id,
                w.nazwa as variant_name,
                w.id as shape_id,
                k.iwariant as variant_id,
                t.Niskopodlogowy as wheelchair_accessible
            FROM tkursy k
            JOIN trozklady r ON k.irozklad = r.id
            JOIN twarianty w ON k.iwariant = w.id
            JOIN tlinie l ON r.ilinia = l.id
            LEFT JOIN ttabor t ON k.itabor = t.id
            WHERE r.deleted != 'Y'
            AND r.waznyod <= %s
            AND r.waznydo >= %s
            AND r.itypdnia IN ({placeholders})
            ORDER BY k.id
        """, (valid_to, valid_from, *active_day_type_ids))

        rows = cursor.fetchall()
        filepath = output_dir / "trips.txt"

        with open(filepath, 'w', newline='', encoding='utf-8') as f:
            writer = csv.writer(f)
            writer.writerow(['route_id', 'service_id', 'trip_id', 'trip_headsign', 'direction_id', 'shape_id', 'wheelchair_accessible'])

            for row in rows:
                # wheelchair_accessible: 0=brak info, 1=tak, 2=nie
                wheelchair = row['wheelchair_accessible']
                if wheelchair == 'Y' or wheelchair == 1 or wheelchair is True:
                    wheelchair_value = 1
                elif wheelchair == 'N' or wheelchair == 0 or wheelchair is False:
                    wheelchair_value = 2
                else:
                    wheelchair_value = 0  # Brak informacji

                # Użyj mapowania route_id z konfiguracji (tak jak w routes.txt)
                line_name = row['line_name']
                mapped_route_id = config.get_route_id(line_name)
                if mapped_route_id:
                    route_id = mapped_route_id
                else:
                    route_id = str(row['line_id'])

                # Pobierz info o wariancie
                var_info = variant_info.get(row['variant_id'], {})

                # trip_headsign: użyj wyliczonego headsign z analizy kierunków
                # (ostatni przystanek z obszarem, bez [tech])
                trip_headsign = var_info.get('headsign', '')
                if not trip_headsign:
                    # Fallback: nazwa wariantu lub puste
                    variant_name = row['variant_name'] or ''
                    # Ignoruj wewnętrzne oznaczenia jak [WJAZD], [ZJAZD]
                    if variant_name and not any(x in variant_name for x in ['[WJAZD]', '[ZJAZD]', '[tech]']):
                        trip_headsign = variant_name

                # direction_id z wariantu (wyliczony na podstawie głównych przystanków)
                direction_id = var_info.get('direction_id', 0)

                # Użyj zmapowanego service_id (grupowanie typów dni)
                type_to_service = getattr(self, '_type_to_service', {})
                service_id = type_to_service.get(row['service_id'], f"SVC{row['service_id']}")

                writer.writerow([
                    route_id,
                    service_id,
                    str(row['trip_id']),
                    trip_headsign,
                    direction_id,
                    str(row['shape_id']),  # shape_id = variant_id
                    wheelchair_value
                ])

        return len(rows)

    def _generate_stop_times(self, cursor, output_dir: Path, valid_from: date, valid_to: date) -> int:
        """Generuje stop_times.txt - tylko dla aktywnych rozkładów (zoptymalizowane)"""

        # Pobierz aktywne typy dni (ustawione w _generate_calendar)
        active_day_type_ids = list(getattr(self, '_active_day_types', {}).keys())
        if not active_day_type_ids:
            active_day_type_ids = list(range(1, 100))

        placeholders = ','.join(['%s'] * len(active_day_type_ids))

        # 1. Najpierw pobierz kursy - żeby wiedzieć które warianty i czasy są potrzebne
        self._update_progress("Pobieranie kursów...", 62, "fetch_trips")
        cursor.execute(f"""
            SELECT
                k.id as trip_id,
                k.odjazd as departure_time,
                k.iwariant,
                k.iczastrasy,
                k.noc
            FROM tkursy k
            JOIN trozklady r ON k.irozklad = r.id
            WHERE r.deleted != 'Y'
            AND r.waznyod <= %s
            AND r.waznydo >= %s
            AND r.itypdnia IN ({placeholders})
            ORDER BY k.id
        """, (valid_to, valid_from, *active_day_type_ids))

        trips = cursor.fetchall()
        total_trips = len(trips)
        self._update_progress(f"Pobrano {total_trips} kursów", 64, "analyze")

        # 2. Wyciągnij unikalne iwariant i iczastrasy
        needed_variants = set()
        needed_times = set()
        for trip in trips:
            needed_variants.add(trip['iwariant'])
            needed_times.add(trip['iczastrasy'])

        self._update_progress(f"Potrzeba {len(needed_variants)} wariantów i {len(needed_times)} czasów", 65, "prefetch_routes")

        # 3. Pobierz TYLKO potrzebne trasy (batch po 1000)
        all_routes = {}
        variant_list = list(needed_variants)
        batch_size = 1000

        for i in range(0, len(variant_list), batch_size):
            batch = variant_list[i:i+batch_size]
            placeholders = ','.join(['%s'] * len(batch))
            cursor.execute(f"""
                SELECT iwariant, nr, islupek, odleglosc
                FROM ttrasy
                WHERE iwariant IN ({placeholders})
                ORDER BY iwariant, nr
            """, tuple(batch))

            for row in cursor.fetchall():
                variant_id = row['iwariant']
                if variant_id not in all_routes:
                    all_routes[variant_id] = []
                all_routes[variant_id].append(row)

            if i % 5000 == 0:
                pct = 65 + int((i / len(variant_list)) * 3)
                self._update_progress(f"Ładowanie tras: {i}/{len(variant_list)}", pct)

        self._update_progress(f"Załadowano trasy dla {len(all_routes)} wariantów", 68, "prefetch_times")

        # 4. Pobierz TYLKO potrzebne czasy jazdy (batch po 1000)
        all_times = {}
        times_list = list(needed_times)

        for i in range(0, len(times_list), batch_size):
            batch = times_list[i:i+batch_size]
            placeholders = ','.join(['%s'] * len(batch))
            cursor.execute(f"""
                SELECT iczastrasy, nr, czas_sek, czaspostoj_sek
                FROM tczasyjazdy
                WHERE iczastrasy IN ({placeholders})
                ORDER BY iczastrasy, nr
            """, tuple(batch))

            for row in cursor.fetchall():
                times_id = row['iczastrasy']
                if times_id not in all_times:
                    all_times[times_id] = []
                all_times[times_id].append(row)

            if i % 5000 == 0:
                pct = 68 + int((i / len(times_list)) * 2)
                self._update_progress(f"Ładowanie czasów: {i}/{len(times_list)}", pct)

        self._update_progress(f"Załadowano czasy dla {len(all_times)} tras czasowych", 70, "prefetch_stops")

        # 5. Pobierz informacje o przystankach (niepasazer)
        cursor.execute("SELECT id, niepasazer FROM tslupki")
        stop_info = {row['id']: row['niepasazer'] for row in cursor.fetchall()}

        filepath = output_dir / "stop_times.txt"
        count = 0
        debug_logged = False

        self._update_progress(f"Generowanie stop_times dla {total_trips} kursów...", 72, "generate")

        with open(filepath, 'w', newline='', encoding='utf-8') as f:
            writer = csv.writer(f)
            writer.writerow(['trip_id', 'arrival_time', 'departure_time', 'stop_id', 'stop_sequence', 'pickup_type', 'drop_off_type'])

            for idx, trip in enumerate(trips):
                # Aktualizuj postęp co 5000 kursów (rzadziej = szybciej)
                if idx % 5000 == 0 and total_trips > 0:
                    pct = 72 + int((idx / total_trips) * 18)
                    self._update_progress(f"Przetwarzanie kursów: {idx}/{total_trips}", pct)

                # Pobierz trasę z prefetchu
                stops = all_routes.get(trip['iwariant'], [])
                times_list = all_times.get(trip['iczastrasy'], [])

                # Debug: loguj pierwszy kurs
                if not debug_logged and self.logger and len(stops) > 0:
                    debug_logged = True
                    self.logger.log(f"[DEBUG] Trip {trip['trip_id']}: iwariant={trip['iwariant']}, iczastrasy={trip['iczastrasy']}")
                    self.logger.log(f"[DEBUG] Liczba przystanków: {len(stops)}, Liczba czasów: {len(times_list)}")

                current_time = trip['departure_time']
                if current_time is None:
                    continue

                # Konwertuj czas na sekundy od północy - obsługuj różne formaty
                base_seconds = 0
                if isinstance(current_time, datetime):
                    base_seconds = current_time.hour * 3600 + current_time.minute * 60 + current_time.second
                elif isinstance(current_time, timedelta):
                    base_seconds = int(current_time.total_seconds())
                elif hasattr(current_time, 'seconds'):
                    # timedelta-like object
                    base_seconds = current_time.seconds
                elif isinstance(current_time, str):
                    # Format "HH:MM:SS" lub "HH:MM"
                    parts = current_time.split(':')
                    if len(parts) >= 2:
                        base_seconds = int(parts[0]) * 3600 + int(parts[1]) * 60
                        if len(parts) > 2:
                            base_seconds += int(parts[2])
                elif isinstance(current_time, (int, float)):
                    # Minuty od północy lub sekundy
                    if current_time < 1440:  # Prawdopodobnie minuty
                        base_seconds = int(current_time) * 60
                    else:
                        base_seconds = int(current_time)

                if base_seconds == 0:
                    continue

                # GTFS używa czasów > 24:00:00 tylko dla kursów które:
                # - należą do poprzedniego dnia operacyjnego (np. kurs piątkowy o 01:00 w sobotę = 25:00)
                # - NIE dla wszystkich kursów nocnych
                #
                # Flaga 'noc' w AGC oznacza że to linia nocna, ale kursy są przypisane
                # do właściwego dnia (kurs o 01:00 w sobotę jest przypisany do soboty, nie piątku)
                # Dlatego NIE dodajemy 24h - zostawiamy normalny czas
                #
                # Jedyny wyjątek: jeśli czas jest bardzo mały (00:00-03:59) i kurs ma flagę noc,
                # ale jest przypisany do dnia poprzedniego - ale to wymaga sprawdzenia calendar
                # Na razie zakładamy że baza AGC ma poprawne przypisanie kursów do dni

                stops_count = len(stops)
                start_seconds = base_seconds  # Zapamiętaj czas startu kursu

                for i, stop in enumerate(stops):
                    # Oblicz czas przyjazdu/odjazdu
                    # UWAGA: W bazie AGC:
                    # - czas_min = czas kumulatywny w MINUTACH
                    # - czas_sek = czas kumulatywny w SEKUNDACH (= czas_min * 60)
                    # - czasprzej_min/czasprzej_sek = czas jazdy między przystankami (DODATKOWY, nie kumulatywny)
                    # - czaspostoj_min/czaspostoj_sek = czas postoju
                    #
                    # WAŻNE: Używamy times_list[i] (i-ty element) zamiast times[stop['nr']]
                    # bo numeracja w ttrasy i tczasyjazdy może się różnić!
                    #
                    # Używamy TYLKO czas_sek (dokładniejszy) - NIE sumujemy z czas_min!
                    time_info = times_list[i] if i < len(times_list) else {}
                    cumulative_travel = time_info.get('czas_sek', 0) or 0
                    dwell_time = time_info.get('czaspostoj_sek', 0) or 0

                    # Czas przyjazdu = czas startu + czas kumulatywny od początku
                    if i == 0:
                        arrival_seconds = start_seconds
                    else:
                        arrival_seconds = start_seconds + cumulative_travel

                    departure_seconds = arrival_seconds + dwell_time

                    # Debug: loguj czasy dla pierwszych 5 przystanków pierwszego kursu
                    if not debug_logged or (idx == 0 and i < 5):
                        if self.logger and idx == 0:
                            arr_time = f"{arrival_seconds // 3600:02d}:{(arrival_seconds % 3600) // 60:02d}:{arrival_seconds % 60:02d}"
                            dep_time = f"{departure_seconds // 3600:02d}:{(departure_seconds % 3600) // 60:02d}:{departure_seconds % 60:02d}"
                            self.logger.log(f"[DEBUG] stop[{i}]: cumulative={cumulative_travel}s, dwell={dwell_time}s → arrival={arr_time}, departure={dep_time}")

                    # Walidacja: czasy > 30h (108000 sekund) są podejrzane
                    # Normalny GTFS nie powinien mieć czasów > 30:00:00
                    # Jeśli są większe, logujemy ostrzeżenie ale nie modyfikujemy
                    MAX_REASONABLE_SECONDS = 30 * 3600  # 30:00:00
                    if arrival_seconds > MAX_REASONABLE_SECONDS:
                        # To prawdopodobnie błąd - ale nie modyfikujemy, tylko logujemy
                        if idx < 10:  # Loguj tylko pierwsze 10 przypadków
                            print(f"[WARN] Trip {trip['trip_id']}: czas {arrival_seconds}s ({arrival_seconds//3600}:{(arrival_seconds%3600)//60:02d}) > 30h")

                    # Formatuj czas HH:MM:SS (może być > 24:00:00)
                    arr_h, arr_m, arr_s = arrival_seconds // 3600, (arrival_seconds % 3600) // 60, arrival_seconds % 60
                    dep_h, dep_m, dep_s = departure_seconds // 3600, (departure_seconds % 3600) // 60, departure_seconds % 60

                    # pickup_type i drop_off_type z tslupki.niepasazer
                    # niepasazer = 'Y' oznacza że przystanek jest "niepasażerski" (techniczny)
                    # GTFS: 0=regular, 1=no pickup/dropoff, 3=coordinate with driver
                    stop_id = stop['islupek']
                    niepasazer = stop_info.get(stop_id)

                    # Sprawdź czy przystanek jest na żądanie
                    is_on_request = hasattr(self, '_on_request_stops') and stop_id in self._on_request_stops

                    if niepasazer == 'Y' or niepasazer == 1 or niepasazer is True:
                        # Przystanek techniczny - brak wsiadania/wysiadania
                        pickup_type = 1
                        drop_off_type = 1
                    elif is_on_request:
                        # Przystanek na żądanie - koordynacja z kierowcą
                        pickup_type = 3
                        drop_off_type = 3
                    elif i == 0:
                        # Pierwszy przystanek - tylko wsiadanie
                        pickup_type = 0
                        drop_off_type = 1
                    elif i == stops_count - 1:
                        # Ostatni przystanek - tylko wysiadanie
                        pickup_type = 1
                        drop_off_type = 0
                    else:
                        # Normalny przystanek
                        pickup_type = 0
                        drop_off_type = 0

                    writer.writerow([
                        str(trip['trip_id']),
                        f"{arr_h:02d}:{arr_m:02d}:{arr_s:02d}",
                        f"{dep_h:02d}:{dep_m:02d}:{dep_s:02d}",
                        str(stop_id),
                        i + 1,
                        pickup_type,
                        drop_off_type
                    ])
                    count += 1

        return count

    def _generate_shapes(self, cursor, output_dir: Path, valid_from: date, valid_to: date) -> int:
        """Generuje shapes.txt z ttrasy_gps + tpunkty"""
        # Pobierz aktywne warianty
        cursor.execute("""
            SELECT DISTINCT k.iwariant
            FROM tkursy k
            JOIN trozklady r ON k.irozklad = r.id
            WHERE r.deleted != 'Y'
            AND r.waznyod <= %s
            AND r.waznydo >= %s
        """, (valid_to, valid_from))
        active_variants = {row['iwariant'] for row in cursor.fetchall()}

        if not active_variants:
            return 0

        filepath = output_dir / "shapes.txt"
        count = 0

        with open(filepath, 'w', newline='', encoding='utf-8') as f:
            writer = csv.writer(f)
            writer.writerow(['shape_id', 'shape_pt_lat', 'shape_pt_lon', 'shape_pt_sequence'])

            # Pobierz shapes dla aktywnych wariantów (w partiach)
            variant_list = list(active_variants)
            batch_size = 100

            for i in range(0, len(variant_list), batch_size):
                batch = variant_list[i:i+batch_size]
                placeholders = ','.join(['%s'] * len(batch))

                cursor.execute(f"""
                    SELECT
                        g.iwariant as shape_id,
                        p.gps_n_d as shape_pt_lat,
                        p.gps_e_d as shape_pt_lon,
                        g.nr as shape_pt_sequence
                    FROM ttrasy_gps g
                    JOIN tpunkty p ON g.ipunkt = p.id
                    WHERE g.iwariant IN ({placeholders})
                    AND p.gps_e_d IS NOT NULL
                    ORDER BY g.iwariant, g.nr
                """, tuple(batch))

                for row in cursor.fetchall():
                    writer.writerow([
                        row['shape_id'],
                        row['shape_pt_lat'],
                        row['shape_pt_lon'],
                        row['shape_pt_sequence']
                    ])
                    count += 1

        return count

    def _generate_ext_files(self, cursor, output_dir: Path):
        """Generuje pliki rozszerzone (_ext.txt) zgodne z formatem ZTM"""

        # 1. communities_ext.txt - gminy/obszary (używamy tgminy jako główne źródło)
        cursor.execute("SELECT id, nazwa FROM tgminy ORDER BY nazwa")
        communities = cursor.fetchall()

        filepath = output_dir / "communities_ext.txt"
        with open(filepath, 'w', newline='', encoding='utf-8') as f:
            writer = csv.writer(f)
            writer.writerow(['community_id', 'community_name'])
            for row in communities:
                # Formatuj nazwę gminy (SOSNOWIEC -> Sosnowiec)
                nazwa = row['nazwa'] or ''
                if nazwa:
                    nazwa = nazwa.title()
                writer.writerow([row['id'], nazwa])

        # 2. stops_ext.txt - używamy danych już pobranych w _generate_stops
        filepath = output_dir / "stops_ext.txt"
        with open(filepath, 'w', newline='', encoding='utf-8') as f:
            writer = csv.writer(f)
            writer.writerow(['stop_id', 'stop_code_add', 'community_ids', 'stop_vehicle_type_ids',
                           'stop_attribute_ids', 'stop_long_name', 'city', 'street', 'voice_message_code'])

            if hasattr(self, '_stops_data'):
                for row in self._stops_data:
                    # Formatuj miasto (gmina) z title case
                    city = row['gmina_nazwa'] or ''
                    if city:
                        city = city.title()

                    writer.writerow([
                        row['stop_id'],  # bez prefixu
                        row['slupek_nazwa'] or '',  # stop_code_add - numer słupka (1, 2, etc.)
                        row['gmina_id'] or '',  # community_ids - ID gminy
                        '',  # stop_vehicle_type_ids - brak w AGC
                        '',  # stop_attribute_ids - brak w AGC
                        row['przystanek_nazwa'] or '',  # stop_long_name
                        city,  # miasto z tgminy
                        row['ulica_nazwa'] or '',  # ulica z tulice
                        ''   # voice_message_code
                    ])

        # 3. routes_ext.txt - rozszerzenia linii
        cursor.execute("""
            SELECT DISTINCT
                l.id,
                MIN(r.waznyod) as route_start_date,
                MAX(r.waznydo) as route_end_date
            FROM tlinie l
            JOIN trozklady r ON r.ilinia = l.id
            WHERE r.deleted != 'Y'
            GROUP BY l.id
            ORDER BY l.id
        """)
        routes = cursor.fetchall()

        filepath = output_dir / "routes_ext.txt"
        with open(filepath, 'w', newline='', encoding='utf-8') as f:
            writer = csv.writer(f)
            writer.writerow(['route_id', 'route_start_date', 'route_end_date', 'route_type_1'])
            for row in routes:
                start_date = row['route_start_date']
                end_date = row['route_end_date']
                # Formatuj daty jako YYYYMMDD
                if hasattr(start_date, 'strftime'):
                    start_date = start_date.strftime('%Y%m%d')
                if hasattr(end_date, 'strftime'):
                    end_date = end_date.strftime('%Y%m%d')
                writer.writerow([
                    str(row['id']),
                    start_date or '',
                    end_date or '',
                    'Normalna'  # Domyślny typ
                ])

        # 4. trips_ext.txt - rozszerzenia kursów (podstawowe dane)
        cursor.execute("""
            SELECT DISTINCT k.id as trip_id
            FROM tkursy k
            JOIN trozklady r ON k.irozklad = r.id
            WHERE r.deleted != 'Y'
            ORDER BY k.id
        """)
        trips = cursor.fetchall()

        filepath = output_dir / "trips_ext.txt"
        with open(filepath, 'w', newline='', encoding='utf-8') as f:
            writer = csv.writer(f)
            writer.writerow(['trip_id', 'operator_id', 'contract_id', 'vehicle_class_id',
                           'route_trip_short_name', 'is_base_route_trip', 'is_bypass_trip', 'chained_with_next'])
            for row in trips:
                writer.writerow([
                    str(row['trip_id']),  # bez prefixu
                    '',  # operator_id - brak w AGC
                    '',  # contract_id
                    '',  # vehicle_class_id
                    '',  # route_trip_short_name
                    '1', # is_base_route_trip
                    '0', # is_bypass_trip
                    '0'  # chained_with_next
                ])

        # 5. operators_ext.txt - przewoźnicy
        cursor.execute("""
            SELECT Id, Nazwa, KrotkaNazwa, KodPocztowy, Miasto, Ulica, NrDomu, NrLokalu,
                   NIP, REGON, NrTel, StronaWWW
            FROM tprzewoznicy
            ORDER BY Id
        """)
        operators = cursor.fetchall()

        filepath = output_dir / "operators_ext.txt"
        with open(filepath, 'w', newline='', encoding='utf-8') as f:
            writer = csv.writer(f)
            writer.writerow(['operator_id', 'operator_name', 'post_code', 'city', 'street',
                           'house_number', 'apartment_number', 'nip', 'regon', 'telephone_number',
                           'id_skup', 'operator_url'])
            for row in operators:
                writer.writerow([
                    row['Id'],
                    row['Nazwa'] or '',
                    row['KodPocztowy'] or '',
                    row['Miasto'] or '',
                    row['Ulica'] or '',
                    row['NrDomu'] or '',
                    row['NrLokalu'] or '',
                    row['NIP'] or '',
                    row['REGON'] or '',
                    row['NrTel'] or '',
                    '',  # id_skup
                    row['StronaWWW'] or ''
                ])

        # 6. service_ext.txt - nazwy serwisów (typy dni)
        cursor.execute("SELECT id, nazwa FROM ttypydni ORDER BY id")
        services = cursor.fetchall()

        filepath = output_dir / "service_ext.txt"
        with open(filepath, 'w', newline='', encoding='utf-8') as f:
            writer = csv.writer(f)
            writer.writerow(['service_id', 'name'])
            for row in services:
                writer.writerow([
                    f"SVC{row['id']}",
                    row['nazwa'] or ''
                ])

        stops_count = len(self._stops_data) if hasattr(self, '_stops_data') else 0
        if self.logger:
            self.logger.log(f"Wygenerowano pliki ext: {len(communities)} gmin, {stops_count} przystanków, {len(routes)} linii, {len(trips)} kursów, {len(operators)} operatorów")

    def _generate_feed_info(self, output_dir: Path, valid_from: date, valid_to: date):
        """Generuje feed_info.txt z danych konfiguracyjnych"""
        config = get_gtfs_config()

        filepath = output_dir / "feed_info.txt"
        with open(filepath, 'w', newline='', encoding='utf-8') as f:
            writer = csv.writer(f)
            writer.writerow(['feed_publisher_name', 'feed_publisher_url', 'feed_lang',
                           'feed_start_date', 'feed_end_date', 'feed_version', 'feed_contact_email'])

            publisher_name = config.get_publisher_name()
            if '(AGC)' not in publisher_name:
                publisher_name = f"{publisher_name} (AGC)"

            writer.writerow([
                publisher_name,
                config.get_publisher_url(),
                'pl',
                valid_from.strftime('%Y%m%d'),
                valid_to.strftime('%Y%m%d'),
                datetime.now().strftime('%Y%m%d_%H%M%S'),
                config.get_publisher_email()
            ])

    def create_gtfs_zip(self, gtfs_dir: Path, output_filename: str = None) -> Path:
        """Tworzy archiwum ZIP z plików GTFS"""
        if not output_filename:
            output_filename = f"gtfs_agc_{datetime.now().strftime('%Y%m%d_%H%M%S')}.zip"

        output_path = GTFS_MERGED_DIR / output_filename

        self._update_progress("Tworzenie archiwum ZIP...", 97, "zip")

        with zipfile.ZipFile(output_path, 'w', zipfile.ZIP_DEFLATED) as zf:
            for file in gtfs_dir.glob('*.txt'):
                zf.write(file, file.name)

        self._update_progress(f"Utworzono: {output_filename}", 99)
        return output_path


def convert_agc_backup_to_gtfs(
    task_id: str,
    backup_filename: str,
    days_ahead: int = 14,
    db_session = None,
    progress_callback: Callable = None
) -> Tuple[Path, Dict]:
    """
    Główna funkcja konwertująca backup AGC na GTFS.

    Args:
        task_id: ID zadania
        backup_filename: Nazwa pliku backupu
        days_ahead: Liczba dni w przód do generowania rozkładów
        db_session: Sesja bazy danych
        progress_callback: Callback (message, progress, step)

    Zwraca: (ścieżka do ZIP, statystyki)
    """
    # Katalogi tymczasowe
    work_dir = Path(tempfile.mkdtemp(prefix="agc_"))

    converter = AgcToGtfsConverter(task_id, db_session)
    converter.set_progress_callback(progress_callback)

    try:
        # 1. Sprawdź czy backup jest już pobrany lokalnie
        local_backup_dir = Path("/app/data/agc_backups")
        local_backup_path = local_backup_dir / backup_filename

        if local_backup_path.exists():
            converter._update_progress(f"Używam lokalnego backupu: {backup_filename}", 5, "local")
            archive_path = local_backup_path
        else:
            # Pobierz backup z SFTP
            converter._update_progress("Pobieranie backupu z SFTP...", 2, "download")

            def download_progress(msg, pct):
                if progress_callback:
                    # Mapuj 0-100% pobierania na 2-10% całości
                    mapped_pct = 2 + int(pct * 0.08)
                    progress_callback(msg, mapped_pct, "download")

            archive_path = AgcBackupManager.download_backup(backup_filename, work_dir, download_progress)
            if not archive_path:
                raise Exception("Nie udało się pobrać backupu")

        # 2. Rozpakuj archiwum
        bak_path = converter.extract_bak_from_archive(archive_path, work_dir)
        if not bak_path:
            raise Exception("Nie znaleziono pliku .bak w archiwum")

        # 3. Przywróć backup na SQL Server
        converter.restore_backup(bak_path)

        # 4. Generuj GTFS
        gtfs_dir = work_dir / "gtfs"
        stats = converter.generate_gtfs(gtfs_dir, days_ahead)

        # 5. Utwórz ZIP
        # Wyciągnij datę z nazwy pliku backupu
        match = re.search(r'(\d{8})', backup_filename)
        date_str = match.group(1) if match else datetime.now().strftime('%Y%m%d')

        zip_path = converter.create_gtfs_zip(gtfs_dir, f"gtfs_agc_{date_str}.zip")

        converter._update_progress("Konwersja zakończona pomyślnie!", 100, "done")

        # Dodaj logi do statystyk
        if converter.logger:
            stats['logs'] = converter.logger.get_logs_json()

        return zip_path, stats

    finally:
        # Posprzątaj
        shutil.rmtree(work_dir, ignore_errors=True)
