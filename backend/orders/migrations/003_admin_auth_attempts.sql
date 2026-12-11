-- Migration 003: rate-limit buckets for admin login and device enrollment.
CREATE TABLE IF NOT EXISTS admin_auth_attempts (
  bucket_key TEXT PRIMARY KEY,
  attempts INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  window_started_at INTEGER NOT NULL,
  blocked_until INTEGER
);
CREATE INDEX IF NOT EXISTS idx_admin_auth_attempts_window
  ON admin_auth_attempts(window_started_at, blocked_until);
