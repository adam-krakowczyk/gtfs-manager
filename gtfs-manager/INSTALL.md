# GTFS Manager - Instrukcja instalacji

## Wymagania systemowe

- **System operacyjny**: Linux (Ubuntu 20.04+ / Debian 11+ / CentOS 8+)
- **Docker**: 20.10+
- **Docker Compose**: 2.0+
- **RAM**: minimum 4 GB (zalecane 8 GB) - MSSQL wymaga min. 2 GB
- **Dysk**: minimum 20 GB wolnego miejsca
- **Porty**: 3000 (lub inny skonfigurowany w .env)

## Szybka instalacja

### 1. Zainstaluj Docker (jeśli nie masz)

```bash
# Ubuntu/Debian
curl -fsSL https://get.docker.com -o get-docker.sh
sudo sh get-docker.sh
sudo usermod -aG docker $USER

# Wyloguj się i zaloguj ponownie, aby zmiany zadziałały
```

### 2. Skopiuj pliki na serwer

```bash
# Utwórz katalog aplikacji
mkdir -p /opt/gtfs-manager
cd /opt/gtfs-manager

# Skopiuj pliki (przez SCP, rsync lub git)
# Przykład z SCP:
scp -r user@source:/path/to/gtfs-manager/* .
```

### 3. Skonfiguruj aplikację

```bash
# Skopiuj plik konfiguracyjny
cp .env.production .env

# Edytuj konfigurację
nano .env
```

**Ważne**: Zmień hasło bazy danych `DB_PASSWORD` na silne hasło!

### 4. Uruchom aplikację

```bash
# Nadaj uprawnienia skryptom
chmod +x scripts/*.sh

# Uruchom wdrożenie
./scripts/deploy.sh
```

### 5. Sprawdź czy działa

```bash
# Sprawdź status kontenerów
docker compose -f docker-compose.prod.yml ps

# Sprawdź logi
docker compose -f docker-compose.prod.yml logs -f
```

Aplikacja będzie dostępna pod adresem: `http://ADRES_SERWERA:3000`

---

## Konfiguracja

### Plik .env

| Zmienna | Opis | Domyślna wartość |
|---------|------|------------------|
| `APP_PORT` | Port aplikacji | `3000` |
| `DB_USER` | Użytkownik bazy danych | `gtfs` |
| `DB_PASSWORD` | Hasło bazy danych | **ZMIEŃ!** |
| `DB_NAME` | Nazwa bazy danych | `gtfs` |
| `AGC_DB_SERVER` | Serwer bazy AGC (MSSQL) | `mssql` (kontener) |
| `AGC_DB_NAME` | Nazwa bazy AGC | `AGC` |
| `AGC_DB_USER` | Użytkownik bazy AGC | `sa` |
| `AGC_DB_PASSWORD` | Hasło bazy AGC | **ZMIEŃ!** |

### Baza danych MSSQL (AGC)

Aplikacja zawiera kontener MSSQL Server 2022 Express do obsługi bazy AGC. Kontener uruchamia się automatycznie.

**Ważne**: Zmień hasło `AGC_DB_PASSWORD` w pliku `.env` na silne hasło (min. 8 znaków, duża litera, cyfra, znak specjalny).

Aby zaimportować bazę AGC z pliku BAK:
```bash
# Skopiuj plik BAK do kontenera
docker cp /ścieżka/do/AGC.bak gtfs-mssql:/var/opt/mssql/backup/

# Przywróć bazę
docker exec -it gtfs-mssql /opt/mssql-tools18/bin/sqlcmd -S localhost -U sa -P 'TwojeHaslo' -C -Q "
RESTORE DATABASE AGC FROM DISK='/var/opt/mssql/backup/AGC.bak'
WITH MOVE 'AGC' TO '/var/opt/mssql/data/AGC.mdf',
MOVE 'AGC_log' TO '/var/opt/mssql/data/AGC_log.ldf'"
```

### Pliki konfiguracyjne AGC (opcjonalne)

Jeśli używasz konwersji AGC → GTFS, skopiuj pliki konfiguracyjne:

```bash
mkdir -p config
cp /ścieżka/do/gtfs.ini config/
cp /ścieżka/do/gtfs_config.xml config/
```

---

## Zarządzanie

### Uruchamianie / Zatrzymywanie

```bash
# Uruchom
docker compose -f docker-compose.prod.yml up -d

# Zatrzymaj
docker compose -f docker-compose.prod.yml down

# Restart
docker compose -f docker-compose.prod.yml restart
```

### Logi

```bash
# Wszystkie logi
docker compose -f docker-compose.prod.yml logs -f

# Logi konkretnego serwisu
docker compose -f docker-compose.prod.yml logs -f backend
docker compose -f docker-compose.prod.yml logs -f frontend
docker compose -f docker-compose.prod.yml logs -f db
```

### Backup

```bash
# Utwórz backup
./scripts/backup.sh

# Backupy są zapisywane w katalogu: backups/
```

### Przywracanie backupu

```bash
./scripts/restore.sh backups/gtfs_backup_YYYYMMDD_HHMMSS.tar.gz
docker compose -f docker-compose.prod.yml restart
```

### Aktualizacja

```bash
# Pobierz nową wersję kodu
git pull  # lub skopiuj nowe pliki

# Przebuduj i uruchom
docker compose -f docker-compose.prod.yml down
docker compose -f docker-compose.prod.yml build
docker compose -f docker-compose.prod.yml up -d
```

---

## Reverse Proxy (opcjonalne)

### Nginx

Jeśli chcesz uruchomić aplikację za reverse proxy z SSL:

```nginx
server {
    listen 80;
    server_name gtfs.example.com;
    return 301 https://$server_name$request_uri;
}

server {
    listen 443 ssl http2;
    server_name gtfs.example.com;

    ssl_certificate /etc/letsencrypt/live/gtfs.example.com/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/gtfs.example.com/privkey.pem;

    location / {
        proxy_pass http://127.0.0.1:3000;
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection 'upgrade';
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_cache_bypass $http_upgrade;

        # Timeout dla długich operacji (ładowanie dużych plików)
        proxy_read_timeout 300s;
        proxy_connect_timeout 75s;
    }

    # Większy limit dla uploadów
    client_max_body_size 500M;
}
```

---

## Rozwiązywanie problemów

### Kontener nie uruchamia się

```bash
# Sprawdź logi
docker compose -f docker-compose.prod.yml logs backend

# Sprawdź czy baza danych jest gotowa
docker exec gtfs-db pg_isready -U gtfs
```

### Brak połączenia z bazą danych

```bash
# Sprawdź czy kontener bazy działa
docker ps | grep gtfs-db

# Sprawdź połączenie
docker exec gtfs-backend python -c "from app.database import engine; engine.connect(); print('OK')"
```

### Problemy z uprawnieniami

```bash
# Napraw uprawnienia do wolumenów
sudo chown -R 1000:1000 /var/lib/docker/volumes/gtfs_*
```

### Reset do stanu początkowego

```bash
# UWAGA: To usuwa wszystkie dane!
docker compose -f docker-compose.prod.yml down -v
docker compose -f docker-compose.prod.yml up -d
```

---

## Kontakt

**Autor**: Adam Krakowczyk
**Wersja**: 1.0
