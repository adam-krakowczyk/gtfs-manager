from fastapi import FastAPI, Depends, HTTPException, BackgroundTasks, Query
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
from sqlalchemy.orm import Session
from sqlalchemy import func, and_, or_
from typing import List, Optional
from datetime import datetime, date
from pathlib import Path
from pydantic import BaseModel
import json
import os

from .database import engine, Base, get_db
from .models import Stop, Route, Calendar, Trip, StopTime, FeedInfo, GtfsPackage, OperationLog, Shape, AgcTask, Dataset
from .services.downloader import GtfsDownloader
from .services.merger import GtfsMerger
from .services.loader import GtfsLoader
from .services.agc_converter import AgcBackupManager, convert_agc_backup_to_gtfs, CancelledException
from .config import GTFS_RAW_DIR, GTFS_MERGED_DIR

# Tworzenie tabel
Base.metadata.create_all(bind=engine)

app = FastAPI(
    title="GTFS Manager",
    description="Narzędzie do zarządzania danymi GTFS ZTM Metropolia GZM",
    version="1.0.0"
)

# CORS
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


# Pydantic models
class FileInfo(BaseModel):
    filename: str
    source: Optional[str] = None
    url: Optional[str] = None
    date: Optional[str] = None
    version: Optional[str] = None
    size: Optional[int] = None
    downloaded_at: Optional[str] = None


class DownloadRequest(BaseModel):
    files: List[str]  # Lista URL-i lub nazw plików do pobrania


class MergeRequest(BaseModel):
    files: List[str]  # Lista nazw plików do połączenia


class SftpConfig(BaseModel):
    host: str = ""
    port: int = 22
    username: str = ""
    password: str = ""
    path: str = "/"
    enabled: bool = False
    days_limit: int = 30  # Liczba dni wstecz do sprawdzania plików


class SftpOutputConfig(BaseModel):
    host: str = ""
    port: int = 22
    username: str = ""
    password: str = ""
    path: str = "/gtfs/output"
    enabled: bool = False
    upload_merged: bool = True  # Czy uploadować pliki ze scalania GTFS
    upload_agc: bool = True  # Czy uploadować pliki z konwersji AGC


# Ścieżka do pliku konfiguracji
SETTINGS_FILE = Path(os.getenv("DATA_DIR", "/app/data")) / "settings.json"


def load_settings() -> dict:
    """Ładuje ustawienia z pliku"""
    if SETTINGS_FILE.exists():
        with open(SETTINGS_FILE, 'r') as f:
            return json.load(f)
    return {"sftp": SftpConfig().model_dump()}


def save_settings(settings: dict):
    """Zapisuje ustawienia do pliku"""
    with open(SETTINGS_FILE, 'w') as f:
        json.dump(settings, f, indent=2)


class StopResponse(BaseModel):
    stop_id: str
    stop_code: Optional[str] = None
    stop_name: str
    stop_lat: float
    stop_lon: float
    city: Optional[str] = None
    street: Optional[str] = None

    class Config:
        from_attributes = True


class RouteResponse(BaseModel):
    route_id: str
    route_short_name: str
    route_long_name: str
    route_type: int
    route_color: Optional[str] = None

    class Config:
        from_attributes = True


class DepartureResponse(BaseModel):
    route_short_name: str
    route_long_name: str
    trip_headsign: str
    departure_time: str
    route_color: Optional[str] = None


class TripStopResponse(BaseModel):
    stop_name: str
    arrival_time: str
    departure_time: str
    stop_sequence: int


# Background task status
task_status = {}


# ============ ENDPOINTS: PLIKI ============

@app.get("/api/files/available")
async def get_available_files():
    """Pobiera listę dostępnych plików GTFS ze źródeł zewnętrznych"""
    web_files = await GtfsDownloader.get_available_web_files()
    sftp_files = GtfsDownloader.get_available_sftp_files()

    return {
        "web": web_files,
        "sftp": sftp_files
    }


@app.get("/api/files/local")
async def get_local_files():
    """Pobiera listę pobranych plików GTFS"""
    return GtfsDownloader.get_local_files()


@app.get("/api/files/merged")
async def get_merged_files():
    """Pobiera listę połączonych plików GTFS"""
    files = []
    for filepath in GTFS_MERGED_DIR.glob('*.zip'):
        files.append({
            'filename': filepath.name,
            'path': str(filepath),
            'size': filepath.stat().st_size,
            'created_at': datetime.fromtimestamp(filepath.stat().st_mtime).isoformat()
        })
    return sorted(files, key=lambda x: x['created_at'], reverse=True)


class DownloadFileRequest(BaseModel):
    url: Optional[str] = None  # URL dla plików web
    filename: str  # Nazwa pliku
    source: str = "web"  # "web" lub "sftp"


class DownloadFilesRequest(BaseModel):
    files: List[DownloadFileRequest]


@app.post("/api/files/download")
async def download_files(request: DownloadRequest, background_tasks: BackgroundTasks):
    """Pobiera pliki GTFS z podanych URL-i (kompatybilność wsteczna)"""
    task_id = f"download_{datetime.now().timestamp()}"
    task_status[task_id] = {"status": "running", "progress": 0, "total": len(request.files)}

    async def download_task():
        for i, url in enumerate(request.files):
            try:
                filename = url.split('/')[-1]
                await GtfsDownloader.download_web_file(url, filename)
                task_status[task_id]["progress"] = i + 1
            except Exception as e:
                task_status[task_id]["error"] = str(e)

        task_status[task_id]["status"] = "completed"

    background_tasks.add_task(download_task)
    return {"task_id": task_id}


@app.post("/api/files/download-v2")
async def download_files_v2(request: DownloadFilesRequest, background_tasks: BackgroundTasks):
    """Pobiera pliki GTFS z różnych źródeł (web lub SFTP)"""
    task_id = f"download_{datetime.now().timestamp()}"
    task_status[task_id] = {"status": "running", "progress": 0, "total": len(request.files)}

    async def download_task():
        for i, file_req in enumerate(request.files):
            try:
                task_status[task_id]["message"] = f"Pobieranie {file_req.filename}..."

                if file_req.source == "sftp":
                    result = GtfsDownloader.download_sftp_file(file_req.filename)
                    if not result:
                        task_status[task_id]["error"] = f"Błąd pobierania SFTP: {file_req.filename}"
                else:
                    if file_req.url:
                        await GtfsDownloader.download_web_file(file_req.url, file_req.filename)
                    else:
                        task_status[task_id]["error"] = f"Brak URL dla pliku: {file_req.filename}"

                task_status[task_id]["progress"] = i + 1
            except Exception as e:
                task_status[task_id]["error"] = str(e)

        task_status[task_id]["status"] = "completed"
        task_status[task_id]["message"] = "Pobieranie zakończone"

    background_tasks.add_task(download_task)
    return {"task_id": task_id}


@app.post("/api/files/merge")
async def merge_files(request: MergeRequest, background_tasks: BackgroundTasks):
    """Łączy wybrane pliki GTFS w jeden"""
    task_id = f"merge_{datetime.now().timestamp()}"
    task_status[task_id] = {"status": "running", "message": "Rozpoczynanie łączenia..."}

    def merge_task():
        from .database import SessionLocal
        db_session = SessionLocal()

        # Utwórz log
        log = OperationLog(
            operation_type="merge",
            status="running",
            source_files=json.dumps(request.files)
        )
        db_session.add(log)
        db_session.commit()
        log_id = log.id

        try:
            zip_files = [GTFS_RAW_DIR / f for f in request.files]

            # Sprawdź czy pliki istnieją
            for zf in zip_files:
                if not zf.exists():
                    task_status[task_id] = {"status": "error", "error": f"Plik nie istnieje: {zf.name}"}
                    log.status = "error"
                    log.error_message = f"Plik nie istnieje: {zf.name}"
                    log.finished_at = datetime.now()
                    db_session.commit()
                    db_session.close()
                    return

            task_status[task_id]["message"] = "Łączenie paczek..."

            with GtfsMerger(zip_files) as merger:
                result_path, merge_stats = merger.merge()

            # Zaktualizuj log
            log.status = "success"
            log.finished_at = datetime.now()
            log.result_file = result_path.name
            log.routes_count = merge_stats.get("routes", 0)
            log.stops_count = merge_stats.get("stops", 0)
            log.trips_count = merge_stats.get("trips", 0)
            log.stop_times_count = merge_stats.get("stop_times", 0)
            log.calendar_count = merge_stats.get("calendar", 0)
            log.feed_start_date = merge_stats.get("feed_start_date")
            log.feed_end_date = merge_stats.get("feed_end_date")
            log.feed_version = merge_stats.get("feed_version")
            log.details = json.dumps(merge_stats.get("details", {}))
            db_session.commit()

            task_status[task_id] = {
                "status": "completed",
                "result": str(result_path),
                "filename": result_path.name,
                "stats": merge_stats
            }
        except Exception as e:
            log.status = "error"
            log.error_message = str(e)
            log.finished_at = datetime.now()
            db_session.commit()
            task_status[task_id] = {"status": "error", "error": str(e)}
        finally:
            db_session.close()

    background_tasks.add_task(merge_task)
    return {"task_id": task_id}


@app.get("/api/tasks/{task_id}")
async def get_task_status(task_id: str):
    """Sprawdza status zadania w tle"""
    if task_id not in task_status:
        raise HTTPException(status_code=404, detail="Zadanie nie znalezione")
    return task_status[task_id]


@app.post("/api/files/load")
async def load_gtfs_file(
    filename: str,
    background_tasks: BackgroundTasks,
    replace_primary: bool = True,
    dataset_name: str = None,
    db: Session = Depends(get_db)
):
    """Ładuje połączony plik GTFS do bazy danych"""
    zip_path = GTFS_MERGED_DIR / filename

    if not zip_path.exists():
        raise HTTPException(status_code=404, detail="Plik nie istnieje")

    task_id = f"load_{datetime.now().timestamp()}"
    task_status[task_id] = {"status": "running", "message": "Ładowanie danych do bazy..."}

    def load_task():
        from .database import SessionLocal
        db_session = SessionLocal()

        # Utwórz log
        log = OperationLog(
            operation_type="load",
            status="running",
            source_files=json.dumps([filename])
        )
        db_session.add(log)
        db_session.commit()

        def progress_callback(current: int, total: int, message: str):
            task_status[task_id] = {
                "status": "running",
                "progress": current,
                "total": total,
                "message": message
            }

        try:
            loader = GtfsLoader(db_session, progress_callback=progress_callback)
            stats = loader.load_from_zip(zip_path, dataset_name=dataset_name, replace_primary=replace_primary)

            # Pobierz info o feedzie
            feed_info = db_session.query(FeedInfo).order_by(FeedInfo.loaded_at.desc()).first()

            # Zaktualizuj log
            log.status = "success"
            log.finished_at = datetime.now()
            log.result_file = filename
            log.routes_count = stats.get("routes", 0)
            log.stops_count = stats.get("stops", 0)
            log.trips_count = stats.get("trips", 0)
            log.stop_times_count = stats.get("stop_times", 0)
            log.calendar_count = stats.get("calendar", 0)

            if feed_info:
                log.feed_start_date = feed_info.feed_start_date
                log.feed_end_date = feed_info.feed_end_date
                log.feed_version = feed_info.feed_version

            db_session.commit()

            task_status[task_id] = {
                "status": "completed",
                "stats": stats
            }
        except Exception as e:
            log.status = "error"
            log.error_message = str(e)
            log.finished_at = datetime.now()
            db_session.commit()
            task_status[task_id] = {"status": "error", "error": str(e)}
        finally:
            db_session.close()

    background_tasks.add_task(load_task)
    return {"task_id": task_id}


@app.get("/api/files/download/{filename}")
async def download_file(filename: str):
    """Pobiera plik GTFS"""
    # Sprawdź w merged
    filepath = GTFS_MERGED_DIR / filename
    if not filepath.exists():
        # Sprawdź w raw
        filepath = GTFS_RAW_DIR / filename

    if not filepath.exists():
        raise HTTPException(status_code=404, detail="Plik nie istnieje")

    return FileResponse(filepath, filename=filename)


