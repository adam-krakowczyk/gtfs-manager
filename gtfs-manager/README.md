# GTFS Manager - ZTM Metropolia GZM

Narzędzie do zarządzania danymi GTFS (General Transit Feed Specification) dla ZTM Metropolii GZM.

## Funkcjonalności

- Automatyczne pobieranie plików GTFS ze strony otwartedane.metropoliagzm.pl
- Obsługa serwera FTP (opcjonalnie)
- Łączenie wielu paczek GTFS w jedną spójną paczkę
- Przeglądanie rozkładów jazdy:
  - Lista linii z wyszukiwaniem
  - Lista przystanków z odjazdami w czasie rzeczywistym
  - Klasyczny widok rozkładu jazdy (godzina/minuty)

## Wymagania

- Docker
- Docker Compose

## Uruchomienie

1. Sklonuj repozytorium lub skopiuj pliki

2. (Opcjonalnie) Skonfiguruj FTP:
   ```bash
   cp .env.example .env
   # Edytuj .env i uzupełnij dane FTP
   ```

3. Uruchom aplikację:
   ```bash
   docker-compose up -d --build
   ```

4. Otwórz przeglądarkę:
   - Frontend: http://localhost:3000
   - API: http://localhost:8000/docs

## Użycie

### 1. Pobieranie plików GTFS

1. Przejdź do zakładki "Pliki GTFS"
2. Kliknij "Pobierz" przy plikach, które chcesz pobrać
3. Poczekaj na zakończenie pobierania

### 2. Łączenie paczek GTFS

1. Zaznacz pliki, które chcesz połączyć (checkboxy)
2. Kliknij "Połącz wybrane"
3. Poczekaj na zakończenie łączenia

### 3. Ładowanie danych do bazy

1. Przy połączonym pliku kliknij "Załaduj do bazy"
2. Poczekaj na zakończenie ładowania

### 4. Przeglądanie rozkładów

- **Linie**: Lista wszystkich linii z możliwością wyszukiwania i podglądem przystanków
- **Przystanki**: Lista przystanków z odjazdami w czasie rzeczywistym
- **Rozkład jazdy**: Klasyczny widok rozkładu (wybierz linię, kierunek, przystanek i datę)

## API

Dokumentacja API dostępna pod adresem: http://localhost:8000/docs

### Główne endpointy:

- `GET /api/files/available` - Lista dostępnych plików online
- `GET /api/files/local` - Lista pobranych plików
- `POST /api/files/download` - Pobierz pliki
- `POST /api/files/merge` - Połącz pliki
- `POST /api/files/load` - Załaduj do bazy
- `GET /api/routes` - Lista linii
- `GET /api/stops` - Lista przystanków
- `GET /api/stops/{stop_id}/departures` - Odjazdy z przystanku
- `GET /api/routes/{route_id}/timetable` - Rozkład jazdy linii

## Struktura projektu

```
gtfs-manager/
├── backend/
│   ├── app/
│   │   ├── main.py          # Główna aplikacja FastAPI
│   │   ├── config.py        # Konfiguracja
│   │   ├── database.py      # Połączenie z bazą
│   │   ├── models.py        # Modele SQLAlchemy
│   │   └── services/
│   │       ├── downloader.py # Pobieranie plików
│   │       ├── merger.py     # Łączenie paczek GTFS
│   │       └── loader.py     # Ładowanie do bazy
│   ├── Dockerfile
│   └── requirements.txt
├── frontend/
│   ├── src/
│   │   ├── App.tsx
│   │   ├── pages/
│   │   │   ├── FilesPage.tsx
│   │   │   ├── RoutesPage.tsx
│   │   │   ├── StopsPage.tsx
│   │   │   └── TimetablePage.tsx
│   │   └── services/
│   │       └── api.ts
│   ├── Dockerfile
│   └── nginx.conf
├── docker-compose.yml
└── README.md
```

## Licencja

MIT
