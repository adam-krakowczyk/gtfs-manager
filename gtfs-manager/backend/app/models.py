from sqlalchemy import Column, Integer, String, Float, DateTime, ForeignKey, Boolean, Text, Index, UniqueConstraint
from sqlalchemy.orm import relationship
from datetime import datetime
from .database import Base


class Dataset(Base):
    """Zestaw danych GTFS - do porównywania wielu źródeł"""
    __tablename__ = "datasets"

    id = Column(Integer, primary_key=True, index=True)
    name = Column(String(255), nullable=False)  # np. "Schedule 2026-01-27", "AGC 2026-01-27"
    source_file = Column(String(255))  # Nazwa pliku źródłowego
    source_type = Column(String(50))  # 'schedule', 'agc', 'manual'
    loaded_at = Column(DateTime, default=datetime.utcnow)
    feed_start_date = Column(String(8))
    feed_end_date = Column(String(8))
    feed_version = Column(String(255))
    is_primary = Column(Boolean, default=False)  # Główny dataset używany w przeglądaniu

    # Statystyki
    routes_count = Column(Integer, default=0)
    stops_count = Column(Integer, default=0)
    trips_count = Column(Integer, default=0)
    stop_times_count = Column(Integer, default=0)

    # Relacje
    stops = relationship("Stop", back_populates="dataset", cascade="all, delete-orphan")
    routes = relationship("Route", back_populates="dataset", cascade="all, delete-orphan")
    trips = relationship("Trip", back_populates="dataset", cascade="all, delete-orphan")
    stop_times = relationship("StopTime", back_populates="dataset", cascade="all, delete-orphan")
    calendar = relationship("Calendar", back_populates="dataset", cascade="all, delete-orphan")
    shapes = relationship("Shape", back_populates="dataset", cascade="all, delete-orphan")


class GtfsPackage(Base):
    """Informacje o pobranych paczkach GTFS"""
    __tablename__ = "gtfs_packages"

    id = Column(Integer, primary_key=True, index=True)
    filename = Column(String(255), unique=True, index=True)
    source = Column(String(50))  # 'web' lub 'ftp'
    download_url = Column(Text)
    downloaded_at = Column(DateTime, default=datetime.utcnow)
    feed_start_date = Column(String(8))
    feed_end_date = Column(String(8))
    is_merged = Column(Boolean, default=False)
    file_size = Column(Integer)


class Agency(Base):
    __tablename__ = "agency"

    id = Column(Integer, primary_key=True, index=True)
    agency_id = Column(String(50), index=True)
    agency_name = Column(String(255))
    agency_url = Column(Text)
    agency_timezone = Column(String(50))


class Stop(Base):
    __tablename__ = "stops"

    id = Column(Integer, primary_key=True, index=True)
    dataset_id = Column(Integer, ForeignKey("datasets.id", ondelete="CASCADE"), index=True)
    stop_id = Column(String(50), index=True)
    stop_code = Column(String(50))
    stop_name = Column(String(255), index=True)
    stop_lat = Column(Float)
    stop_lon = Column(Float)
    stop_url = Column(Text)
    city = Column(String(100), index=True)
    street = Column(String(255))

    dataset = relationship("Dataset", back_populates="stops")

    __table_args__ = (
        Index('idx_stop_name_lower', 'stop_name'),
        Index('idx_stop_city', 'city'),
        Index('idx_stop_dataset', 'dataset_id', 'stop_id'),
        UniqueConstraint('dataset_id', 'stop_id', name='uq_stop_dataset'),
    )


class Route(Base):
    __tablename__ = "routes"

    id = Column(Integer, primary_key=True, index=True)
    dataset_id = Column(Integer, ForeignKey("datasets.id", ondelete="CASCADE"), index=True)
    route_id = Column(String(50), index=True)
    agency_id = Column(String(50))
    route_short_name = Column(String(50), index=True)
    route_long_name = Column(String(255))
    route_desc = Column(Text)
    route_type = Column(Integer)
    route_url = Column(Text)
    route_color = Column(String(6))
    route_text_color = Column(String(6))

    dataset = relationship("Dataset", back_populates="routes")
    # Relacja z Trip usunięta - używamy joinów w zapytaniach

    __table_args__ = (
        Index('idx_route_dataset', 'dataset_id', 'route_id'),
        UniqueConstraint('dataset_id', 'route_id', name='uq_route_dataset'),
    )


class Calendar(Base):
    __tablename__ = "calendar"

    id = Column(Integer, primary_key=True, index=True)
    dataset_id = Column(Integer, ForeignKey("datasets.id", ondelete="CASCADE"), index=True)
    service_id = Column(String(50), index=True)
    monday = Column(Integer)
    tuesday = Column(Integer)
    wednesday = Column(Integer)
    thursday = Column(Integer)
    friday = Column(Integer)
    saturday = Column(Integer)
    sunday = Column(Integer)
    start_date = Column(String(8))
    end_date = Column(String(8))

    dataset = relationship("Dataset", back_populates="calendar")

    __table_args__ = (
        Index('idx_calendar_dataset', 'dataset_id', 'service_id'),
        UniqueConstraint('dataset_id', 'service_id', name='uq_calendar_dataset'),
    )


