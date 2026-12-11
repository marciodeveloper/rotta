CREATE TABLE media_upload_sessions (
  id TEXT PRIMARY KEY,
  token_hash TEXT NOT NULL UNIQUE CHECK (length(token_hash) = 64),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'attached', 'expired')),
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX media_upload_sessions_status_expiry ON media_upload_sessions(status, expires_at);

CREATE TABLE pre_registration_media (
  id TEXT PRIMARY KEY,
  upload_session_id TEXT NOT NULL REFERENCES media_upload_sessions(id) ON DELETE RESTRICT,
  pre_registration_id TEXT REFERENCES pre_registrations(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('logo', 'cover', 'gallery')),
  position INTEGER NOT NULL CHECK (position >= 0 AND position <= 5),
  object_key TEXT NOT NULL UNIQUE,
  content_type TEXT NOT NULL CHECK (content_type IN ('image/jpeg', 'image/png', 'image/webp')),
  byte_size INTEGER NOT NULL CHECK (byte_size > 0 AND byte_size <= 5242880),
  sha256 TEXT NOT NULL CHECK (length(sha256) = 64),
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'attached', 'deleted')),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE UNIQUE INDEX pre_registration_media_slot ON pre_registration_media(upload_session_id, kind, position) WHERE status != 'deleted';
CREATE INDEX pre_registration_media_registration ON pre_registration_media(pre_registration_id, status, kind, position);
CREATE INDEX pre_registration_media_pending ON pre_registration_media(status, created_at);