@app.delete("/api/files/merged/{filename}")
async def delete_merged_file(filename: str):
    """Usuwa połączony plik GTFS"""
    filepath = GTFS_MERGED_DIR / filename

    if not filepath.exists():
        raise HTTPException(status_code=404, detail="Plik nie istnieje")

    filepath.unlink()
    return {"message": f"Plik {filename} został usunięty"}


@app.delete("/api/files/local/{filename}")
async def delete_local_file(filename: str):
    """Usuwa pobrany plik GTFS"""
    filepath = GTFS_RAW_DIR / filename

    if not filepath.exists():
        raise HTTPException(status_code=404, detail="Plik nie istnieje")

    filepath.unlink()
    return {"message": f"Plik {filename} został usunięty"}


@app.delete("/api/data")
async def clear_database(background_tasks: BackgroundTasks):
    """Usuwa wszystkie dane GTFS z bazy danych (background task)"""
    task_id = f"clear_db_{datetime.now().timestamp()}"
    task_status[task_id] = {"status": "running", "progress": 0, "message": "Rozpoczynanie czyszczenia bazy..."}

    def clear_task():
        from .database import SessionLocal
        db = SessionLocal()

        try:
            # Policz rekordy do usunięcia
            total_tables = 7
            current = 0

            # Usuwanie w odpowiedniej kolejności (zależności)
            task_status[task_id]["message"] = "Usuwanie stop_times..."
            task_status[task_id]["progress"] = int((current / total_tables) * 100)
            db.query(StopTime).delete()
            db.commit()
            current += 1

            task_status[task_id]["message"] = "Usuwanie trips..."
            task_status[task_id]["progress"] = int((current / total_tables) * 100)
            db.query(Trip).delete()
            db.commit()
            current += 1

            task_status[task_id]["message"] = "Usuwanie shapes..."
            task_status[task_id]["progress"] = int((current / total_tables) * 100)
            db.query(Shape).delete()
            db.commit()
            current += 1

            task_status[task_id]["message"] = "Usuwanie calendar..."
            task_status[task_id]["progress"] = int((current / total_tables) * 100)
            db.query(Calendar).delete()
            db.commit()
            current += 1

            task_status[task_id]["message"] = "Usuwanie routes..."
            task_status[task_id]["progress"] = int((current / total_tables) * 100)
            db.query(Route).delete()
            db.commit()
            current += 1

            task_status[task_id]["message"] = "Usuwanie stops..."
            task_status[task_id]["progress"] = int((current / total_tables) * 100)
            db.query(Stop).delete()
            db.commit()
            current += 1

            task_status[task_id]["message"] = "Usuwanie feed_info i datasets..."
            task_status[task_id]["progress"] = int((current / total_tables) * 100)
            db.query(FeedInfo).delete()
            db.query(Dataset).delete()
            db.commit()
            current += 1

            task_status[task_id] = {
                "status": "completed",
                "progress": 100,
                "message": "Baza danych została wyczyszczona"
            }
        except Exception as e:
            db.rollback()
            task_status[task_id] = {
                "status": "error",
                "error": f"Błąd podczas czyszczenia bazy: {str(e)}"
            }
        finally:
            db.close()

    background_tasks.add_task(clear_task)
    return {"task_id": task_id, "message": "Rozpoczęto czyszczenie bazy danych"}


# ============ ENDPOINTS: ROZKŁAD JAZDY ============

@app.get("/api/feed-info")
async def get_feed_info(db: Session = Depends(get_db)):
    """Pobiera informacje o załadowanym feedzie GTFS (główny dataset)"""
    # Znajdź główny dataset
    primary_dataset = db.query(Dataset).filter(Dataset.is_primary == True).first()

    if primary_dataset:
        return {
            "publisher_name": "ZTM Metropolia GZM",
            "start_date": primary_dataset.feed_start_date,
            "end_date": primary_dataset.feed_end_date,
            "version": primary_dataset.feed_version,
            "loaded_at": primary_dataset.loaded_at.isoformat() if primary_dataset.loaded_at else None,
            "dataset_name": primary_dataset.name,
            "dataset_id": primary_dataset.id
        }

    # Fallback do starego FeedInfo
    feed = db.query(FeedInfo).order_by(FeedInfo.loaded_at.desc()).first()
    if not feed:
        return None

    return {
        "publisher_name": feed.feed_publisher_name,
        "start_date": feed.feed_start_date,
        "end_date": feed.feed_end_date,
        "version": feed.feed_version,
        "loaded_at": feed.loaded_at.isoformat() if feed.loaded_at else None
    }


@app.get("/api/routes", response_model=List[RouteResponse])
async def get_routes(
    search: Optional[str] = None,
    limit: int = Query(1000, le=2000),
    db: Session = Depends(get_db)
):
    """Pobiera listę linii/tras z głównego datasetu"""
    # Znajdź główny dataset
    primary_dataset = db.query(Dataset).filter(Dataset.is_primary == True).first()

    query = db.query(Route)

    # Filtruj po głównym datasecie
    if primary_dataset:
        query = query.filter(Route.dataset_id == primary_dataset.id)

    if search:
        query = query.filter(
            or_(
                Route.route_short_name.ilike(f"%{search}%"),
                Route.route_long_name.ilike(f"%{search}%")
            )
        )

    # Sortuj po typie (tramwaje najpierw), potem po nazwie
    routes = query.order_by(Route.route_type, Route.route_short_name).limit(limit).all()
    return routes


@app.get("/api/stops", response_model=List[StopResponse])
async def get_stops(
    search: Optional[str] = None,
    limit: int = Query(100, le=500),
    db: Session = Depends(get_db)
):
    """Pobiera listę przystanków z głównego datasetu"""
    primary_dataset = db.query(Dataset).filter(Dataset.is_primary == True).first()

    query = db.query(Stop)

    if primary_dataset:
        query = query.filter(Stop.dataset_id == primary_dataset.id)

    if search:
        query = query.filter(
            or_(
                Stop.stop_name.ilike(f"%{search}%"),
                Stop.stop_id.ilike(f"%{search}%"),
                Stop.stop_code.ilike(f"%{search}%")
            )
        )

    stops = query.order_by(Stop.stop_name).limit(limit).all()
    return stops


@app.get("/api/stops/all")
async def get_all_stops(db: Session = Depends(get_db)):
    """Pobiera wszystkie przystanki z głównego datasetu (do mapy)"""
    primary_dataset = db.query(Dataset).filter(Dataset.is_primary == True).first()

    query = db.query(
        Stop.stop_id,
        Stop.stop_code,
        Stop.stop_name,
        Stop.stop_lat,
        Stop.stop_lon,
        Stop.city
    ).filter(
        Stop.stop_lat != None,
        Stop.stop_lon != None
    )

    if primary_dataset:
        query = query.filter(Stop.dataset_id == primary_dataset.id)

    stops = query.all()

    return [
        {
            "stop_id": s[0],
            "stop_code": s[1],
            "stop_name": s[2],
            "stop_lat": s[3],
            "stop_lon": s[4],
            "city": s[5]
        }
        for s in stops
    ]


@app.get("/api/cities")
async def get_cities(db: Session = Depends(get_db)):
    """Pobiera listę miast z liczbą przystanków z głównego datasetu"""
    primary_dataset = db.query(Dataset).filter(Dataset.is_primary == True).first()

    query = db.query(
        Stop.city,
        func.count(Stop.id).label('stop_count')
    ).filter(
        Stop.city != None,
        Stop.city != ''
    )

    if primary_dataset:
        query = query.filter(Stop.dataset_id == primary_dataset.id)

    cities = query.group_by(
        Stop.city
    ).order_by(
        Stop.city
    ).all()

    return [
        {"city": c[0], "stop_count": c[1]}
        for c in cities
    ]


@app.get("/api/cities/{city}/stops")
async def get_city_stops(
    city: str,
    search: Optional[str] = None,
    limit: int = Query(200, le=1000),
    db: Session = Depends(get_db)
):
    """Pobiera przystanki w danym mieście z głównego datasetu"""
    primary_dataset = db.query(Dataset).filter(Dataset.is_primary == True).first()

    query = db.query(Stop).filter(Stop.city == city)

    if primary_dataset:
        query = query.filter(Stop.dataset_id == primary_dataset.id)

    if search:
        query = query.filter(Stop.stop_name.ilike(f"%{search}%"))

    stops = query.order_by(Stop.stop_name).limit(limit).all()

    return [
        {
            "stop_id": s.stop_id,
            "stop_code": s.stop_code,
            "stop_name": s.stop_name,
            "stop_lat": s.stop_lat,
            "stop_lon": s.stop_lon,
            "city": s.city,
            "street": s.street
        }
        for s in stops
    ]


@app.get("/api/stops/inactive")
async def get_inactive_stops(db: Session = Depends(get_db)):
    """Pobiera przystanki bez powiązania z rozkładem jazdy (nie występują w stop_times)"""
    # Subquery: przystanki które mają wpisy w stop_times
    active_stops_subq = db.query(StopTime.stop_id).distinct().subquery()

    # Przystanki które NIE są w stop_times
    inactive_stops = db.query(
        Stop.stop_id,
        Stop.stop_code,
        Stop.stop_name,
        Stop.stop_lat,
        Stop.stop_lon,
        Stop.city,
        Stop.street
    ).filter(
        ~Stop.stop_id.in_(db.query(active_stops_subq))
    ).order_by(
        Stop.city,
        Stop.stop_name
    ).all()

    return {
        "count": len(inactive_stops),
        "stops": [
            {
                "stop_id": s[0],
                "stop_code": s[1],
                "stop_name": s[2],
                "stop_lat": s[3],
                "stop_lon": s[4],
                "city": s[5],
                "street": s[6]
            }
            for s in inactive_stops
        ]
    }


@app.get("/api/stops/{stop_id}")
async def get_stop(stop_id: str, db: Session = Depends(get_db)):
    """Pobiera szczegóły przystanku"""
    stop = db.query(Stop).filter(Stop.stop_id == stop_id).first()
    if not stop:
        raise HTTPException(status_code=404, detail="Przystanek nie znaleziony")

    return {
        "stop_id": stop.stop_id,
        "stop_code": stop.stop_code,
        "stop_name": stop.stop_name,
        "stop_lat": stop.stop_lat,
        "stop_lon": stop.stop_lon,
        "stop_url": stop.stop_url,
        "city": stop.city,
        "street": stop.street
    }


@app.get("/api/stops/{stop_id}/departures")
async def get_stop_departures(
    stop_id: str,
    date_str: Optional[str] = None,  # Format: YYYYMMDD
    time_from: Optional[str] = None,  # Format: HH:MM
    limit: int = Query(50, le=200),
    db: Session = Depends(get_db)
):
    """Pobiera odjazdy z przystanku"""
    # Znajdź główny dataset
    primary_dataset = db.query(Dataset).filter(Dataset.is_primary == True).first()

    # Domyślnie dzisiaj
    if not date_str:
        date_str = datetime.now().strftime("%Y%m%d")

    # Domyślnie od teraz
    if not time_from:
        time_from = datetime.now().strftime("%H:%M")

    # Znajdź dzień tygodnia
    try:
        query_date = datetime.strptime(date_str, "%Y%m%d")
    except ValueError:
        raise HTTPException(status_code=400, detail="Nieprawidłowy format daty")

    day_of_week = query_date.weekday()  # 0=poniedziałek, 6=niedziela
    day_columns = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday']
    day_column = day_columns[day_of_week]

    # Znajdź aktywne serwisy dla danego dnia
    calendar_query = db.query(Calendar.service_id).filter(
        and_(
            Calendar.start_date <= date_str,
            Calendar.end_date >= date_str,
            getattr(Calendar, day_column) == 1
        )
    )
    if primary_dataset:
        calendar_query = calendar_query.filter(Calendar.dataset_id == primary_dataset.id)

    active_services = calendar_query.all()
    active_service_ids = [s[0] for s in active_services]

    if not active_service_ids:
        return []

    # Pobierz odjazdy
    departures_query = db.query(
        StopTime.departure_time,
        Trip.trip_headsign,
        Route.route_short_name,
        Route.route_long_name,
        Route.route_type
    ).join(
        Trip, StopTime.trip_id == Trip.trip_id
    ).join(
        Route, and_(
            Trip.route_id == Route.route_id,
            Route.dataset_id == Trip.dataset_id
        )
    ).filter(
        and_(
            StopTime.stop_id == stop_id,
            Trip.service_id.in_(active_service_ids),
            StopTime.departure_time >= time_from + ":00"
        )
    )

    if primary_dataset:
        departures_query = departures_query.filter(Trip.dataset_id == primary_dataset.id)

    departures = departures_query.order_by(
        StopTime.departure_time
    ).limit(limit).all()

    return [
        {
            "departure_time": d[0][:5] if d[0] else "",  # HH:MM
            "trip_headsign": d[1],
            "route_short_name": d[2],
            "route_long_name": d[3],
            "route_type": d[4]
        }
        for d in departures
    ]


