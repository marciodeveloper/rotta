CREATE TABLE resend_daily_quotas (
  quota_day TEXT PRIMARY KEY,
  reserved_count INTEGER NOT NULL DEFAULT 0 CHECK (reserved_count BETWEEN 0 AND 100)
);
