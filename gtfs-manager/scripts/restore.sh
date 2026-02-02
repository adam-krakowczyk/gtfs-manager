#!/bin/bash
# ==============================================
# GTFS Manager - Skrypt przywracania backupu
# ==============================================

set -e

if [ -z "$1" ]; then
    echo "Użycie: $0 <ścieżka_do_backupu.tar.gz>"
    exit 1
fi

BACKUP_FILE="$1"

if [ ! -f "$BACKUP_FILE" ]; then
    echo "Plik backupu nie istnieje: $BACKUP_FILE"
    exit 1
fi

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_DIR="$(dirname "$SCRIPT_DIR")"
cd "$PROJECT_DIR"

TEMP_DIR=$(mktemp -d)

echo "Rozpakowuję backup..."
tar -xzf "$BACKUP_FILE" -C "$TEMP_DIR"

# Znajdź pliki
DB_BACKUP=$(find "$TEMP_DIR" -name "db_backup_*.sql" | head -1)
DATA_BACKUP=$(find "$TEMP_DIR" -name "data_backup_*" -type d | head -1)

if [ -n "$DB_BACKUP" ]; then
    echo "Przywracam bazę danych..."
    docker exec -i gtfs-db psql -U gtfs -d gtfs < "$DB_BACKUP"
    echo "Baza danych przywrócona."
fi

if [ -n "$DATA_BACKUP" ]; then
    echo "Przywracam dane aplikacji..."
    docker cp "${DATA_BACKUP}/." gtfs-backend:/app/data/
    echo "Dane aplikacji przywrócone."
fi

# Cleanup
rm -rf "$TEMP_DIR"

echo "Przywracanie zakończone!"
echo "Zrestartuj kontenery: docker compose -f docker-compose.prod.yml restart"