class Trip(Base):
    __tablename__ = "trips"

    id = Column(Integer, primary_key=True, index=True)
    dataset_id = Column(Integer, ForeignKey("datasets.id", ondelete="CASCADE"), index=True)
    route_id = Column(String(50), index=True)
    service_id = Column(String(50), index=True)
    trip_id = Column(String(100), index=True)
    trip_headsign = Column(String(255))
    trip_short_name = Column(String(50))
    direction_id = Column(Integer)
    shape_id = Column(String(50))

    dataset = relationship("Dataset", back_populates="trips")
    # Relacje z Route i StopTime usunięte - używamy joinów w zapytaniach

    __table_args__ = (
        Index('idx_trip_dataset', 'dataset_id', 'trip_id'),
        Index('idx_trip_route', 'dataset_id', 'route_id'),
        UniqueConstraint('dataset_id', 'trip_id', name='uq_trip_dataset'),
    )


class StopTime(Base):
    __tablename__ = "stop_times"

    id = Column(Integer, primary_key=True, index=True)
    dataset_id = Column(Integer, ForeignKey("datasets.id", ondelete="CASCADE"), index=True)
    trip_id = Column(String(100), index=True)
    arrival_time = Column(String(10))  # GTFS allows times > 24:00 (e.g., 25:30:00 for night trips)
    departure_time = Column(String(10))
    stop_id = Column(String(50), index=True)
    stop_sequence = Column(Integer)
    pickup_type = Column(Integer)
    drop_off_type = Column(Integer)

    dataset = relationship("Dataset", back_populates="stop_times")
    # Relacja z Trip usunięta - używamy joinów w zapytaniach

    __table_args__ = (
        Index('idx_stop_times_trip_seq', 'dataset_id', 'trip_id', 'stop_sequence'),
        Index('idx_stop_times_stop', 'dataset_id', 'stop_id'),
    )


class FeedInfo(Base):
    __tablename__ = "feed_info"

    id = Column(Integer, primary_key=True, index=True)
    feed_publisher_name = Column(String(255))
    feed_start_date = Column(String(8))
    feed_end_date = Column(String(8))
    feed_version = Column(String(255))
    loaded_at = Column(DateTime, default=datetime.utcnow)


class Shape(Base):
    __tablename__ = "shapes"

    id = Column(Integer, primary_key=True, index=True)
    dataset_id = Column(Integer, ForeignKey("datasets.id", ondelete="CASCADE"), index=True)
    shape_id = Column(String(100), index=True)
    shape_pt_lat = Column(Float)
    shape_pt_lon = Column(Float)
    shape_pt_sequence = Column(Integer)

    dataset = relationship("Dataset", back_populates="shapes")

    __table_args__ = (
        Index('idx_shape_id_seq', 'dataset_id', 'shape_id', 'shape_pt_sequence'),
    )


class OperationLog(Base):
    """Logi operacji scalania i ładowania danych"""
    __tablename__ = "operation_logs"

    id = Column(Integer, primary_key=True, index=True)
    operation_type = Column(String(50), index=True)  # 'merge', 'load', 'download'
    status = Column(String(20))  # 'success', 'error', 'running'
    started_at = Column(DateTime, default=datetime.utcnow)
    finished_at = Column(DateTime, nullable=True)

    # Szczegóły operacji
    source_files = Column(Text)  # JSON lista plików źródłowych
    result_file = Column(String(255), nullable=True)

    # Statystyki
    routes_count = Column(Integer, nullable=True)
    stops_count = Column(Integer, nullable=True)
    trips_count = Column(Integer, nullable=True)
    stop_times_count = Column(Integer, nullable=True)
    calendar_count = Column(Integer, nullable=True)

    # Daty z danych GTFS
    feed_start_date = Column(String(8), nullable=True)
    feed_end_date = Column(String(8), nullable=True)
    feed_version = Column(String(255), nullable=True)

    # Błąd jeśli wystąpił
    error_message = Column(Text, nullable=True)

    # Dodatkowe informacje
    details = Column(Text, nullable=True)  # JSON z dodatkowymi danymi


class AgcTask(Base):
    """Zadania konwersji AGC - persystentny status"""
    __tablename__ = "agc_tasks"

    id = Column(Integer, primary_key=True, index=True)
    task_id = Column(String(50), unique=True, index=True)
    status = Column(String(20))  # 'pending', 'running', 'completed', 'error', 'cancelled'
    created_at = Column(DateTime, default=datetime.utcnow)
    started_at = Column(DateTime, nullable=True)
    finished_at = Column(DateTime, nullable=True)
    cancelled = Column(Boolean, default=False)  # Flaga anulowania

    # Parametry zadania
    backup_filename = Column(String(255))
    days_ahead = Column(Integer, default=14)

    # Postęp
    progress = Column(Integer, default=0)
    progress_message = Column(String(255), nullable=True)
    current_step = Column(String(100), nullable=True)

    # Wyniki
    result_file = Column(String(255), nullable=True)
    routes_count = Column(Integer, nullable=True)
    stops_count = Column(Integer, nullable=True)
    trips_count = Column(Integer, nullable=True)
    stop_times_count = Column(Integer, nullable=True)
    calendar_count = Column(Integer, nullable=True)
    feed_start_date = Column(String(8), nullable=True)
    feed_end_date = Column(String(8), nullable=True)

    # Błąd
    error_message = Column(Text, nullable=True)

    # Szczegółowe logi
    logs = Column(Text, nullable=True)  # JSON array z krokami
