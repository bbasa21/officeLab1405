-- Migration 004: public order numbering and public submission throttling.
CREATE TABLE IF NOT EXISTS order_counters (
  counter_name TEXT PRIMARY KEY,
  next_value INTEGER NOT NULL CHECK (next_value >= 1)
);
INSERT OR IGNORE INTO order_counters(counter_name, next_value) VALUES ('orders', 10025);

CREATE TABLE IF NOT EXISTS public_order_attempts (
  bucket_key TEXT PRIMARY KEY,
  attempts INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  window_started_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_public_order_attempts_window
  ON public_order_attempts(window_started_at);
