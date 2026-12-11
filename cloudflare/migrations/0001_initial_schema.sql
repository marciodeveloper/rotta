PRAGMA foreign_keys = ON;

CREATE TABLE privacy_notices (
  id TEXT PRIMARY KEY,
  version TEXT NOT NULL UNIQUE CHECK (length(version) BETWEEN 1 AND 50),
  title TEXT NOT NULL,
  content TEXT NOT NULL,
  controller_name TEXT NOT NULL,
  contact_email TEXT NOT NULL,
  purpose TEXT NOT NULL,
  legal_basis TEXT,
  retention_days INTEGER,
  is_current INTEGER NOT NULL DEFAULT 0 CHECK (is_current IN (0, 1)),
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'published', 'retired')),
  published_at TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CHECK (is_current = 0 OR status = 'published'),
  CHECK (status <> 'published' OR (published_at IS NOT NULL AND length(trim(legal_basis)) > 0 AND retention_days > 0 AND length(trim(controller_name)) > 0 AND length(trim(contact_email)) > 0 AND length(trim(purpose)) > 0))
);
CREATE UNIQUE INDEX privacy_notices_one_current ON privacy_notices(is_current) WHERE is_current = 1;

CREATE TABLE pre_registrations (
  id TEXT PRIMARY KEY,
  applicant_type TEXT NOT NULL CHECK (applicant_type IN ('company', 'professional')),
  document_encrypted TEXT NOT NULL,
  document_hash TEXT NOT NULL UNIQUE CHECK (length(document_hash) = 64),
  document_hash_v2 TEXT NOT NULL UNIQUE CHECK (length(document_hash_v2) = 64),
  document_last_four TEXT NOT NULL CHECK (length(document_last_four) = 4),
  business_name TEXT NOT NULL CHECK (length(business_name) BETWEEN 2 AND 160),
  category TEXT NOT NULL,
  short_description TEXT NOT NULL CHECK (length(short_description) BETWEEN 20 AND 500),
  responsible_name_encrypted TEXT NOT NULL,
  email_encrypted TEXT NOT NULL,
  email_hash TEXT NOT NULL UNIQUE CHECK (length(email_hash) = 64),
  email_hash_v2 TEXT NOT NULL UNIQUE CHECK (length(email_hash_v2) = 64),
  phone_encrypted TEXT NOT NULL,
  phone_hash TEXT NOT NULL CHECK (length(phone_hash) = 64),
  phone_hash_v2 TEXT NOT NULL CHECK (length(phone_hash_v2) = 64),
  website_encrypted TEXT,
  instagram_encrypted TEXT,
  address_mode TEXT NOT NULL CHECK (address_mode IN ('public_address', 'service_area')),
  postal_code_encrypted TEXT,
  street_encrypted TEXT,
  street_number_encrypted TEXT,
  complement_encrypted TEXT,
  neighborhood_encrypted TEXT,
  city TEXT NOT NULL CHECK (length(city) BETWEEN 1 AND 120),
  state TEXT NOT NULL CHECK (length(state) = 2),
  service_area_encrypted TEXT,
  google_place_id_encrypted TEXT,
  latitude REAL CHECK (latitude IS NULL OR latitude BETWEEN -90 AND 90),
  longitude REAL CHECK (longitude IS NULL OR longitude BETWEEN -180 AND 180),
  marketing_opt_in INTEGER NOT NULL DEFAULT 0 CHECK (marketing_opt_in IN (0, 1)),
  privacy_notice_id TEXT NOT NULL REFERENCES privacy_notices(id) ON DELETE RESTRICT,
  privacy_notice_version TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending_email_confirmation' CHECK (status IN ('pending_email_confirmation', 'under_review', 'approved', 'rejected', 'archived')),
  status_version INTEGER NOT NULL DEFAULT 1 CHECK (status_version > 0),
  source TEXT NOT NULL DEFAULT 'cloudflare_prelaunch_web',
  email_confirmed_at TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX pre_registrations_status_created ON pre_registrations(status, created_at);
CREATE INDEX pre_registrations_state_city ON pre_registrations(state, city);
CREATE INDEX pre_registrations_category_created ON pre_registrations(category, created_at);

CREATE TABLE pre_registration_status_histories (
  id TEXT PRIMARY KEY,
  pre_registration_id TEXT NOT NULL REFERENCES pre_registrations(id) ON DELETE CASCADE,
  from_status TEXT,
  to_status TEXT NOT NULL,
  reason TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX status_histories_registration_created ON pre_registration_status_histories(pre_registration_id, created_at);

CREATE TABLE email_confirmation_tokens (
  id TEXT PRIMARY KEY,
  pre_registration_id TEXT NOT NULL REFERENCES pre_registrations(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE CHECK (length(token_hash) = 64),
  expires_at TEXT NOT NULL,
  used_at TEXT,
  is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CHECK (is_active = 0 OR used_at IS NULL)
);
CREATE UNIQUE INDEX confirmation_tokens_one_active ON email_confirmation_tokens(pre_registration_id) WHERE is_active = 1;

CREATE TABLE email_outbox_messages (
  id TEXT PRIMARY KEY,
  pre_registration_id TEXT NOT NULL REFERENCES pre_registrations(id) ON DELETE CASCADE,
  email_confirmation_token_id TEXT NOT NULL UNIQUE REFERENCES email_confirmation_tokens(id) ON DELETE CASCADE,
  email_encrypted TEXT NOT NULL,
  business_name TEXT NOT NULL,
  confirmation_token_encrypted TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'processing', 'sent', 'failed')),
  attempts INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  available_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  claimed_at TEXT,
  sent_at TEXT,
  last_error_code TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX email_outbox_status_available ON email_outbox_messages(status, available_at);

CREATE TABLE idempotency_keys (
  key_hash TEXT PRIMARY KEY CHECK (length(key_hash) = 64),
  response_status INTEGER NOT NULL,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  expires_at TEXT NOT NULL
);
CREATE INDEX idempotency_keys_expiry ON idempotency_keys(expires_at);

CREATE TABLE rate_limits (
  key_hash TEXT NOT NULL CHECK (length(key_hash) = 64),
  route TEXT NOT NULL,
  bucket INTEGER NOT NULL,
  request_count INTEGER NOT NULL DEFAULT 1,
  expires_at TEXT NOT NULL,
  PRIMARY KEY (key_hash, route, bucket)
);
CREATE INDEX rate_limits_expiry ON rate_limits(expires_at);

CREATE TRIGGER confirm_email_after_token_use
AFTER UPDATE OF used_at ON email_confirmation_tokens
WHEN OLD.used_at IS NULL AND NEW.used_at IS NOT NULL
BEGIN
  UPDATE pre_registrations
  SET status = 'under_review', status_version = status_version + 1, email_confirmed_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP
  WHERE id = NEW.pre_registration_id AND status = 'pending_email_confirmation' AND email_confirmed_at IS NULL;
  INSERT INTO pre_registration_status_histories (id, pre_registration_id, from_status, to_status)
  SELECT lower(hex(randomblob(4))) || '-' || lower(hex(randomblob(2))) || '-4' || substr(lower(hex(randomblob(2))),2) || '-a' || substr(lower(hex(randomblob(2))),2) || '-' || lower(hex(randomblob(6))), NEW.pre_registration_id, 'pending_email_confirmation', 'under_review'
  WHERE changes() = 1;
END;

CREATE VIEW v_pre_registration_reconciliation AS
SELECT
  '1.1' AS contract_version,
  id AS source_id,
  source,
  applicant_type,
  document_hash,
  document_hash_v2,
  email_hash,
  email_hash_v2,
  phone_hash,
  phone_hash_v2,
  document_last_four,
  business_name,
  category,
  city,
  state,
  status,
  email_confirmed_at,
  privacy_notice_version,
  created_at,
  updated_at
FROM pre_registrations;