@app.get("/api/routes/{route_id}")
async def get_route(route_id: str, db: Session = Depends(get_db)):
    """Pobiera szczegóły linii z głównego datasetu"""
    primary_dataset = db.query(Dataset).filter(Dataset.is_primary == True).first()

    route_query = db.query(Route).filter(Route.route_id == route_id)
    if primary_dataset:
        route_query = route_query.filter(Route.dataset_id == primary_dataset.id)

    route = route_query.first()
    if not route:
        raise HTTPException(status_code=404, detail="Linia nie znaleziona")

    # Pobierz unikalne kierunki (trip_headsign) z tego samego datasetu
    headsign_query = db.query(Trip.trip_headsign, Trip.direction_id).filter(
        Trip.route_id == route_id
    )
    if primary_dataset:
        headsign_query = headsign_query.filter(Trip.dataset_id == primary_dataset.id)

    headsigns = headsign_query.distinct().all()

    return {
        "route_id": route.route_id,
        "route_short_name": route.route_short_name,
        "route_long_name": route.route_long_name,
        "route_type": route.route_type,
        "route_color": route.route_color,
        "route_text_color": route.route_text_color,
        "directions": [{"headsign": h[0], "direction_id": h[1]} for h in headsigns]
    }


@app.get("/api/routes/{route_id}/stops")
async def get_route_stops(
    route_id: str,
    direction_id: int = 0,
    db: Session = Depends(get_db)
):
    """Pobiera przystanki dla danej linii i kierunku"""
    from sqlalchemy import func

    # Znajdź główny dataset
    primary_dataset = db.query(Dataset).filter(Dataset.is_primary == True).first()
    dataset_id = primary_dataset.id if primary_dataset else None

    # Znajdź trip z NAJWIĘKSZĄ liczbą przystanków dla tego kierunku
    # (żeby pokazać pełną trasę, nie skrócony wariant)
    query = db.query(
        Trip.trip_id,
        func.count(StopTime.stop_id).label('stops_count')
    ).join(
        StopTime, and_(Trip.trip_id == StopTime.trip_id, Trip.dataset_id == StopTime.dataset_id)
    ).filter(
        Trip.route_id == route_id,
        Trip.direction_id == direction_id
    )
    if dataset_id:
        query = query.filter(Trip.dataset_id == dataset_id)

    trip_with_most_stops = query.group_by(Trip.trip_id).order_by(func.count(StopTime.stop_id).desc()).first()

    if not trip_with_most_stops:
        return []

    trip = db.query(Trip).filter(Trip.trip_id == trip_with_most_stops.trip_id)
    if dataset_id:
        trip = trip.filter(Trip.dataset_id == dataset_id)
    trip = trip.first()

    # Pobierz przystanki dla tego tripu (z tego samego datasetu)
    stop_times = db.query(
        StopTime.stop_sequence,
        StopTime.arrival_time,
        StopTime.departure_time,
        Stop.stop_id,
        Stop.stop_name,
        Stop.stop_lat,
        Stop.stop_lon
    ).join(
        Stop, and_(
            StopTime.stop_id == Stop.stop_id,
            Stop.dataset_id == trip.dataset_id
        )
    ).filter(
        StopTime.trip_id == trip.trip_id
    ).order_by(
        StopTime.stop_sequence
    ).all()

    return [
        {
            "stop_sequence": st[0],
            "arrival_time": st[1][:5] if st[1] else "",
            "departure_time": st[2][:5] if st[2] else "",
            "stop_id": st[3],
            "stop_name": st[4],
            "stop_lat": st[5],
            "stop_lon": st[6]
        }
        for st in stop_times
    ]


@app.get("/api/routes/{route_id}/timetable")
async def get_route_timetable(
    route_id: str,
    direction_id: int = 0,
    stop_id: Optional[str] = None,
    date_str: Optional[str] = None,
    db: Session = Depends(get_db)
):
    """Pobiera rozkład jazdy dla linii"""
    if not date_str:
        date_str = datetime.now().strftime("%Y%m%d")

    try:
        query_date = datetime.strptime(date_str, "%Y%m%d")
    except ValueError:
        raise HTTPException(status_code=400, detail="Nieprawidłowy format daty")

    # Znajdź główny dataset
    primary_dataset = db.query(Dataset).filter(Dataset.is_primary == True).first()

    day_of_week = query_date.weekday()
    day_columns = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday']
    day_column = day_columns[day_of_week]

    # Aktywne serwisy
    calendar_query = db.query(Calendar.service_id).filter(
        and_(
            Calendar.start_date <= date_str,
            Calendar.end_date >= date_str,
            getattr(Calendar, day_column) == 1
        )
    )
    if primary_dataset:
        calendar_query = calendar_query.filter(Calendar.dataset_id == primary_dataset.id)

    active_services = calendar_query.all()
    active_service_ids = [s[0] for s in active_services]

    if not active_service_ids:
        return {"times": [], "stops": []}

    # Buduj zapytanie
    query = db.query(
        StopTime.departure_time,
        Trip.trip_id,
        Trip.trip_headsign
    ).join(
        Trip, StopTime.trip_id == Trip.trip_id
    ).filter(
        and_(
            Trip.route_id == route_id,
            Trip.direction_id == direction_id,
            Trip.service_id.in_(active_service_ids)
        )
    )

    if primary_dataset:
        query = query.filter(Trip.dataset_id == primary_dataset.id)

    if stop_id:
        query = query.filter(StopTime.stop_id == stop_id)

    results = query.order_by(StopTime.departure_time).all()

    # Grupuj po godzinie
    times_by_hour = {}
    for r in results:
        if r[0]:
            hour = r[0][:2]
            minute = r[0][3:5]
            if hour not in times_by_hour:
                times_by_hour[hour] = []
            if minute not in times_by_hour[hour]:
                times_by_hour[hour].append(minute)

    # Sortuj minuty
    for hour in times_by_hour:
        times_by_hour[hour] = sorted(set(times_by_hour[hour]))

    return {
        "date": date_str,
        "day_name": query_date.strftime("%A"),
        "times": times_by_hour
    }


@app.get("/api/routes/{route_id}/shape")
async def get_route_shape(
    route_id: str,
    direction_id: int = 0,
    db: Session = Depends(get_db)
):
    """Pobiera kształt trasy (współrzędne) dla linii"""
    # Znajdź główny dataset
    primary_dataset = db.query(Dataset).filter(Dataset.is_primary == True).first()

    # Znajdź trip dla tego kierunku
    trip_query = db.query(Trip).filter(
        and_(
            Trip.route_id == route_id,
            Trip.direction_id == direction_id,
            Trip.shape_id != None,
            Trip.shape_id != ''
        )
    )
    if primary_dataset:
        trip_query = trip_query.filter(Trip.dataset_id == primary_dataset.id)

    trip = trip_query.first()

    if not trip or not trip.shape_id:
        return {"coordinates": [], "stops": []}

    # Pobierz punkty kształtu (z tego samego datasetu)
    shape_query = db.query(
        Shape.shape_pt_lat,
        Shape.shape_pt_lon
    ).filter(
        Shape.shape_id == trip.shape_id
    )
    if primary_dataset:
        shape_query = shape_query.filter(Shape.dataset_id == primary_dataset.id)

    shape_points = shape_query.order_by(Shape.shape_pt_sequence).all()

    # Pobierz przystanki na trasie (z tego samego datasetu)
    stop_times = db.query(
        StopTime.stop_sequence,
        Stop.stop_id,
        Stop.stop_name,
        Stop.stop_lat,
        Stop.stop_lon
    ).join(
        Stop, and_(
            StopTime.stop_id == Stop.stop_id,
            Stop.dataset_id == trip.dataset_id
        )
    ).filter(
        StopTime.trip_id == trip.trip_id
    ).order_by(
        StopTime.stop_sequence
    ).all()

    return {
        "shape_id": trip.shape_id,
        "coordinates": [[p[0], p[1]] for p in shape_points],
        "stops": [
            {
                "stop_id": s[1],
                "stop_name": s[2],
                "stop_lat": s[3],
                "stop_lon": s[4],
                "sequence": s[0]
            }
            for s in stop_times
        ]
    }


@app.get("/api/stats")
async def get_stats(db: Session = Depends(get_db)):
    """Pobiera statystyki załadowanych danych (tylko główny dataset)"""
    # Znajdź główny dataset
    primary_dataset = db.query(Dataset).filter(Dataset.is_primary == True).first()

    if primary_dataset:
        # Statystyki z głównego datasetu
        return {
            "routes": db.query(func.count(Route.id)).filter(Route.dataset_id == primary_dataset.id).scalar() or 0,
            "stops": db.query(func.count(Stop.id)).filter(Stop.dataset_id == primary_dataset.id).scalar() or 0,
            "trips": db.query(func.count(Trip.id)).filter(Trip.dataset_id == primary_dataset.id).scalar() or 0,
            "stop_times": db.query(func.count(StopTime.id)).filter(StopTime.dataset_id == primary_dataset.id).scalar() or 0,
            "services": db.query(func.count(Calendar.id)).filter(Calendar.dataset_id == primary_dataset.id).scalar() or 0,
            "dataset_name": primary_dataset.name,
            "dataset_id": primary_dataset.id
        }
    else:
        # Brak głównego datasetu - sprawdź czy są jakiekolwiek datasety
        any_dataset = db.query(Dataset).first()
        if any_dataset:
            # Są datasety ale żaden nie jest główny - automatycznie ustaw pierwszy jako główny
            any_dataset.is_primary = True
            db.commit()
            # Zwróć statystyki dla tego datasetu
            return {
                "routes": db.query(func.count(Route.id)).filter(Route.dataset_id == any_dataset.id).scalar() or 0,
                "stops": db.query(func.count(Stop.id)).filter(Stop.dataset_id == any_dataset.id).scalar() or 0,
                "trips": db.query(func.count(Trip.id)).filter(Trip.dataset_id == any_dataset.id).scalar() or 0,
                "stop_times": db.query(func.count(StopTime.id)).filter(StopTime.dataset_id == any_dataset.id).scalar() or 0,
                "services": db.query(func.count(Calendar.id)).filter(Calendar.dataset_id == any_dataset.id).scalar() or 0,
                "dataset_name": any_dataset.name,
                "dataset_id": any_dataset.id
            }
        else:
            # Brak datasetów - zwróć 0
            return {
                "routes": 0,
                "stops": 0,
                "trips": 0,
                "stop_times": 0,
                "services": 0,
                "dataset_name": None,
                "dataset_id": None
            }


@app.get("/api/health")
async def health_check():
    """Health check endpoint"""
    return {"status": "ok", "timestamp": datetime.now().isoformat()}


# ============ ENDPOINTS: USTAWIENIA ============

