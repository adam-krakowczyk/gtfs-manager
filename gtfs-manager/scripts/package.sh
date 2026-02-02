#!/bin/bash
# ==============================================
# GTFS Manager - Pakowanie do wdrożenia
# ==============================================

set -e

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_DIR="$(dirname "$SCRIPT_DIR")"
cd "$PROJECT_DIR"

DATE=$(date +%Y%m%d)
PACKAGE_NAME="gtfs-manager-${DATE}"
OUTPUT_DIR="${PROJECT_DIR}/dist"

echo "Pakuję GTFS Manager do wdrożenia..."

# Utwórz katalog wyjściowy
rm -rf "$OUTPUT_DIR"
mkdir -p "$OUTPUT_DIR/$PACKAGE_NAME"

# Kopiuj pliki potrzebne do wdrożenia
cp -r backend "$OUTPUT_DIR/$PACKAGE_NAME/"
cp -r frontend "$OUTPUT_DIR/$PACKAGE_NAME/"
cp -r scripts "$OUTPUT_DIR/$PACKAGE_NAME/"
cp docker-compose.prod.yml "$OUTPUT_DIR/$PACKAGE_NAME/"
cp .env.production "$OUTPUT_DIR/$PACKAGE_NAME/"
cp INSTALL.md "$OUTPUT_DIR/$PACKAGE_NAME/"
cp README.md "$OUTPUT_DIR/$PACKAGE_NAME/" 2>/dev/null || true

# Utwórz pusty katalog config
mkdir -p "$OUTPUT_DIR/$PACKAGE_NAME/config"
echo "# Umieść tutaj pliki gtfs.ini i gtfs_config.xml" > "$OUTPUT_DIR/$PACKAGE_NAME/config/README.txt"

# Usuń niepotrzebne pliki
rm -rf "$OUTPUT_DIR/$PACKAGE_NAME/backend/__pycache__" 2>/dev/null || true
rm -rf "$OUTPUT_DIR/$PACKAGE_NAME/backend/app/__pycache__" 2>/dev/null || true
rm -rf "$OUTPUT_DIR/$PACKAGE_NAME/backend/app/services/__pycache__" 2>/dev/null || true
rm -rf "$OUTPUT_DIR/$PACKAGE_NAME/frontend/node_modules" 2>/dev/null || true
rm -rf "$OUTPUT_DIR/$PACKAGE_NAME/frontend/dist" 2>/dev/null || true

# Nadaj uprawnienia skryptom
chmod +x "$OUTPUT_DIR/$PACKAGE_NAME/scripts/"*.sh

# Utwórz archiwum
cd "$OUTPUT_DIR"
tar -czf "${PACKAGE_NAME}.tar.gz" "$PACKAGE_NAME"

# Cleanup
rm -rf "$PACKAGE_NAME"

echo ""
echo "=========================================="
echo "Pakiet gotowy: ${OUTPUT_DIR}/${PACKAGE_NAME}.tar.gz"
echo "=========================================="
echo ""
echo "Aby wdrożyć na serwerze:"
echo "1. Skopiuj plik na serwer:"
echo "   scp ${OUTPUT_DIR}/${PACKAGE_NAME}.tar.gz user@server:/opt/"
echo ""
echo "2. Na serwerze rozpakuj i uruchom:"
echo "   cd /opt"
echo "   tar -xzf ${PACKAGE_NAME}.tar.gz"
echo "   cd ${PACKAGE_NAME}"
echo "   cp .env.production .env"
echo "   nano .env  # Edytuj konfigurację"
echo "   ./scripts/deploy.sh"
echo ""
