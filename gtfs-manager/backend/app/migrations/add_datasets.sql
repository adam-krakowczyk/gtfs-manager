-- Migracja: Dodanie obsługi wielu datasetów GTFS
-- Data: 2026-01-27

-- 1. Utwórz tabelę datasets
CREATE TABLE IF NOT EXISTS datasets (
    id SERIAL PRIMARY KEY,
    name VARCHAR(255) NOT NULL,
    source_file VARCHAR(255),
    source_type VARCHAR(50),
    loaded_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    feed_start_date VARCHAR(8),
    feed_end_date VARCHAR(8),
    feed_version VARCHAR(255),
    is_primary BOOLEAN DEFAULT FALSE,
    routes_count INTEGER DEFAULT 0,
    stops_count INTEGER DEFAULT 0,
    trips_count INTEGER DEFAULT 0,
    stop_times_count INTEGER DEFAULT 0
);

CREATE INDEX IF NOT EXISTS idx_datasets_primary ON datasets(is_primary);
CREATE INDEX IF NOT EXISTS idx_datasets_loaded ON datasets(loaded_at);

-- 2. Dodaj kolumnę dataset_id do tabel GTFS (jeśli nie istnieje)

-- Funkcja pomocnicza do bezpiecznego dodawania kolumny
DO $$
BEGIN
    -- stops
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='stops' AND column_name='dataset_id') THEN
        ALTER TABLE stops ADD COLUMN dataset_id INTEGER;
    END IF;

    -- routes
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='routes' AND column_name='dataset_id') THEN
        ALTER TABLE routes ADD COLUMN dataset_id INTEGER;
    END IF;

    -- trips
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='trips' AND column_name='dataset_id') THEN
        ALTER TABLE trips ADD COLUMN dataset_id INTEGER;
    END IF;

    -- stop_times
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='stop_times' AND column_name='dataset_id') THEN
        ALTER TABLE stop_times ADD COLUMN dataset_id INTEGER;
    END IF;

    -- calendar
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='calendar' AND column_name='dataset_id') THEN
        ALTER TABLE calendar ADD COLUMN dataset_id INTEGER;
    END IF;

    -- shapes
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='shapes' AND column_name='dataset_id') THEN
        ALTER TABLE shapes ADD COLUMN dataset_id INTEGER;
    END IF;
END $$;

-- 3. Migracja istniejących danych - utwórz domyślny dataset
DO $$
DECLARE
    default_dataset_id INTEGER;
BEGIN
    -- Sprawdź czy są dane w tabelach GTFS
    IF EXISTS (SELECT 1 FROM routes LIMIT 1) OR EXISTS (SELECT 1 FROM stops LIMIT 1) THEN
        -- Utwórz domyślny dataset dla istniejących danych
        INSERT INTO datasets (name, source_type, is_primary, loaded_at)
        VALUES ('Dane domyślne', 'migrated', TRUE, CURRENT_TIMESTAMP)
        ON CONFLICT DO NOTHING
        RETURNING id INTO default_dataset_id;

        -- Jeśli dataset już istnieje, pobierz jego ID
        IF default_dataset_id IS NULL THEN
            SELECT id INTO default_dataset_id FROM datasets WHERE source_type = 'migrated' LIMIT 1;
        END IF;

        -- Zaktualizuj istniejące rekordy
        IF default_dataset_id IS NOT NULL THEN
            UPDATE stops SET dataset_id = default_dataset_id WHERE dataset_id IS NULL;
            UPDATE routes SET dataset_id = default_dataset_id WHERE dataset_id IS NULL;
            UPDATE trips SET dataset_id = default_dataset_id WHERE dataset_id IS NULL;
            UPDATE stop_times SET dataset_id = default_dataset_id WHERE dataset_id IS NULL;
            UPDATE calendar SET dataset_id = default_dataset_id WHERE dataset_id IS NULL;
            UPDATE shapes SET dataset_id = default_dataset_id WHERE dataset_id IS NULL;

            -- Zaktualizuj statystyki
            UPDATE datasets SET
                routes_count = (SELECT COUNT(*) FROM routes WHERE dataset_id = default_dataset_id),
                stops_count = (SELECT COUNT(*) FROM stops WHERE dataset_id = default_dataset_id),
                trips_count = (SELECT COUNT(*) FROM trips WHERE dataset_id = default_dataset_id),
                stop_times_count = (SELECT COUNT(*) FROM stop_times WHERE dataset_id = default_dataset_id)
            WHERE id = default_dataset_id;
        END IF;
    END IF;
END $$;

-- 4. Dodaj indeksy
CREATE INDEX IF NOT EXISTS idx_stops_dataset ON stops(dataset_id);
CREATE INDEX IF NOT EXISTS idx_stops_dataset_stop ON stops(dataset_id, stop_id);
CREATE INDEX IF NOT EXISTS idx_routes_dataset ON routes(dataset_id);
CREATE INDEX IF NOT EXISTS idx_routes_dataset_route ON routes(dataset_id, route_id);
CREATE INDEX IF NOT EXISTS idx_trips_dataset ON trips(dataset_id);
CREATE INDEX IF NOT EXISTS idx_trips_dataset_trip ON trips(dataset_id, trip_id);
CREATE INDEX IF NOT EXISTS idx_trips_dataset_route ON trips(dataset_id, route_id);
CREATE INDEX IF NOT EXISTS idx_stop_times_dataset ON stop_times(dataset_id);
CREATE INDEX IF NOT EXISTS idx_stop_times_dataset_trip ON stop_times(dataset_id, trip_id);
CREATE INDEX IF NOT EXISTS idx_stop_times_dataset_stop ON stop_times(dataset_id, stop_id);
CREATE INDEX IF NOT EXISTS idx_calendar_dataset ON calendar(dataset_id);
CREATE INDEX IF NOT EXISTS idx_shapes_dataset ON shapes(dataset_id);

