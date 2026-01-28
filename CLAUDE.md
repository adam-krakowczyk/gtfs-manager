# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project Overview

GTFS Manager - aplikacja full-stack do zarządzania danymi GTFS (General Transit Feed Specification) dla ZTM Metropolii GZM. Umożliwia pobieranie, łączenie wielu paczek GTFS oraz przeglądanie rozkładów jazdy.

## Commands

### Docker (produkcja)
```bash
docker-compose up -d --build          # Uruchomienie całej aplikacji
docker-compose down                   # Zatrzymanie
docker-compose logs -f backend        # Logi backendu
```

### Backend (development)
```bash
cd gtfs-manager/backend
pip install -r requirements.txt
uvicorn app.main:app --reload --host 0.0.0.0 --port 8000
```

### Frontend (development)
```bash
cd gtfs-manager/frontend
npm install
npm run dev      # Development server (Vite)
npm run build    # Production build
```

### Standalone merger
```bash
python merge_gtfs.py  # Samodzielny skrypt do łączenia GTFS (bez aplikacji web)
```

## Architecture

### Struktura serwisów (Docker Compose)
- **db**: PostgreSQL 16 (port 5432)
- **backend**: FastAPI na Python 3.11 (port 8000)
- **frontend**: React + Nginx (port 3000 → 80)

### Backend (`gtfs-manager/backend/app/`)
```
main.py         # Wszystkie endpointy FastAPI (~1100 linii)
models.py       # Modele SQLAlchemy (9 tabel: gtfs_packages, agency, stops, routes, calendar, trips, stop_times, shapes, feed_info, operation_logs)
database.py     # Połączenie z PostgreSQL
config.py       # Zmienne środowiskowe
services/
  downloader.py # Pobieranie przez HTTP/SFTP (BeautifulSoup, httpx, Paramiko)
  merger.py     # Łączenie paczek GTFS z remapowaniem ID
  loader.py     # Ładowanie danych do bazy
```

### Frontend (`gtfs-manager/frontend/src/`)
```
App.tsx         # Router (React Router v6)
pages/
  FilesPage.tsx      # Zarządzanie plikami (pobieranie/merge/load)
  RoutesPage.tsx     # Lista linii
  StopsPage.tsx      # Mapa przystanków (Leaflet)
  TimetablePage.tsx  # Rozkład jazdy
  SettingsPage.tsx   # Konfiguracja SFTP
  LogsPage.tsx       # Logi operacji
services/
  api.ts        # Klient Axios
```

### Kluczowe wzorce

**Background Tasks**: Długie operacje (download/merge/load) używają FastAPI BackgroundTasks. Frontend odpytuje `/api/tasks/{task_id}` co 1s.

**ID Remapping**: Przy łączeniu paczek GTFS, `service_id` i `trip_id` otrzymują prefiksy pakietów aby uniknąć kolizji.

**Deduplikacja**: Przystanki, trasy i kształty są deduplikowane podczas merge'a na podstawie identycznych danych.

## API Endpoints

Dokumentacja Swagger: http://localhost:8000/docs

Główne grupy:
- `/api/files/*` - zarządzanie plikami GTFS
- `/api/routes/*` - linie i rozkłady
- `/api/stops/*` - przystanki i odjazdy
- `/api/settings/*` - konfiguracja SFTP
- `/api/tasks/{task_id}` - polling statusu zadań
- `/api/logs` - logi operacji

## Environment Variables

```
DATABASE_URL=postgresql://gtfs:gtfs@db:5432/gtfs
DATA_DIR=/app/data
FTP_HOST, FTP_USER, FTP_PASSWORD, FTP_PATH  # Opcjonalne - SFTP
CHECK_INTERVAL_MINUTES=60
```

## Data Flow

1. Użytkownik pobiera pliki GTFS z otwartedane.metropoliagzm.pl lub SFTP
2. Pliki są zapisywane w `DATA_DIR/raw/`
3. Merge tworzy połączony ZIP w `DATA_DIR/merged/`
4. Load parsuje CSV i wstawia do PostgreSQL
5. Frontend wyświetla dane przez REST API
