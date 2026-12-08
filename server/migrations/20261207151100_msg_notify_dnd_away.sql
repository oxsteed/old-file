-- Slice H (items 76-77): do-not-disturb schedule, provider away settings,
-- and the once-per-period away auto-reply log. Additive and idempotent.

CREATE TABLE IF NOT EXISTS msg_notify_dnd_schedule (
  user_id UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  enabled BOOLEAN NOT NULL DEFAULT FALSE,
  start_time TIME NOT NULL DEFAULT '22:00',
  end_time TIME NOT NULL DEFAULT '08:00',
  timezone TEXT NOT NULL DEFAULT 'America/New_York',
  auto_reply_enabled BOOLEAN NOT NULL DEFAULT FALSE,
  auto_reply_text TEXT NOT NULL DEFAULT '',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS msg_notify_away_settings (
  user_id UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  away BOOLEAN NOT NULL DEFAULT FALSE,
  message TEXT NOT NULL DEFAULT '',
  away_since TIMESTAMPTZ,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- One row per (conversation, away user, away period). period_key is
-- 'away:<away_since ISO>' for provider-away replies and 'dnd:<YYYY-MM-DD>'
-- for DND-night replies, so a provider replies at most once per
-- conversation while away and at most once per DND night.
CREATE TABLE IF NOT EXISTS msg_notify_away_reply_log (
  id BIGSERIAL PRIMARY KEY,
  conversation_id UUID NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  sender_user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  recipient_user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  period_key TEXT NOT NULL,
  message_id UUID REFERENCES messages(id) ON DELETE SET NULL,
  sent_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (conversation_id, sender_user_id, period_key)
);

CREATE INDEX IF NOT EXISTS msg_notify_away_reply_log_sender_idx
  ON msg_notify_away_reply_log (sender_user_id, sent_at DESC);
