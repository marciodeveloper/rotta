ALTER TABLE pre_registrations ADD COLUMN hash_key_version TEXT NOT NULL DEFAULT 'legacy-v2';
ALTER TABLE pre_registrations ADD COLUMN encryption_key_version TEXT NOT NULL DEFAULT 'cloudflare-v1';

DROP VIEW v_pre_registration_reconciliation;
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
  hash_key_version,
  encryption_key_version,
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
