#!/bin/bash
# ==============================================
# GTFS Manager - Skrypt backupu
# ==============================================

set -e

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_DIR="$(dirname "$SCRIPT_DIR")"
cd "$PROJECT_DIR"

BACKUP_DIR="${PROJECT_DIR}/backups"
DATE=$(date +%Y%m%d_%H%M%S)

mkdir -p "$BACKUP_DIR"

echo "Tworzę backup bazy danych..."

# Backup bazy PostgreSQL
docker exec gtfs-db pg_dump -U gtfs -d gtfs > "${BACKUP_DIR}/db_backup_${DATE}.sql"

# Backup danych aplikacji (settings, pliki)
docker cp gtfs-backend:/app/data "${BACKUP_DIR}/data_backup_${DATE}"

# Kompresja
cd "$BACKUP_DIR"
tar -czf "gtfs_backup_${DATE}.tar.gz" "db_backup_${DATE}.sql" "data_backup_${DATE}"
rm -rf "db_backup_${DATE}.sql" "data_backup_${DATE}"

echo "Backup zapisany: ${BACKUP_DIR}/gtfs_backup_${DATE}.tar.gz"

# Usuń stare backupy (starsze niż 30 dni)
find "$BACKUP_DIR" -name "gtfs_backup_*.tar.gz" -mtime +30 -delete

echo "Gotowe!"