@app.get("/api/settings/sftp")
async def get_sftp_settings():
    """Pobiera konfigurację SFTP"""
    settings = load_settings()
    sftp_config = settings.get("sftp", SftpConfig().model_dump())
    # Nie zwracaj hasła w pełnej formie
    if sftp_config.get("password"):
        sftp_config["password_set"] = True
        sftp_config["password"] = ""
    else:
        sftp_config["password_set"] = False
    return sftp_config


@app.post("/api/settings/sftp")
async def save_sftp_settings(config: SftpConfig):
    """Zapisuje konfigurację SFTP"""
    settings = load_settings()

    # Jeśli hasło jest puste, zachowaj stare
    if not config.password and settings.get("sftp", {}).get("password"):
        config.password = settings["sftp"]["password"]

    settings["sftp"] = config.model_dump()
    save_settings(settings)

    # Aktualizuj zmienne środowiskowe dla downloadera
    os.environ["FTP_HOST"] = config.host
    os.environ["FTP_USER"] = config.username
    os.environ["FTP_PASSWORD"] = config.password
    os.environ["FTP_PATH"] = config.path

    return {"message": "Konfiguracja zapisana"}


@app.post("/api/settings/sftp/test")
async def test_sftp_connection(config: SftpConfig):
    """Testuje połączenie SFTP"""
    import paramiko

    # Jeśli hasło jest puste, użyj zapisanego
    if not config.password:
        settings = load_settings()
        config.password = settings.get("sftp", {}).get("password", "")

    if not config.host:
        raise HTTPException(status_code=400, detail="Host nie może być pusty")

    try:
        transport = paramiko.Transport((config.host, config.port))
        transport.connect(username=config.username, password=config.password)
        sftp = paramiko.SFTPClient.from_transport(transport)

        # Spróbuj wylistować pliki
        files = sftp.listdir(config.path)
        zip_files = [f for f in files if f.endswith('.zip') and 'schedule' in f.lower()]

        sftp.close()
        transport.close()

        return {
            "success": True,
            "message": f"Połączenie udane. Znaleziono {len(zip_files)} plików GTFS.",
            "files_count": len(zip_files)
        }
    except Exception as e:
        raise HTTPException(status_code=400, detail=f"Błąd połączenia: {str(e)}")


# ============ ENDPOINTS: USTAWIENIA SFTP AGC ============

@app.get("/api/settings/sftp-agc")
async def get_sftp_agc_settings():
    """Pobiera konfigurację SFTP dla backupów AGC"""
    settings = load_settings()
    sftp_config = settings.get("sftp_agc", SftpConfig().model_dump())
    # Domyślna ścieżka dla AGC
    if not sftp_config.get("path") or sftp_config.get("path") == "/":
        sftp_config["path"] = "/agc/BAK"
    # Nie zwracaj hasła w pełnej formie
    if sftp_config.get("password"):
        sftp_config["password_set"] = True
        sftp_config["password"] = ""
    else:
        sftp_config["password_set"] = False
    return sftp_config


@app.post("/api/settings/sftp-agc")
async def save_sftp_agc_settings(config: SftpConfig):
    """Zapisuje konfigurację SFTP dla backupów AGC"""
    settings = load_settings()

    # Jeśli hasło jest puste, zachowaj stare
    if not config.password and settings.get("sftp_agc", {}).get("password"):
        config.password = settings["sftp_agc"]["password"]

    settings["sftp_agc"] = config.model_dump()
    save_settings(settings)

    return {"message": "Konfiguracja SFTP AGC zapisana"}


@app.post("/api/settings/sftp-agc/test")
async def test_sftp_agc_connection(config: SftpConfig):
    """Testuje połączenie SFTP dla AGC"""
    import paramiko

    # Jeśli hasło jest puste, użyj zapisanego
    if not config.password:
        settings = load_settings()
        config.password = settings.get("sftp_agc", {}).get("password", "")

    if not config.host:
        raise HTTPException(status_code=400, detail="Host nie może być pusty")

    try:
        transport = paramiko.Transport((config.host, config.port))
        transport.connect(username=config.username, password=config.password)
        sftp = paramiko.SFTPClient.from_transport(transport)

        # Spróbuj wylistować pliki BAK
        files = sftp.listdir(config.path)
        bak_files = [f for f in files if f.endswith('.tar.gz') and 'cbunicode' in f.lower()]

        sftp.close()
        transport.close()

        return {
            "success": True,
            "message": f"Połączenie udane. Znaleziono {len(bak_files)} plików BAK.",
            "files_count": len(bak_files)
        }
    except Exception as e:
        raise HTTPException(status_code=400, detail=f"Błąd połączenia: {str(e)}")


# ============ ENDPOINTS: SFTP OUTPUT (upload wyników) ============

@app.get("/api/settings/sftp-output")
async def get_sftp_output_settings():
    """Pobiera konfigurację SFTP dla uploadowania plików wynikowych"""
    settings = load_settings()
    sftp_config = settings.get("sftp_output", SftpOutputConfig().model_dump())
    if sftp_config.get("password"):
        sftp_config["password_set"] = True
        sftp_config["password"] = ""
    else:
        sftp_config["password_set"] = False
    return sftp_config


@app.post("/api/settings/sftp-output")
async def save_sftp_output_settings(config: SftpOutputConfig):
    """Zapisuje konfigurację SFTP dla uploadowania plików wynikowych"""
    settings = load_settings()

    # Jeśli hasło jest puste, zachowaj stare
    if not config.password and "sftp_output" in settings:
        config.password = settings["sftp_output"].get("password", "")

    settings["sftp_output"] = config.model_dump()
    save_settings(settings)
    return {"message": "Konfiguracja zapisana"}


@app.post("/api/settings/sftp-output/test")
async def test_sftp_output_connection(config: SftpOutputConfig):
    """Testuje połączenie SFTP dla uploadowania plików"""
    import paramiko

    # Jeśli hasło jest puste, użyj zapisanego
    if not config.password:
        settings = load_settings()
        config.password = settings.get("sftp_output", {}).get("password", "")

    if not config.host:
        raise HTTPException(status_code=400, detail="Host nie może być pusty")

    try:
        transport = paramiko.Transport((config.host, config.port))
        transport.connect(username=config.username, password=config.password)
        sftp = paramiko.SFTPClient.from_transport(transport)

        # Sprawdź czy ścieżka istnieje, jeśli nie - spróbuj utworzyć
        try:
            sftp.stat(config.path)
            path_exists = True
        except FileNotFoundError:
            path_exists = False
            # Próba utworzenia katalogu
            try:
                sftp.mkdir(config.path)
                path_exists = True
            except:
                pass

        sftp.close()
        transport.close()

        if path_exists:
            return {
                "success": True,
                "message": f"Połączenie udane. Ścieżka {config.path} jest dostępna."
            }
        else:
            return {
                "success": True,
                "message": f"Połączenie udane, ale ścieżka {config.path} nie istnieje i nie udało się jej utworzyć."
            }
    except Exception as e:
        raise HTTPException(status_code=400, detail=f"Błąd połączenia: {str(e)}")


@app.post("/api/files/upload-sftp")
async def upload_file_to_sftp(filename: str, file_type: str = "merged", background_tasks: BackgroundTasks = None):
    """
    Uploaduje plik na serwer SFTP output.
    file_type: 'merged' lub 'agc'
    """
    import paramiko

    settings = load_settings()
    sftp_config = settings.get("sftp_output", {})

    if not sftp_config.get("enabled"):
        raise HTTPException(status_code=400, detail="SFTP output nie jest włączony w ustawieniach")

    if not sftp_config.get("host"):
        raise HTTPException(status_code=400, detail="Brak konfiguracji SFTP output")

    # Sprawdź uprawnienia do typu pliku
    if file_type == "merged" and not sftp_config.get("upload_merged", True):
        raise HTTPException(status_code=400, detail="Upload plików merged jest wyłączony w ustawieniach")
    if file_type == "agc" and not sftp_config.get("upload_agc", True):
        raise HTTPException(status_code=400, detail="Upload plików AGC jest wyłączony w ustawieniach")

    # Znajdź plik
    if file_type == "merged":
        file_path = MERGED_DIR / filename
    else:
        file_path = MERGED_DIR / filename  # AGC też trafia do merged

    if not file_path.exists():
        raise HTTPException(status_code=404, detail=f"Plik {filename} nie istnieje")

    task_id = f"upload_sftp_{datetime.now().timestamp()}"
    task_status[task_id] = {
        "status": "running",
        "progress": 0,
        "message": f"Rozpoczynanie uploadu {filename}..."
    }

    def upload_task():
        try:
            task_status[task_id]["message"] = "Łączenie z serwerem SFTP..."
            task_status[task_id]["progress"] = 10

            transport = paramiko.Transport((sftp_config["host"], sftp_config.get("port", 22)))
            transport.connect(username=sftp_config["username"], password=sftp_config["password"])
            sftp = paramiko.SFTPClient.from_transport(transport)

            # Upewnij się, że ścieżka docelowa istnieje
            remote_path = sftp_config.get("path", "/")
            try:
                sftp.stat(remote_path)
            except FileNotFoundError:
                # Spróbuj utworzyć katalog
                try:
                    sftp.mkdir(remote_path)
                except:
                    pass

            task_status[task_id]["message"] = f"Wysyłanie {filename}..."
            task_status[task_id]["progress"] = 20

            remote_file = f"{remote_path.rstrip('/')}/{filename}"
            file_size = file_path.stat().st_size

            # Upload z callbackiem postępu
            def progress_callback(transferred, total):
                percent = int(20 + (transferred / total) * 75)
                task_status[task_id]["progress"] = percent
                task_status[task_id]["message"] = f"Wysyłanie {filename}... {transferred // 1024 // 1024}MB / {total // 1024 // 1024}MB"

            sftp.put(str(file_path), remote_file, callback=progress_callback)

            sftp.close()
            transport.close()

            task_status[task_id]["status"] = "completed"
            task_status[task_id]["progress"] = 100
            task_status[task_id]["message"] = f"Plik {filename} wysłany pomyślnie na {sftp_config['host']}"

        except Exception as e:
            task_status[task_id]["status"] = "error"
            task_status[task_id]["error"] = str(e)

    background_tasks.add_task(upload_task)
    return {"task_id": task_id, "message": f"Rozpoczęto upload {filename}"}


# ============ ENDPOINTS: HASŁO DO USTAWIEŃ ============

import hashlib
import secrets

def hash_password(password: str, salt: str = None) -> tuple[str, str]:
    """Hashuje hasło z solą. Zwraca (hash, salt)"""
    if salt is None:
        salt = secrets.token_hex(16)
    password_hash = hashlib.sha256((password + salt).encode()).hexdigest()
    return password_hash, salt

def verify_password(password: str, stored_hash: str, salt: str) -> bool:
    """Weryfikuje hasło"""
    password_hash, _ = hash_password(password, salt)
    return password_hash == stored_hash

@app.get("/api/settings/auth/status")
async def get_settings_auth_status():
    """Sprawdza czy hasło do ustawień jest ustawione"""
    settings = load_settings()
    has_password = bool(settings.get("settings_password_hash"))
    return {"has_password": has_password}

@app.post("/api/settings/auth/verify")
async def verify_settings_password(password: str = Query(...)):
    """Weryfikuje hasło do ustawień"""
    settings = load_settings()
    stored_hash = settings.get("settings_password_hash")
    salt = settings.get("settings_password_salt")

    if not stored_hash or not salt:
        # Brak hasła - dostęp otwarty
        return {"valid": True}

    if verify_password(password, stored_hash, salt):
        return {"valid": True}
    else:
        raise HTTPException(status_code=401, detail="Nieprawidłowe hasło")