-- 5. Dodaj foreign key constraints (opcjonalnie)
DO $$
BEGIN
    -- stops
    IF NOT EXISTS (SELECT 1 FROM information_schema.table_constraints WHERE constraint_name = 'fk_stops_dataset') THEN
        ALTER TABLE stops ADD CONSTRAINT fk_stops_dataset FOREIGN KEY (dataset_id) REFERENCES datasets(id) ON DELETE CASCADE;
    END IF;

    -- routes
    IF NOT EXISTS (SELECT 1 FROM information_schema.table_constraints WHERE constraint_name = 'fk_routes_dataset') THEN
        ALTER TABLE routes ADD CONSTRAINT fk_routes_dataset FOREIGN KEY (dataset_id) REFERENCES datasets(id) ON DELETE CASCADE;
    END IF;

    -- trips
    IF NOT EXISTS (SELECT 1 FROM information_schema.table_constraints WHERE constraint_name = 'fk_trips_dataset') THEN
        ALTER TABLE trips ADD CONSTRAINT fk_trips_dataset FOREIGN KEY (dataset_id) REFERENCES datasets(id) ON DELETE CASCADE;
    END IF;

    -- stop_times
    IF NOT EXISTS (SELECT 1 FROM information_schema.table_constraints WHERE constraint_name = 'fk_stop_times_dataset') THEN
        ALTER TABLE stop_times ADD CONSTRAINT fk_stop_times_dataset FOREIGN KEY (dataset_id) REFERENCES datasets(id) ON DELETE CASCADE;
    END IF;

    -- calendar
    IF NOT EXISTS (SELECT 1 FROM information_schema.table_constraints WHERE constraint_name = 'fk_calendar_dataset') THEN
        ALTER TABLE calendar ADD CONSTRAINT fk_calendar_dataset FOREIGN KEY (dataset_id) REFERENCES datasets(id) ON DELETE CASCADE;
    END IF;

    -- shapes
    IF NOT EXISTS (SELECT 1 FROM information_schema.table_constraints WHERE constraint_name = 'fk_shapes_dataset') THEN
        ALTER TABLE shapes ADD CONSTRAINT fk_shapes_dataset FOREIGN KEY (dataset_id) REFERENCES datasets(id) ON DELETE CASCADE;
    END IF;
END $$;

-- 6. Usuń stare unique constraints i dodaj nowe (dataset_id + original_id)
-- Najpierw usuń stare constraints
DO $$
BEGIN
    -- stops - usuń stary unique na stop_id
    IF EXISTS (SELECT 1 FROM information_schema.table_constraints WHERE table_name = 'stops' AND constraint_name = 'stops_stop_id_key') THEN
        ALTER TABLE stops DROP CONSTRAINT stops_stop_id_key;
    END IF;

    -- routes - usuń stary unique na route_id
    IF EXISTS (SELECT 1 FROM information_schema.table_constraints WHERE table_name = 'routes' AND constraint_name = 'routes_route_id_key') THEN
        ALTER TABLE routes DROP CONSTRAINT routes_route_id_key;
    END IF;

    -- trips - usuń stary unique na trip_id
    IF EXISTS (SELECT 1 FROM information_schema.table_constraints WHERE table_name = 'trips' AND constraint_name = 'trips_trip_id_key') THEN
        ALTER TABLE trips DROP CONSTRAINT trips_trip_id_key;
    END IF;

    -- calendar - usuń stary unique na service_id
    IF EXISTS (SELECT 1 FROM information_schema.table_constraints WHERE table_name = 'calendar' AND constraint_name = 'calendar_service_id_key') THEN
        ALTER TABLE calendar DROP CONSTRAINT calendar_service_id_key;
    END IF;
END $$;

-- Dodaj nowe composite unique constraints
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM information_schema.table_constraints WHERE constraint_name = 'uq_stop_dataset') THEN
        ALTER TABLE stops ADD CONSTRAINT uq_stop_dataset UNIQUE (dataset_id, stop_id);
    END IF;

    IF NOT EXISTS (SELECT 1 FROM information_schema.table_constraints WHERE constraint_name = 'uq_route_dataset') THEN
        ALTER TABLE routes ADD CONSTRAINT uq_route_dataset UNIQUE (dataset_id, route_id);
    END IF;

    IF NOT EXISTS (SELECT 1 FROM information_schema.table_constraints WHERE constraint_name = 'uq_trip_dataset') THEN
        ALTER TABLE trips ADD CONSTRAINT uq_trip_dataset UNIQUE (dataset_id, trip_id);
    END IF;

    IF NOT EXISTS (SELECT 1 FROM information_schema.table_constraints WHERE constraint_name = 'uq_calendar_dataset') THEN
        ALTER TABLE calendar ADD CONSTRAINT uq_calendar_dataset UNIQUE (dataset_id, service_id);
    END IF;
END $$;

-- Gotowe!
SELECT 'Migracja zakończona pomyślnie' as status;
