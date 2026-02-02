#!/bin/bash
# ==============================================
# GTFS Manager - Skrypt wdrożeniowy
# ==============================================

set -e

# Kolory
RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
NC='\033[0m' # No Color

echo -e "${GREEN}========================================${NC}"
echo -e "${GREEN}  GTFS Manager - Wdrożenie produkcyjne${NC}"
echo -e "${GREEN}========================================${NC}"

# Sprawdź czy Docker jest zainstalowany
if ! command -v docker &> /dev/null; then
    echo -e "${RED}Docker nie jest zainstalowany!${NC}"
    exit 1
fi

if ! command -v docker compose &> /dev/null; then
    echo -e "${RED}Docker Compose nie jest zainstalowany!${NC}"
    exit 1
fi

# Przejdź do katalogu projektu
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_DIR="$(dirname "$SCRIPT_DIR")"
cd "$PROJECT_DIR"

echo -e "${YELLOW}Katalog projektu: $PROJECT_DIR${NC}"

# Sprawdź czy istnieje plik .env
if [ ! -f ".env" ]; then
    if [ -f ".env.production" ]; then
        echo -e "${YELLOW}Kopiuję .env.production do .env${NC}"
        cp .env.production .env
        echo -e "${RED}UWAGA: Edytuj plik .env i zmień hasła przed uruchomieniem!${NC}"
        exit 1
    else
        echo -e "${RED}Brak pliku .env - utwórz go na podstawie .env.production${NC}"
        exit 1
    fi
fi

# Utwórz katalog config jeśli nie istnieje
mkdir -p config

# Zatrzymaj istniejące kontenery
echo -e "${YELLOW}Zatrzymuję istniejące kontenery...${NC}"
docker compose -f docker-compose.prod.yml down || true

# Zbuduj obrazy
echo -e "${YELLOW}Buduję obrazy Docker...${NC}"
docker compose -f docker-compose.prod.yml build

# Uruchom kontenery
echo -e "${YELLOW}Uruchamiam kontenery...${NC}"
docker compose -f docker-compose.prod.yml up -d

# Poczekaj na uruchomienie
echo -e "${YELLOW}Czekam na uruchomienie usług...${NC}"
sleep 10

# Sprawdź status
echo -e "${GREEN}Status kontenerów:${NC}"
docker compose -f docker-compose.prod.yml ps

# Pokaż logi (ostatnie 20 linii)
echo -e "${GREEN}Ostatnie logi:${NC}"
docker compose -f docker-compose.prod.yml logs --tail=20

echo ""
echo -e "${GREEN}========================================${NC}"
echo -e "${GREEN}  Wdrożenie zakończone!${NC}"
echo -e "${GREEN}========================================${NC}"
echo ""
echo -e "Aplikacja dostępna pod adresem: ${YELLOW}http://localhost:$(grep APP_PORT .env | cut -d'=' -f2 || echo '3000')${NC}"
echo ""