@app.post("/api/settings/auth/set-password")
async def set_settings_password(
    new_password: str = Query(..., min_length=4),
    current_password: str = Query(None)
):
    """Ustawia lub zmienia hasło do ustawień"""
    settings = load_settings()
    stored_hash = settings.get("settings_password_hash")
    salt = settings.get("settings_password_salt")

    # Jeśli hasło już istnieje, wymagaj podania obecnego
    if stored_hash and salt:
        if not current_password:
            raise HTTPException(status_code=400, detail="Wymagane obecne hasło")
        if not verify_password(current_password, stored_hash, salt):
            raise HTTPException(status_code=401, detail="Nieprawidłowe obecne hasło")

    # Ustaw nowe hasło
    new_hash, new_salt = hash_password(new_password)
    settings["settings_password_hash"] = new_hash
    settings["settings_password_salt"] = new_salt
    save_settings(settings)

    return {"message": "Hasło zostało ustawione"}

@app.post("/api/settings/auth/remove-password")
async def remove_settings_password(current_password: str = Query(...)):
    """Usuwa hasło do ustawień"""
    settings = load_settings()
    stored_hash = settings.get("settings_password_hash")
    salt = settings.get("settings_password_salt")

    if not stored_hash or not salt:
        raise HTTPException(status_code=400, detail="Hasło nie jest ustawione")

    if not verify_password(current_password, stored_hash, salt):
        raise HTTPException(status_code=401, detail="Nieprawidłowe hasło")

    # Usuń hasło
    settings.pop("settings_password_hash", None)
    settings.pop("settings_password_salt", None)
    save_settings(settings)

    return {"message": "Hasło zostało usunięte"}


# ============ ENDPOINTS: EKSPORT/IMPORT USTAWIEŃ ============

from cryptography.fernet import Fernet
from fastapi import UploadFile, File
from fastapi.responses import StreamingResponse
import zipfile
import io
import base64

def get_encryption_key(password: str) -> bytes:
    """Generuje klucz szyfrowania z hasła"""
    # Używamy SHA256 do wygenerowania 32-bajtowego klucza, potem base64
    key = hashlib.sha256(password.encode()).digest()
    return base64.urlsafe_b64encode(key)

def encrypt_password(password: str, encryption_key: bytes) -> str:
    """Szyfruje hasło"""
    if not password:
        return ""
    fernet = Fernet(encryption_key)
    return fernet.encrypt(password.encode()).decode()

def decrypt_password(encrypted: str, encryption_key: bytes) -> str:
    """Deszyfruje hasło"""
    if not encrypted:
        return ""
    try:
        fernet = Fernet(encryption_key)
        return fernet.decrypt(encrypted.encode()).decode()
    except:
        return ""

# Ścieżki do plików konfiguracji AGC
AGC_CONFIG_DIR = Path(os.getenv("DATA_DIR", "/app/data")) / "agc_config"
GTFS_INI_PATH = AGC_CONFIG_DIR / "gtfs.ini"
GTFS_CONFIG_XML_PATH = AGC_CONFIG_DIR / "gtfs_config.xml"

@app.get("/api/settings/export")
async def export_settings(encryption_password: str = Query(..., min_length=8, description="Hasło do szyfrowania (min 8 znaków)")):
    """Eksportuje ustawienia jako plik ZIP z zaszyfrowanymi hasłami"""
    encryption_key = get_encryption_key(encryption_password)

    # Załaduj ustawienia
    settings = load_settings()

    # Zaszyfruj hasła w ustawieniach SFTP
    export_settings = {}

    for key in ['sftp', 'sftp_agc', 'sftp_output']:
        if key in settings:
            config = settings[key].copy()
            if config.get('password'):
                config['password'] = encrypt_password(config['password'], encryption_key)
                config['password_encrypted'] = True
            export_settings[key] = config

    # Utwórz ZIP w pamięci
    zip_buffer = io.BytesIO()
    with zipfile.ZipFile(zip_buffer, 'w', zipfile.ZIP_DEFLATED) as zf:
        # Dodaj settings.json
        zf.writestr('settings.json', json.dumps(export_settings, indent=2))

        # Dodaj gtfs.ini jeśli istnieje
        if GTFS_INI_PATH.exists():
            zf.write(GTFS_INI_PATH, 'gtfs.ini')

        # Dodaj gtfs_config.xml jeśli istnieje
        if GTFS_CONFIG_XML_PATH.exists():
            zf.write(GTFS_CONFIG_XML_PATH, 'gtfs_config.xml')

        # Dodaj metadane
        metadata = {
            "exported_at": datetime.now().isoformat(),
            "version": "1.0",
            "files": ["settings.json"]
        }
        if GTFS_INI_PATH.exists():
            metadata["files"].append("gtfs.ini")
        if GTFS_CONFIG_XML_PATH.exists():
            metadata["files"].append("gtfs_config.xml")
        zf.writestr('metadata.json', json.dumps(metadata, indent=2))

    zip_buffer.seek(0)

    filename = f"gtfs_settings_{datetime.now().strftime('%Y%m%d_%H%M%S')}.zip"

    return StreamingResponse(
        zip_buffer,
        media_type="application/zip",
        headers={"Content-Disposition": f"attachment; filename={filename}"}
    )


@app.post("/api/settings/import")
async def import_settings(
    file: UploadFile = File(...),
    encryption_password: str = Query(..., min_length=8, description="Hasło do odszyfrowania")
):
    """Importuje ustawienia z pliku ZIP"""
    encryption_key = get_encryption_key(encryption_password)

    # Sprawdź typ pliku
    if not file.filename.endswith('.zip'):
        raise HTTPException(status_code=400, detail="Plik musi być archiwum ZIP")

    try:
        content = await file.read()
        zip_buffer = io.BytesIO(content)

        with zipfile.ZipFile(zip_buffer, 'r') as zf:
            # Sprawdź czy zawiera settings.json
            if 'settings.json' not in zf.namelist():
                raise HTTPException(status_code=400, detail="Archiwum nie zawiera pliku settings.json")

            # Wczytaj settings.json
            imported_settings = json.loads(zf.read('settings.json').decode('utf-8'))

            # Odszyfruj hasła
            for key in ['sftp', 'sftp_agc', 'sftp_output']:
                if key in imported_settings:
                    config = imported_settings[key]
                    if config.get('password_encrypted') and config.get('password'):
                        decrypted = decrypt_password(config['password'], encryption_key)
                        if not decrypted and config['password']:
                            raise HTTPException(status_code=400, detail="Nieprawidłowe hasło szyfrowania - nie można odszyfrować ustawień")
                        config['password'] = decrypted
                        del config['password_encrypted']

            # Załaduj istniejące ustawienia i zaktualizuj
            current_settings = load_settings()
            for key in ['sftp', 'sftp_agc', 'sftp_output']:
                if key in imported_settings:
                    current_settings[key] = imported_settings[key]

            save_settings(current_settings)

            # Wyodrębnij pliki konfiguracji
            AGC_CONFIG_DIR.mkdir(parents=True, exist_ok=True)

            extracted_files = ['settings.json']

            if 'gtfs.ini' in zf.namelist():
                zf.extract('gtfs.ini', AGC_CONFIG_DIR)
                # Przenieś plik do właściwej lokalizacji
                extracted_path = AGC_CONFIG_DIR / 'gtfs.ini'
                if extracted_path.exists():
                    extracted_files.append('gtfs.ini')

            if 'gtfs_config.xml' in zf.namelist():
                zf.extract('gtfs_config.xml', AGC_CONFIG_DIR)
                extracted_path = AGC_CONFIG_DIR / 'gtfs_config.xml'
                if extracted_path.exists():
                    extracted_files.append('gtfs_config.xml')

            return {
                "success": True,
                "message": f"Zaimportowano ustawienia",
                "imported_files": extracted_files
            }

    except zipfile.BadZipFile:
        raise HTTPException(status_code=400, detail="Nieprawidłowy plik ZIP")
    except json.JSONDecodeError:
        raise HTTPException(status_code=400, detail="Nieprawidłowy format pliku settings.json")
    except HTTPException:
        raise
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Błąd importu: {str(e)}")


# ============ ENDPOINTS: LOGI ============

@app.get("/api/logs")
async def get_logs(
    operation_type: Optional[str] = None,
    limit: int = Query(50, le=200),
    db: Session = Depends(get_db)
):
    """Pobiera logi operacji"""
    query = db.query(OperationLog)

    if operation_type:
        query = query.filter(OperationLog.operation_type == operation_type)

    logs = query.order_by(OperationLog.started_at.desc()).limit(limit).all()

    return [
        {
            "id": log.id,
            "operation_type": log.operation_type,
            "status": log.status,
            "started_at": log.started_at.isoformat() if log.started_at else None,
            "finished_at": log.finished_at.isoformat() if log.finished_at else None,
            "source_files": json.loads(log.source_files) if log.source_files else [],
            "result_file": log.result_file,
            "routes_count": log.routes_count,
            "stops_count": log.stops_count,
            "trips_count": log.trips_count,
            "stop_times_count": log.stop_times_count,
            "calendar_count": log.calendar_count,
            "feed_start_date": log.feed_start_date,
            "feed_end_date": log.feed_end_date,
            "feed_version": log.feed_version,
            "error_message": log.error_message,
            "details": json.loads(log.details) if log.details else None
        }
        for log in logs
    ]


@app.get("/api/logs/{log_id}")
async def get_log(log_id: int, db: Session = Depends(get_db)):
    """Pobiera szczegóły logu"""
    log = db.query(OperationLog).filter(OperationLog.id == log_id).first()
    if not log:
        raise HTTPException(status_code=404, detail="Log nie znaleziony")

    return {
        "id": log.id,
        "operation_type": log.operation_type,
        "status": log.status,
        "started_at": log.started_at.isoformat() if log.started_at else None,
        "finished_at": log.finished_at.isoformat() if log.finished_at else None,
        "source_files": json.loads(log.source_files) if log.source_files else [],
        "result_file": log.result_file,
        "routes_count": log.routes_count,
        "stops_count": log.stops_count,
        "trips_count": log.trips_count,
        "stop_times_count": log.stop_times_count,
        "calendar_count": log.calendar_count,
        "feed_start_date": log.feed_start_date,
        "feed_end_date": log.feed_end_date,
        "feed_version": log.feed_version,
        "error_message": log.error_message,
        "details": json.loads(log.details) if log.details else None
    }


@app.delete("/api/logs")
async def clear_logs(db: Session = Depends(get_db)):
    """Usuwa wszystkie logi"""
    db.query(OperationLog).delete()
    db.commit()
    return {"message": "Logi zostały usunięte"}


# ============ ENDPOINTS: KALENDARZ ============

@app.get("/api/calendar/dates")
async def get_calendar_dates(db: Session = Depends(get_db)):
    """Pobiera unikalne daty zmian rozkładu z tabeli calendar"""
    # Pobierz wszystkie unikalne start_date i end_date
    start_dates = db.query(Calendar.start_date).distinct().all()
    end_dates = db.query(Calendar.end_date).distinct().all()

    # Zbierz unikalne daty
    all_dates = set()
    for d in start_dates:
        if d[0]:
            all_dates.add(d[0])
    for d in end_dates:
        if d[0]:
            all_dates.add(d[0])

    # Sortuj daty
    sorted_dates = sorted(list(all_dates))

    # Pobierz zakres dat z feed_info
    feed = db.query(FeedInfo).order_by(FeedInfo.loaded_at.desc()).first()
    feed_start = feed.feed_start_date if feed else None
    feed_end = feed.feed_end_date if feed else None

    return {
        "change_dates": sorted_dates,
        "feed_start_date": feed_start,
        "feed_end_date": feed_end
    }


# ============ ENDPOINTS: AGC BACKUP ============

@app.get("/api/agc/backups")
async def get_agc_backups(days: int = Query(default=30, description="Liczba dni wstecz")):
    """Pobiera listę dostępnych backupów AGC z SFTP"""
    try:
        backups = AgcBackupManager.get_available_backups(days)
        return {"backups": backups}
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


