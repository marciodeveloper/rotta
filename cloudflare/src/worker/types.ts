export interface Env {
  DB: D1Database;
  ASSETS: Fetcher;
  APP_ORIGIN: string;
  COLLECTION_ENABLED: string;
  CEP_LOOKUP_ENABLED?: string;
  MEDIA_UPLOAD_ENABLED?: string;
  MEDIA_BUCKET?: R2Bucket;
  TURNSTILE_SITE_KEY: string;
  TURNSTILE_SECRET_KEY: string;
  TURNSTILE_EXPECTED_ACTION: string;
  TURNSTILE_EXPECTED_HOSTNAME: string;
  DATA_HMAC_PEPPER: string;
  DATA_HMAC_KEY_VERSION: string;
  DATA_ENCRYPTION_KEY: string;
  DATA_ENCRYPTION_KEY_VERSION: string;
  CONFIRMATION_TTL_MINUTES: string;
  RESEND_API_KEY: string;
  EMAIL_DELIVERY_ENABLED?: string;
  RETENTION_CLEANUP_ENABLED?: string;
  PRE_REGISTRATION_RETENTION_DAYS?: string;
  RESEND_DAILY_LIMIT: string;
  RESEND_FROM: string;
  STAGING_AUTH_ENABLED?: string;
  STAGING_AUTH_USERNAME?: string;
  STAGING_AUTH_PASSWORD?: string;
  ADMIN_AUTH_MODE?: string;
  ADMIN_ACCESS_TEAM_DOMAIN?: string;
  ADMIN_ACCESS_AUD?: string;
}

export interface PrivacyNoticeRow {
  id: string;
  version: string;
  title: string;
  content: string;
  controller_name: string;
  contact_email: string;
  purpose: string;
  legal_basis: string | null;
  retention_days: number | null;
  status: 'draft' | 'published' | 'retired';
  is_current: number;
}

export interface TurnstileResult {
  success: boolean;
  challenge_ts?: string;
  hostname?: string;
  action?: string;
  'error-codes'?: string[];
}
