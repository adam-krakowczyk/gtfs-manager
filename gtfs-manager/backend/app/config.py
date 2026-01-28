import os
from pathlib import Path

# Ścieżki
DATA_DIR = Path(os.getenv("DATA_DIR", "/app/data"))
GTFS_RAW_DIR = DATA_DIR / "raw"
GTFS_MERGED_DIR = DATA_DIR / "merged"

# Upewnij się, że katalogi istnieją
GTFS_RAW_DIR.mkdir(parents=True, exist_ok=True)
GTFS_MERGED_DIR.mkdir(parents=True, exist_ok=True)

# Źródła danych
GTFS_WEB_URL = "https://otwartedane.metropoliagzm.pl/dataset/rozklady-jazdy-i-lokalizacja-przystankow-gtfs-wersja-rozszerzona"
FTP_HOST = os.getenv("FTP_HOST", "")
FTP_USER = os.getenv("FTP_USER", "")
FTP_PASSWORD = os.getenv("FTP_PASSWORD", "")
FTP_PATH = os.getenv("FTP_PATH", "/")

# Baza danych
DATABASE_URL = os.getenv("DATABASE_URL", "postgresql://gtfs:gtfs@db:5432/gtfs")

# Scheduler
CHECK_INTERVAL_MINUTES = int(os.getenv("CHECK_INTERVAL_MINUTES", "60"))