@app.get("/api/agc/backups/local")
async def get_local_agc_backups():
    """Pobiera listę lokalnie pobranych backupów AGC"""
    local_dir = Path("/app/data/agc_backups")
    local_dir.mkdir(exist_ok=True)

    files = []
    for filepath in local_dir.glob("*.tar.gz"):
        # Wyciągnij datę z nazwy pliku
        import re
        match = re.search(r'(\d{4})(\d{2})(\d{2})', filepath.name)
        file_date = None
        if match:
            try:
                file_date = f"{match.group(1)}.{match.group(2)}.{match.group(3)}"
            except:
                pass

        files.append({
            "filename": filepath.name,
            "date": file_date,
            "size": filepath.stat().st_size,
            "downloaded_at": datetime.fromtimestamp(filepath.stat().st_mtime).isoformat()
        })

    return {"backups": sorted(files, key=lambda x: x.get('downloaded_at', ''), reverse=True)}


class AgcDownloadRequest(BaseModel):
    filename: str


@app.post("/api/agc/backups/download")
async def download_agc_backup(request: AgcDownloadRequest, background_tasks: BackgroundTasks):
    """Pobiera backup AGC z SFTP bez konwersji"""
    task_id = f"agc_download_{datetime.now().timestamp()}"
    task_status[task_id] = {"status": "running", "progress": 0, "message": "Rozpoczynanie pobierania..."}

    def download_task():
        local_dir = Path("/app/data/agc_backups")
        local_dir.mkdir(exist_ok=True)

        def progress_callback(msg, pct):
            task_status[task_id]["message"] = msg
            task_status[task_id]["progress"] = pct

        try:
            result = AgcBackupManager.download_backup(request.filename, local_dir, progress_callback)
            if result:
                task_status[task_id] = {
                    "status": "completed",
                    "progress": 100,
                    "message": f"Pobrano: {request.filename}",
                    "filename": request.filename
                }
            else:
                task_status[task_id] = {
                    "status": "error",
                    "error": "Nie udało się pobrać pliku"
                }
        except Exception as e:
            task_status[task_id] = {
                "status": "error",
                "error": str(e)
            }

    background_tasks.add_task(download_task)
    return {"task_id": task_id}


@app.delete("/api/agc/backups/local/{filename}")
async def delete_local_agc_backup(filename: str):
    """Usuwa lokalny backup AGC"""
    local_dir = Path("/app/data/agc_backups")
    filepath = local_dir / filename

    if not filepath.exists():
        raise HTTPException(status_code=404, detail="Plik nie istnieje")

    filepath.unlink()
    return {"message": f"Usunięto: {filename}"}


class AgcConvertRequest(BaseModel):
    filename: str
    days_ahead: int = 14


@app.post("/api/agc/convert")
async def start_agc_conversion(
    request: AgcConvertRequest,
    background_tasks: BackgroundTasks,
    db: Session = Depends(get_db)
):
    """Uruchamia konwersję backupu AGC na paczkę GTFS"""
    import uuid
    task_id = str(uuid.uuid4())[:8]

    # Utwórz zadanie w bazie
    agc_task = AgcTask(
        task_id=task_id,
        status="pending",
        backup_filename=request.filename,
        days_ahead=request.days_ahead,
        progress=0,
        progress_message="Oczekiwanie na start..."
    )
    db.add(agc_task)
    db.commit()

    def do_conversion():
        from .database import SessionLocal
        session = SessionLocal()

        def progress_callback(message, progress=None, step=None):
            try:
                task = session.query(AgcTask).filter(AgcTask.task_id == task_id).first()
                if task:
                    task.progress_message = message
                    if progress is not None:
                        task.progress = progress
                    if step:
                        task.current_step = step
                    session.commit()

                # Aktualizuj też pamięć dla kompatybilności
                if task_id in task_status:
                    task_status[task_id]["message"] = message
                    if progress is not None:
                        task_status[task_id]["progress"] = progress
                    if step:
                        task_status[task_id]["step"] = step
            except Exception as e:
                print(f"Błąd aktualizacji postępu: {e}")

        try:
            # Oznacz jako uruchomione
            task = session.query(AgcTask).filter(AgcTask.task_id == task_id).first()
            task.status = "running"
            task.started_at = datetime.utcnow()
            session.commit()

            task_status[task_id] = {
                "status": "running",
                "message": "Rozpoczynanie konwersji...",
                "progress": 0
            }

            zip_path, stats = convert_agc_backup_to_gtfs(
                task_id=task_id,
                backup_filename=request.filename,
                days_ahead=request.days_ahead,
                db_session=session,
                progress_callback=progress_callback
            )

            # Zapisz wyniki
            task = session.query(AgcTask).filter(AgcTask.task_id == task_id).first()
            task.status = "completed"
            task.finished_at = datetime.utcnow()
            task.progress = 100
            task.progress_message = "Konwersja zakończona"
            task.result_file = zip_path.name
            task.routes_count = stats.get('routes', 0)
            task.stops_count = stats.get('stops', 0)
            task.trips_count = stats.get('trips', 0)
            task.stop_times_count = stats.get('stop_times', 0)
            task.calendar_count = stats.get('calendar', 0)
            task.feed_start_date = stats.get('feed_start_date')
            task.feed_end_date = stats.get('feed_end_date')
            task.logs = stats.get('logs')
            session.commit()

            task_status[task_id] = {
                "status": "completed",
                "message": "Konwersja zakończona",
                "progress": 100,
                "result": {
                    "filename": zip_path.name,
                    "stats": stats
                }
            }
        except CancelledException as e:
            # Obsługa anulowania
            task = session.query(AgcTask).filter(AgcTask.task_id == task_id).first()
            if task and task.status != "cancelled":
                task.status = "cancelled"
                task.finished_at = datetime.utcnow()
                task.progress_message = "Anulowano"
                session.commit()

            task_status[task_id] = {
                "status": "cancelled",
                "message": "Zadanie zostało anulowane"
            }
        except Exception as e:
            task = session.query(AgcTask).filter(AgcTask.task_id == task_id).first()
            if task:
                task.status = "error"
                task.finished_at = datetime.utcnow()
                task.error_message = str(e)
                session.commit()

            task_status[task_id] = {
                "status": "error",
                "error": str(e)
            }
        finally:
            session.close()

    background_tasks.add_task(do_conversion)
    return {"task_id": task_id}


@app.get("/api/agc/tasks")
async def get_agc_tasks(
    limit: int = Query(default=20, description="Limit wyników"),
    db: Session = Depends(get_db)
):
    """Pobiera listę zadań AGC"""
    tasks = db.query(AgcTask).order_by(AgcTask.created_at.desc()).limit(limit).all()
    return {
        "tasks": [
            {
                "task_id": t.task_id,
                "status": t.status,
                "created_at": t.created_at.isoformat() if t.created_at else None,
                "started_at": t.started_at.isoformat() if t.started_at else None,
                "finished_at": t.finished_at.isoformat() if t.finished_at else None,
                "backup_filename": t.backup_filename,
                "days_ahead": t.days_ahead,
                "progress": t.progress,
                "progress_message": t.progress_message,
                "current_step": t.current_step,
                "result_file": t.result_file,
                "routes_count": t.routes_count,
                "stops_count": t.stops_count,
                "trips_count": t.trips_count,
                "stop_times_count": t.stop_times_count,
                "calendar_count": t.calendar_count,
                "feed_start_date": t.feed_start_date,
                "feed_end_date": t.feed_end_date,
                "error_message": t.error_message
            }
            for t in tasks
        ]
    }


@app.get("/api/agc/tasks/{task_id}")
async def get_agc_task(task_id: str, db: Session = Depends(get_db)):
    """Pobiera szczegóły zadania AGC"""
    task = db.query(AgcTask).filter(AgcTask.task_id == task_id).first()
    if not task:
        raise HTTPException(status_code=404, detail="Zadanie nie znalezione")

    return {
        "task_id": task.task_id,
        "status": task.status,
        "created_at": task.created_at.isoformat() if task.created_at else None,
        "started_at": task.started_at.isoformat() if task.started_at else None,
        "finished_at": task.finished_at.isoformat() if task.finished_at else None,
        "backup_filename": task.backup_filename,
        "days_ahead": task.days_ahead,
        "progress": task.progress,
        "progress_message": task.progress_message,
        "current_step": task.current_step,
        "result_file": task.result_file,
        "routes_count": task.routes_count,
        "stops_count": task.stops_count,
        "trips_count": task.trips_count,
        "stop_times_count": task.stop_times_count,
        "calendar_count": task.calendar_count,
        "feed_start_date": task.feed_start_date,
        "feed_end_date": task.feed_end_date,
        "error_message": task.error_message,
        "logs": json.loads(task.logs) if task.logs else None
    }


@app.get("/api/agc/tasks/running/current")
async def get_running_agc_task(db: Session = Depends(get_db)):
    """Pobiera aktualnie działające zadanie AGC (jeśli istnieje)"""
    task = db.query(AgcTask).filter(AgcTask.status == "running").first()
    if not task:
        return {"task": None}

    return {
        "task": {
            "task_id": task.task_id,
            "status": task.status,
            "created_at": task.created_at.isoformat() if task.created_at else None,
            "started_at": task.started_at.isoformat() if task.started_at else None,
            "backup_filename": task.backup_filename,
            "days_ahead": task.days_ahead,
            "progress": task.progress,
            "progress_message": task.progress_message,
            "current_step": task.current_step
        }
    }


@app.post("/api/agc/tasks/{task_id}/cancel")
async def cancel_agc_task(task_id: str, db: Session = Depends(get_db)):
    """Anuluje zadanie AGC"""
    task = db.query(AgcTask).filter(AgcTask.task_id == task_id).first()
    if not task:
        raise HTTPException(status_code=404, detail="Zadanie nie znalezione")

    if task.status not in ["pending", "running"]:
        raise HTTPException(status_code=400, detail=f"Nie można anulować zadania o statusie: {task.status}")

    # Ustaw flagę anulowania
    task.cancelled = True
    task.status = "cancelled"
    task.finished_at = datetime.utcnow()
    task.progress_message = "Anulowano przez użytkownika"
    db.commit()

    # Aktualizuj też pamięć dla kompatybilności
    if task_id in task_status:
        task_status[task_id] = {
            "status": "cancelled",
            "message": "Anulowano przez użytkownika"
        }

    return {"message": "Zadanie zostało anulowane", "task_id": task_id}


@app.get("/api/agc/status")
async def get_agc_mssql_status():
    """Sprawdza status połączenia z SQL Server"""
    import pymssql

    mssql_server = os.getenv("MSSQL_SERVER", "mssql")
    mssql_password = os.getenv("MSSQL_SA_PASSWORD", "GtfsPass123!")

    try:
        conn = pymssql.connect(
            server=mssql_server,
            user="sa",
            password=mssql_password,
            database="master",
            login_timeout=5
        )
        conn.close()
        return {"status": "connected", "server": mssql_server}
    except Exception as e:
        return {"status": "disconnected", "error": str(e), "server": mssql_server}


@app.get("/api/agc/config")
async def get_agc_gtfs_config():
    """Pobiera status konfiguracji GTFS z plików gtfs.ini i gtfs_config.xml"""
    from .services.agc_converter import get_gtfs_config, GTFS_INI_PATH, GTFS_CONFIG_XML_PATH

    config = get_gtfs_config()

    return {
        "files": {
            "gtfs_ini": {
                "path": str(GTFS_INI_PATH),
                "exists": GTFS_INI_PATH.exists(),
            },
            "gtfs_config_xml": {
                "path": str(GTFS_CONFIG_XML_PATH),
                "exists": GTFS_CONFIG_XML_PATH.exists(),
            }
        },
        "agency": {
            "name": config.get_agency_name(),
            "url": config.get_agency_url(),
            "phone": config.get_agency_phone()
        },
        "publisher": {
            "name": config.get_publisher_name(),
            "url": config.get_publisher_url(),
            "email": config.get_publisher_email()
        },
        "urls": {
            "line_url": config.get_line_url(),
            "stop_url": config.get_stop_url()
        },
        "defaults": {
            "days_to_export": config.get_default_days()
        },
        "line_mapping": {
            "enabled": config.has_line_mapping(),
            "count": len(config.line_mapping),
            "sample": dict(list(config.line_mapping.items())[:10]) if config.line_mapping else {}
        }
    }


