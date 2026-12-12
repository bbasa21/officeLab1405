-- Migration 002: server-verified admin devices and revocable sessions.
-- Device labels/user-agent hints are display-only and MUST NOT be used as proof of identity.
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS admin_devices (
  id TEXT PRIMARY KEY,
  label TEXT NOT NULL,
  device_key_hash TEXT NOT NULL UNIQUE,
  user_agent_hint TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  last_seen_at TEXT,
  revoked_at TEXT
);

CREATE TABLE IF NOT EXISTS admin_sessions (
  id TEXT PRIMARY KEY,
  device_id TEXT NOT NULL REFERENCES admin_devices(id) ON DELETE CASCADE,
  session_token_hash TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  last_seen_at TEXT,
  expires_at TEXT NOT NULL,
  revoked_at TEXT
);

CREATE INDEX IF NOT EXISTS idx_admin_devices_active
  ON admin_devices(revoked_at, last_seen_at DESC);

CREATE INDEX IF NOT EXISTS idx_admin_sessions_device_active
  ON admin_sessions(device_id, revoked_at, expires_at);
