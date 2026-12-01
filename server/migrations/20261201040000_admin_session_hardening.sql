-- Email-audit batch B6 (D-1013): admin session hardening.
-- 1. sessions.last_activity_at — touched (throttled) by the auth
--    middleware for admin sessions so the refresh endpoint can refuse a
--    session idle for more than ADMIN_IDLE_TIMEOUT_MINUTES (default 30).
-- 2. admin_session_allowlist — optional per-admin IP/CIDR/device
--    allow-list. Empty list = no restriction. When an admin has entries,
--    login and refresh require the request to match them.
ALTER TABLE sessions ADD COLUMN IF NOT EXISTS last_activity_at TIMESTAMPTZ;

CREATE TABLE IF NOT EXISTS admin_session_allowlist (
  id SERIAL PRIMARY KEY,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  entry_type VARCHAR(16) NOT NULL CHECK (entry_type IN ('ip', 'cidr', 'device')),
  value VARCHAR(255) NOT NULL,
  label VARCHAR(120),
  created_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (user_id, entry_type, value)
);
CREATE INDEX IF NOT EXISTS idx_admin_session_allowlist_user ON admin_session_allowlist(user_id);