# ============ AGC SCHEDULER ============

class AgcScheduleConfig(BaseModel):
    enabled: bool = False
    cron_hour: int = 3  # Godzina uruchomienia (domyślnie 3:00)
    cron_minute: int = 0
    days_ahead: int = 14
    auto_select_latest: bool = True  # Automatycznie wybierz najnowszy backup


@app.get("/api/agc/schedule")
async def get_agc_schedule():
    """Pobiera konfigurację harmonogramu AGC"""
    settings = load_settings()
    agc_schedule = settings.get("agc_schedule", {
        "enabled": False,
        "cron_hour": 3,
        "cron_minute": 0,
        "days_ahead": 14,
        "auto_select_latest": True
    })
    return agc_schedule


@app.post("/api/agc/schedule")
async def save_agc_schedule(config: AgcScheduleConfig):
    """Zapisuje konfigurację harmonogramu AGC"""
    settings = load_settings()
    settings["agc_schedule"] = config.model_dump()
    save_settings(settings)

    # TODO: Zaktualizuj scheduler jeśli jest uruchomiony

    return {"message": "Harmonogram zapisany", "config": config.model_dump()}


# ==================== DATASETS API ====================

@app.get("/api/datasets")
async def get_datasets(db: Session = Depends(get_db)):
    """Pobiera listę wszystkich datasetów"""
    datasets = db.query(Dataset).order_by(Dataset.loaded_at.desc()).all()

    # Jeśli są datasety ale żaden nie jest główny - ustaw pierwszy jako główny
    if datasets and not any(d.is_primary for d in datasets):
        datasets[0].is_primary = True
        db.commit()

    return {
        "datasets": [
            {
                "id": d.id,
                "name": d.name,
                "source_file": d.source_file,
                "source_type": d.source_type,
                "loaded_at": d.loaded_at.isoformat() if d.loaded_at else None,
                "feed_start_date": d.feed_start_date,
                "feed_end_date": d.feed_end_date,
                "feed_version": d.feed_version,
                "is_primary": d.is_primary,
                "routes_count": d.routes_count,
                "stops_count": d.stops_count,
                "trips_count": d.trips_count,
                "stop_times_count": d.stop_times_count
            }
            for d in datasets
        ]
    }


@app.get("/api/datasets/{dataset_id}")
async def get_dataset(dataset_id: int, db: Session = Depends(get_db)):
    """Pobiera szczegóły datasetu"""
    dataset = db.query(Dataset).filter(Dataset.id == dataset_id).first()
    if not dataset:
        raise HTTPException(status_code=404, detail="Dataset nie znaleziony")

    return {
        "id": dataset.id,
        "name": dataset.name,
        "source_file": dataset.source_file,
        "source_type": dataset.source_type,
        "loaded_at": dataset.loaded_at.isoformat() if dataset.loaded_at else None,
        "feed_start_date": dataset.feed_start_date,
        "feed_end_date": dataset.feed_end_date,
        "feed_version": dataset.feed_version,
        "is_primary": dataset.is_primary,
        "routes_count": dataset.routes_count,
        "stops_count": dataset.stops_count,
        "trips_count": dataset.trips_count,
        "stop_times_count": dataset.stop_times_count
    }


@app.delete("/api/datasets/{dataset_id}")
async def delete_dataset(dataset_id: int, background_tasks: BackgroundTasks, db: Session = Depends(get_db)):
    """Usuwa dataset (background task z progress tracking)"""
    dataset = db.query(Dataset).filter(Dataset.id == dataset_id).first()
    if not dataset:
        raise HTTPException(status_code=404, detail="Dataset nie znaleziony")

    name = dataset.name
    task_id = f"delete_dataset_{dataset_id}_{datetime.now().timestamp()}"
    task_status[task_id] = {"status": "running", "progress": 0, "message": f"Rozpoczynanie usuwania datasetu '{name}'..."}

    def delete_task():
        from .database import SessionLocal
        db_session = SessionLocal()

        try:
            # Pobierz dataset
            ds = db_session.query(Dataset).filter(Dataset.id == dataset_id).first()
            if not ds:
                task_status[task_id] = {"status": "error", "error": "Dataset nie znaleziony"}
                return

            # Policz rekordy do usunięcia
            task_status[task_id]["message"] = "Liczenie rekordów..."
            task_status[task_id]["progress"] = 5

            stop_times_count = db_session.query(StopTime).filter(StopTime.dataset_id == dataset_id).count()
            trips_count = db_session.query(Trip).filter(Trip.dataset_id == dataset_id).count()
            shapes_count = db_session.query(Shape).filter(Shape.dataset_id == dataset_id).count()

            total_tables = 6
            current = 0

            # Usuwanie w odpowiedniej kolejności
            task_status[task_id]["message"] = f"Usuwanie stop_times ({stop_times_count:,} rekordów)..."
            task_status[task_id]["progress"] = 10
            db_session.query(StopTime).filter(StopTime.dataset_id == dataset_id).delete(synchronize_session=False)
            db_session.commit()
            current += 1
            task_status[task_id]["progress"] = 40

            task_status[task_id]["message"] = f"Usuwanie trips ({trips_count:,} rekordów)..."
            db_session.query(Trip).filter(Trip.dataset_id == dataset_id).delete(synchronize_session=False)
            db_session.commit()
            current += 1
            task_status[task_id]["progress"] = 55

            task_status[task_id]["message"] = f"Usuwanie shapes ({shapes_count:,} rekordów)..."
            db_session.query(Shape).filter(Shape.dataset_id == dataset_id).delete(synchronize_session=False)
            db_session.commit()
            current += 1
            task_status[task_id]["progress"] = 70

            task_status[task_id]["message"] = "Usuwanie calendar..."
            db_session.query(Calendar).filter(Calendar.dataset_id == dataset_id).delete(synchronize_session=False)
            db_session.commit()
            current += 1
            task_status[task_id]["progress"] = 80

            task_status[task_id]["message"] = "Usuwanie routes i stops..."
            db_session.query(Route).filter(Route.dataset_id == dataset_id).delete(synchronize_session=False)
            db_session.query(Stop).filter(Stop.dataset_id == dataset_id).delete(synchronize_session=False)
            db_session.commit()
            current += 1
            task_status[task_id]["progress"] = 90

            task_status[task_id]["message"] = "Usuwanie datasetu..."
            db_session.delete(ds)
            db_session.commit()

            task_status[task_id] = {
                "status": "completed",
                "progress": 100,
                "message": f"Dataset '{name}' został usunięty"
            }
        except Exception as e:
            db_session.rollback()
            task_status[task_id] = {
                "status": "error",
                "error": f"Błąd podczas usuwania datasetu: {str(e)}"
            }
        finally:
            db_session.close()

    background_tasks.add_task(delete_task)
    return {"task_id": task_id, "message": f"Rozpoczęto usuwanie datasetu '{name}'"}


@app.post("/api/datasets/{dataset_id}/set-primary")
async def set_primary_dataset(dataset_id: int, db: Session = Depends(get_db)):
    """Ustawia dataset jako główny"""
    dataset = db.query(Dataset).filter(Dataset.id == dataset_id).first()
    if not dataset:
        raise HTTPException(status_code=404, detail="Dataset nie znaleziony")

    # Usuń flagę is_primary z innych datasetów
    db.query(Dataset).update({Dataset.is_primary: False})

    # Ustaw flagę na wybranym datasecie
    dataset.is_primary = True
    db.commit()

    return {"message": f"Dataset '{dataset.name}' został ustawiony jako główny"}


@app.post("/api/datasets/recalculate-stats")
async def recalculate_dataset_stats(db: Session = Depends(get_db)):
    """Przelicza statystyki dla wszystkich datasetów"""
    datasets = db.query(Dataset).all()
    updated = []

    for dataset in datasets:
        old_stats = {
            "routes": dataset.routes_count,
            "stops": dataset.stops_count,
            "trips": dataset.trips_count,
            "stop_times": dataset.stop_times_count
        }

        # Przelicz statystyki
        dataset.routes_count = db.query(Route).filter(Route.dataset_id == dataset.id).count()
        dataset.stops_count = db.query(Stop).filter(Stop.dataset_id == dataset.id).count()
        dataset.trips_count = db.query(Trip).filter(Trip.dataset_id == dataset.id).count()
        dataset.stop_times_count = db.query(StopTime).filter(StopTime.dataset_id == dataset.id).count()

        new_stats = {
            "routes": dataset.routes_count,
            "stops": dataset.stops_count,
            "trips": dataset.trips_count,
            "stop_times": dataset.stop_times_count
        }

        if old_stats != new_stats:
            updated.append({
                "id": dataset.id,
                "name": dataset.name,
                "old": old_stats,
                "new": new_stats
            })

    db.commit()

    return {
        "message": f"Przeliczono statystyki dla {len(datasets)} datasetów",
        "updated": updated
    }


@app.delete("/api/datasets/duplicates")
async def remove_duplicate_datasets(db: Session = Depends(get_db)):
    """Usuwa duplikaty datasetów (zostawia najstarszy)"""
    from sqlalchemy import func

    # Znajdź nazwy z duplikatami
    duplicates = db.query(Dataset.name, func.count(Dataset.id).label('count'))\
        .group_by(Dataset.name)\
        .having(func.count(Dataset.id) > 1)\
        .all()

    removed = []
    for name, count in duplicates:
        # Pobierz wszystkie datasety o tej nazwie, posortowane po ID
        datasets_with_name = db.query(Dataset)\
            .filter(Dataset.name == name)\
            .order_by(Dataset.id)\
            .all()

        # Usuń wszystkie oprócz pierwszego (najstarszego)
        for ds in datasets_with_name[1:]:
            removed.append({"id": ds.id, "name": ds.name})
            db.delete(ds)

    db.commit()

    return {
        "message": f"Usunięto {len(removed)} duplikatów",
        "removed": removed
    }


@app.get("/api/datasets/{dataset_id}/routes")
async def get_dataset_routes(
    dataset_id: int,
    search: Optional[str] = None,
    db: Session = Depends(get_db)
):
    """Pobiera listę linii dla datasetu"""
    dataset = db.query(Dataset).filter(Dataset.id == dataset_id).first()
    if not dataset:
        raise HTTPException(status_code=404, detail="Dataset nie znaleziony")

    query = db.query(Route).filter(Route.dataset_id == dataset_id)

    if search:
        query = query.filter(
            or_(
                Route.route_short_name.ilike(f"%{search}%"),
                Route.route_long_name.ilike(f"%{search}%")
            )
        )

    routes = query.order_by(Route.route_short_name).all()

    return {
        "routes": [
            {
                "route_id": r.route_id,
                "route_short_name": r.route_short_name,
                "route_long_name": r.route_long_name,
                "route_type": r.route_type,
                "route_color": r.route_color
            }
            for r in routes
        ]
    }


