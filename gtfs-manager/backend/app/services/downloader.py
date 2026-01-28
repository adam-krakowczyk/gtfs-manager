import httpx
import paramiko
import re
from pathlib import Path
from datetime import datetime, timedelta, date
from bs4 import BeautifulSoup
from typing import List, Dict, Optional
import json
import os

from ..config import GTFS_WEB_URL, GTFS_RAW_DIR

# Ścieżka do pliku konfiguracji
SETTINGS_FILE = Path(os.getenv("DATA_DIR", "/app/data")) / "settings.json"


def get_sftp_config() -> dict:
    """Pobiera konfigurację SFTP z pliku ustawień"""
    if SETTINGS_FILE.exists():
        with open(SETTINGS_FILE, 'r') as f:
            settings = json.load(f)
            return settings.get("sftp", {})
    return {}


class GtfsDownloader:
    """Serwis do pobierania plików GTFS z różnych źródeł"""

    @staticmethod
    async def get_available_web_files() -> List[Dict]:
        """Pobiera listę dostępnych plików GTFS ze strony WWW"""
        files = []

        async with httpx.AsyncClient(timeout=30.0, follow_redirects=True) as client:
            response = await client.get(GTFS_WEB_URL)
            response.raise_for_status()

            soup = BeautifulSoup(response.text, 'lxml')

            # Szukamy linków do plików ZIP (linki z /download/ w URL)
            for link in soup.find_all('a', href=True):
                href = link['href']
                if '/download/' in href and '.zip' in href.lower():
                    # Wyciągnij nazwę pliku z URL
                    filename = href.split('/')[-1]

                    # Pełny URL
                    full_url = href if href.startswith('http') else f"https://otwartedane.metropoliagzm.pl{href}"

                    # Wyciągnij datę i wersję z nazwy (format: schedule_ZTM_2026.01.25_8518_0039.zip)
                    match = re.search(r'(\d{4}\.\d{2}\.\d{2})_(\d+)_(\d+)', filename)
                    if match:
                        date_str = match.group(1)
                        version = f"{match.group(2)}_{match.group(3)}"

                        files.append({
                            'filename': filename,
                            'url': full_url,
                            'date': date_str,
                            'version': version,
                            'source': 'web'
                        })
                    else:
                        # Fallback - jeśli format jest inny, dodaj bez parsowania
                        files.append({
                            'filename': filename,
                            'url': full_url,
                            'date': '',
                            'version': filename,
                            'source': 'web'
                        })

        return sorted(files, key=lambda x: x.get('version', ''))

    @staticmethod
    async def download_web_file(url: str, filename: str) -> Path:
        """Pobiera plik GTFS z podanego URL"""
        filepath = GTFS_RAW_DIR / filename

        async with httpx.AsyncClient(timeout=120.0, follow_redirects=True) as client:
            response = await client.get(url)
            response.raise_for_status()

            with open(filepath, 'wb') as f:
                f.write(response.content)

        return filepath

    @staticmethod
    def get_available_sftp_files() -> List[Dict]:
        """Pobiera listę dostępnych plików GTFS z serwera SFTP"""
        config = get_sftp_config()

        if not config.get("host") or not config.get("enabled"):
            return []

        files = []
        days_limit = config.get("days_limit", 30)
        cutoff_date = (datetime.now() - timedelta(days=days_limit)).date()

        try:
            transport = paramiko.Transport((config["host"], config.get("port", 22)))
            transport.connect(username=config.get("username", ""), password=config.get("password", ""))
            sftp = paramiko.SFTPClient.from_transport(transport)

            path = config.get("path", "/")
            file_list = sftp.listdir_attr(path)

            for file_attr in file_list:
                filename = file_attr.filename
                if filename.endswith('.zip') and 'schedule' in filename.lower():
                    # Wyciągnij datę i wersję z nazwy pliku
                    match = re.search(r'(\d{4})\.(\d{2})\.(\d{2})_(\d+)_(\d+)', filename)
                    if match:
                        # Parsuj datę z nazwy pliku (format: 2026.01.26)
                        try:
                            file_date = date(int(match.group(1)), int(match.group(2)), int(match.group(3)))
                        except ValueError:
                            continue

                        # Filtruj po dacie z nazwy pliku
                        if file_date < cutoff_date:
                            continue

                        files.append({
                            'filename': filename,
                            'date': f"{match.group(1)}.{match.group(2)}.{match.group(3)}",
                            'version': f"{match.group(4)}_{match.group(5)}",
                            'size': file_attr.st_size,
                            'source': 'sftp'
                        })
                    else:
                        # Stary format bez daty - pomijamy przy filtrowaniu
                        pass

            sftp.close()
            transport.close()

        except Exception as e:
            print(f"Błąd SFTP: {e}")

        return sorted(files, key=lambda x: x.get('version', ''))

    @staticmethod
    def download_sftp_file(filename: str) -> Optional[Path]:
        """Pobiera plik GTFS z serwera SFTP"""
        config = get_sftp_config()

        if not config.get("host"):
            return None

        filepath = GTFS_RAW_DIR / filename

        try:
            transport = paramiko.Transport((config["host"], config.get("port", 22)))
            transport.connect(username=config.get("username", ""), password=config.get("password", ""))
            sftp = paramiko.SFTPClient.from_transport(transport)

            remote_path = f"{config.get('path', '/')}/{filename}".replace("//", "/")
            sftp.get(remote_path, str(filepath))

            sftp.close()
            transport.close()

            return filepath

        except Exception as e:
            print(f"Błąd pobierania SFTP: {e}")
            return None

    @staticmethod
    def get_local_files() -> List[Dict]:
        """Zwraca listę już pobranych plików"""
        files = []

        for filepath in GTFS_RAW_DIR.glob('*.zip'):
            filename = filepath.name

            # Próbuj nowy format z datą: schedule_ZTM_2026.01.25_8518_0039.zip
            match = re.search(r'(\d{4}\.\d{2}\.\d{2})_(\d+)_(\d+)', filename)
            if match:
                files.append({
                    'filename': filename,
                    'path': str(filepath),
                    'date': match.group(1),
                    'version': f"{match.group(2)}_{match.group(3)}",
                    'size': filepath.stat().st_size,
                    'downloaded_at': datetime.fromtimestamp(filepath.stat().st_mtime).isoformat()
                })
            else:
                # Stary format bez daty: schedule_ztm_8516_0005.zip
                match_old = re.search(r'_(\d+)_(\d+)\.zip', filename)
                if match_old:
                    files.append({
                        'filename': filename,
                        'path': str(filepath),
                        'date': '',
                        'version': f"{match_old.group(1)}_{match_old.group(2)}",
                        'size': filepath.stat().st_size,
                        'downloaded_at': datetime.fromtimestamp(filepath.stat().st_mtime).isoformat()
                    })

        return sorted(files, key=lambda x: x.get('version', ''))
