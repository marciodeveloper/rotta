ALTER TABLE idempotency_keys ADD COLUMN payload_hash TEXT CHECK (payload_hash IS NULL OR length(payload_hash) = 64);
