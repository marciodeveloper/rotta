CREATE TABLE pre_registration_retention_holds (
  pre_registration_id TEXT PRIMARY KEY REFERENCES pre_registrations(id) ON DELETE CASCADE,
  reason_code TEXT NOT NULL CHECK (length(reason_code) BETWEEN 2 AND 50),
  expires_at TEXT,
  released_at TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CHECK (released_at IS NULL OR released_at >= created_at)
);

CREATE INDEX retention_holds_active_expiry
ON pre_registration_retention_holds(released_at, expires_at);

CREATE TABLE pre_registration_retention_runs (
  run_day TEXT PRIMARY KEY CHECK (run_day GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
  status TEXT NOT NULL CHECK (status IN ('processing', 'completed', 'skipped', 'failed')),
  retention_days INTEGER NOT NULL,
  cutoff_at TEXT,
  deleted_count INTEGER NOT NULL DEFAULT 0 CHECK (deleted_count >= 0),
  error_code TEXT,
  started_at TEXT NOT NULL,
  completed_at TEXT,
  CHECK (status = 'processing' OR completed_at IS NOT NULL)
);

CREATE INDEX pre_registrations_retention_created
ON pre_registrations(created_at);
