FROM python:3.11-slim

WORKDIR /app

# Instalacja zależności systemowych
RUN apt-get update && apt-get install -y \
    gcc \
    libpq-dev \
    freetds-dev \
    && rm -rf /var/lib/apt/lists/*

# Kopiowanie requirements i instalacja zależności
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

# Kopiowanie kodu aplikacji
COPY app/ ./app/

# Tworzenie katalogów na dane
RUN mkdir -p /app/data/raw /app/data/merged

# Uruchomienie
CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000"]
