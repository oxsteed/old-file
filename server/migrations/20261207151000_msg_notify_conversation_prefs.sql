-- Slice H (items 71-80): per-conversation notification preferences and
-- presence last-seen storage. Additive and idempotent; no existing table
-- is altered.

CREATE TABLE IF NOT EXISTS msg_notify_conversation_prefs (
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  conversation_id UUID NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  level TEXT NOT NULL DEFAULT 'all'
    CHECK (level IN ('all', 'mentions', 'none')),
  email_digest BOOLEAN NOT NULL DEFAULT FALSE,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (user_id, conversation_id)
);

CREATE INDEX IF NOT EXISTS msg_notify_conversation_prefs_conversation_idx
  ON msg_notify_conversation_prefs (conversation_id, user_id);

-- Last-seen timestamp per user, written when the user's last socket
-- disconnects (see socketService.trackDisconnect). Presence "online" itself
-- is read live from services/realtimePresence; this table only answers
-- "when were they last here" for offline users. Kept separate from users
-- so presence writes never touch the auth-critical users row.
CREATE TABLE IF NOT EXISTS msg_notify_presence_last_seen (
  user_id UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  last_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