@app.get("/api/datasets/{dataset_id}/routes/{route_short_name}/stops")
async def get_dataset_route_stops(
    dataset_id: int,
    route_short_name: str,
    direction_id: int = 0,
    db: Session = Depends(get_db)
):
    """Pobiera przystanki dla linii w datasecie"""
    dataset = db.query(Dataset).filter(Dataset.id == dataset_id).first()
    if not dataset:
        raise HTTPException(status_code=404, detail="Dataset nie znaleziony")

    # Znajdź linię
    route = db.query(Route).filter(
        Route.dataset_id == dataset_id,
        Route.route_short_name == route_short_name
    ).first()

    if not route:
        raise HTTPException(status_code=404, detail="Linia nie znaleziona")

    # Znajdź trip z NAJWIĘKSZĄ liczbą przystanków dla tego kierunku
    # (żeby pokazać pełną trasę, nie skrócony wariant)
    from sqlalchemy import func
    trip_with_most_stops = db.query(
        Trip.trip_id,
        func.count(StopTime.stop_id).label('stops_count')
    ).join(
        StopTime, and_(Trip.trip_id == StopTime.trip_id, Trip.dataset_id == StopTime.dataset_id)
    ).filter(
        Trip.dataset_id == dataset_id,
        Trip.route_id == route.route_id,
        Trip.direction_id == direction_id
    ).group_by(Trip.trip_id).order_by(func.count(StopTime.stop_id).desc()).first()

    if not trip_with_most_stops:
        return {"stops": []}

    trip = db.query(Trip).filter(
        Trip.dataset_id == dataset_id,
        Trip.trip_id == trip_with_most_stops.trip_id
    ).first()

    # Pobierz przystanki
    stop_times = db.query(
        StopTime.stop_sequence,
        Stop.stop_id,
        Stop.stop_name,
        Stop.stop_lat,
        Stop.stop_lon
    ).join(
        Stop, and_(StopTime.stop_id == Stop.stop_id, StopTime.dataset_id == Stop.dataset_id)
    ).filter(
        StopTime.dataset_id == dataset_id,
        StopTime.trip_id == trip.trip_id
    ).order_by(
        StopTime.stop_sequence
    ).all()

    return {
        "stops": [
            {
                "stop_sequence": st[0],
                "stop_id": st[1],
                "stop_name": st[2],
                "stop_lat": st[3],
                "stop_lon": st[4]
            }
            for st in stop_times
        ]
    }


class CompareRequest(BaseModel):
    dataset_a: int
    dataset_b: int


@app.post("/api/datasets/compare/routes")
async def compare_routes(request: CompareRequest, db: Session = Depends(get_db)):
    """Porównuje linie między dwoma datasetami"""
    # Pobierz linie z obu datasetów
    routes_a = db.query(Route).filter(Route.dataset_id == request.dataset_a).all()
    routes_b = db.query(Route).filter(Route.dataset_id == request.dataset_b).all()

    # Utwórz słowniki dla łatwego porównania (case-insensitive)
    dict_a = {(r.route_short_name or '').lower(): r for r in routes_a}
    dict_b = {(r.route_short_name or '').lower(): r for r in routes_b}

    only_in_a = []
    only_in_b = []
    in_both = []
    different = []

    # Linie tylko w A
    for name_lower, route in dict_a.items():
        if name_lower not in dict_b:
            only_in_a.append({
                "route_id": route.route_id,
                "route_short_name": route.route_short_name,
                "route_long_name": route.route_long_name,
                "route_type": route.route_type,
                "route_color": route.route_color
            })

    # Linie tylko w B
    for name_lower, route in dict_b.items():
        if name_lower not in dict_a:
            only_in_b.append({
                "route_id": route.route_id,
                "route_short_name": route.route_short_name,
                "route_long_name": route.route_long_name,
                "route_type": route.route_type,
                "route_color": route.route_color
            })

    # Linie w obu - sprawdź różnice
    for name_lower in dict_a:
        if name_lower in dict_b:
            route_a = dict_a[name_lower]
            route_b = dict_b[name_lower]

            differences = []
            # Porównanie case-insensitive dla route_long_name
            long_name_a = (route_a.route_long_name or '').lower()
            long_name_b = (route_b.route_long_name or '').lower()
            if long_name_a != long_name_b:
                differences.append({
                    "field": "route_long_name",
                    "value_a": route_a.route_long_name,
                    "value_b": route_b.route_long_name
                })
            if route_a.route_type != route_b.route_type:
                differences.append({
                    "field": "route_type",
                    "value_a": route_a.route_type,
                    "value_b": route_b.route_type
                })
            # Kolory są ignorowane w porównaniu - używamy stałych kolorów na froncie

            if differences:
                different.append({
                    "route_short_name": route_a.route_short_name,
                    "route_id_a": route_a.route_id,
                    "route_id_b": route_b.route_id,
                    "differences": differences
                })
            else:
                in_both.append({
                    "route_short_name": route_a.route_short_name,
                    "route_id_a": route_a.route_id,
                    "route_id_b": route_b.route_id
                })

    return {
        "summary": {
            "only_in_a": len(only_in_a),
            "only_in_b": len(only_in_b),
            "in_both": len(in_both),
            "different": len(different)
        },
        "only_in_a": only_in_a,
        "only_in_b": only_in_b,
        "in_both": in_both,
        "different": different
    }


@app.post("/api/datasets/compare/stops")
async def compare_stops(request: CompareRequest, db: Session = Depends(get_db)):
    """Porównuje przystanki między dwoma datasetami"""
    # Pobierz przystanki z obu datasetów
    stops_a = db.query(Stop).filter(Stop.dataset_id == request.dataset_a).all()
    stops_b = db.query(Stop).filter(Stop.dataset_id == request.dataset_b).all()

    # Utwórz słowniki dla łatwego porównania (po stop_id)
    dict_a = {s.stop_id: s for s in stops_a}
    dict_b = {s.stop_id: s for s in stops_b}

    only_in_a = []
    only_in_b = []
    in_both = []
    different = []

    # Przystanki tylko w A
    for stop_id, stop in dict_a.items():
        if stop_id not in dict_b:
            only_in_a.append({
                "stop_id": stop.stop_id,
                "stop_name": stop.stop_name,
                "stop_lat": stop.stop_lat,
                "stop_lon": stop.stop_lon,
                "city": stop.city
            })

    # Przystanki tylko w B
    for stop_id, stop in dict_b.items():
        if stop_id not in dict_a:
            only_in_b.append({
                "stop_id": stop.stop_id,
                "stop_name": stop.stop_name,
                "stop_lat": stop.stop_lat,
                "stop_lon": stop.stop_lon,
                "city": stop.city
            })

    def normalize_stop_name(name: str) -> str:
        """Normalizuje nazwę przystanku do porównania - usuwa 'nż' i inne oznaczenia"""
        if not name:
            return ''
        normalized = name.lower().strip()
        # Usuń oznaczenie "nż" (na żądanie) z końca nazwy
        if normalized.endswith(' nż'):
            normalized = normalized[:-3].strip()
        elif normalized.endswith('nż'):
            normalized = normalized[:-2].strip()
        return normalized

    # Przystanki w obu - sprawdź różnice
    for stop_id in dict_a:
        if stop_id in dict_b:
            stop_a = dict_a[stop_id]
            stop_b = dict_b[stop_id]

            differences = []
            # Porównanie case-insensitive dla stop_name z normalizacją
            name_a = normalize_stop_name(stop_a.stop_name)
            name_b = normalize_stop_name(stop_b.stop_name)
            if name_a != name_b:
                differences.append({
                    "field": "stop_name",
                    "value_a": stop_a.stop_name,
                    "value_b": stop_b.stop_name
                })
            # Różnica w GPS > 10 metrów
            if stop_a.stop_lat and stop_b.stop_lat:
                lat_diff = abs(stop_a.stop_lat - stop_b.stop_lat)
                lon_diff = abs(stop_a.stop_lon - stop_b.stop_lon)
                if lat_diff > 0.0001 or lon_diff > 0.0001:  # ~10m
                    differences.append({
                        "field": "location",
                        "value_a": f"{stop_a.stop_lat}, {stop_a.stop_lon}",
                        "value_b": f"{stop_b.stop_lat}, {stop_b.stop_lon}"
                    })

            if differences:
                different.append({
                    "stop_id": stop_id,
                    "stop_name_a": stop_a.stop_name,
                    "stop_name_b": stop_b.stop_name,
                    "differences": differences
                })
            else:
                in_both.append(stop_id)

    return {
        "summary": {
            "only_in_a": len(only_in_a),
            "only_in_b": len(only_in_b),
            "in_both": len(in_both),
            "different": len(different)
        },
        "only_in_a": only_in_a[:100],  # Limit dla wydajności
        "only_in_b": only_in_b[:100],
        "different": different[:100]
    }


class CompareTimetableRequest(BaseModel):
    dataset_a: int
    dataset_b: int
    route_short_name: str
    stop_id: str
    direction_id: int = 0
    day_type: str = "weekday"  # weekday, saturday, sunday


@app.post("/api/datasets/compare/timetable")
async def compare_timetable(request: CompareTimetableRequest, db: Session = Depends(get_db)):
    """Porównuje rozkład jazdy dla konkretnej linii i przystanku"""
    from sqlalchemy import text

    # Mapowanie dnia na kolumny kalendarza
    day_filters = {
        "weekday": "c.monday = 1",
        "saturday": "c.saturday = 1",
        "sunday": "c.sunday = 1"
    }
    day_filter = day_filters.get(request.day_type, "c.monday = 1")

    def get_departures(dataset_id: int) -> list:
        # Sprawdź czy kalendarz ma jakiekolwiek dni ustawione
        check_calendar = text("""
            SELECT COUNT(*) as cnt FROM calendar
            WHERE dataset_id = :dataset_id
            AND (monday = 1 OR tuesday = 1 OR wednesday = 1 OR thursday = 1
                 OR friday = 1 OR saturday = 1 OR sunday = 1)
        """)
        has_calendar_days = db.execute(check_calendar, {"dataset_id": dataset_id}).scalar() > 0

        if has_calendar_days:
            # Normalny tryb - filtruj po kalendarzu
            query = text(f"""
                SELECT DISTINCT st.departure_time
                FROM stop_times st
                JOIN trips t ON st.trip_id = t.trip_id AND st.dataset_id = t.dataset_id
                JOIN routes r ON t.route_id = r.route_id AND t.dataset_id = r.dataset_id
                JOIN calendar c ON t.service_id = c.service_id AND t.dataset_id = c.dataset_id
                WHERE st.dataset_id = :dataset_id
                AND r.route_short_name = :route_name
                AND st.stop_id = :stop_id
                AND t.direction_id = :direction_id
                AND {day_filter}
                ORDER BY st.departure_time
            """)
        else:
            # Brak dni w kalendarzu - pobierz wszystkie odjazdy
            query = text("""
                SELECT DISTINCT st.departure_time
                FROM stop_times st
                JOIN trips t ON st.trip_id = t.trip_id AND st.dataset_id = t.dataset_id
                JOIN routes r ON t.route_id = r.route_id AND t.dataset_id = r.dataset_id
                WHERE st.dataset_id = :dataset_id
                AND r.route_short_name = :route_name
                AND st.stop_id = :stop_id
                AND t.direction_id = :direction_id
                ORDER BY st.departure_time
            """)

        return [row[0] for row in db.execute(query, {
            "dataset_id": dataset_id,
            "route_name": request.route_short_name,
            "stop_id": request.stop_id,
            "direction_id": request.direction_id
        }).fetchall()]

    times_a = get_departures(request.dataset_a)
    times_b = get_departures(request.dataset_b)

    # Normalizuj czasy > 24:00 do formatu 0-24 dla porównania
    def normalize_time(t: str) -> str:
        if not t:
            return t
        parts = t.split(':')
        if len(parts) >= 2:
            hour = int(parts[0])
            if hour >= 24:
                hour = hour - 24
            return f"{hour:02d}:{parts[1]}"
        return t

    # Tworzymy słowniki: znormalizowany czas -> oryginalny czas
    norm_a = {normalize_time(t): t for t in times_a}
    norm_b = {normalize_time(t): t for t in times_b}

    set_a = set(norm_a.keys())
    set_b = set(norm_b.keys())

    only_in_a = sorted([norm_a[t] for t in (set_a - set_b)])
    only_in_b = sorted([norm_b[t] for t in (set_b - set_a)])
    in_both = sorted([norm_a[t] for t in (set_a & set_b)])

    return {
        "route_short_name": request.route_short_name,
        "stop_id": request.stop_id,
        "direction_id": request.direction_id,
        "day_type": request.day_type,
        "summary": {
            "total_a": len(times_a),
            "total_b": len(times_b),
            "only_in_a": len(only_in_a),
            "only_in_b": len(only_in_b),
            "in_both": len(in_both)
        },
        "only_in_a": only_in_a,
        "only_in_b": only_in_b,
        "in_both": in_both
    }
