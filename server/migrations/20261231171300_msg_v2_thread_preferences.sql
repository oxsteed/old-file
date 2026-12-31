-- NULL is intentionally the historical behavior: translate_all, then
-- the device incoming-translation flag. Never backfill a guessed mode.
ALTER TABLE conversation_translate_prefs
  ADD COLUMN IF NOT EXISTS translate_mode TEXT
    CHECK (translate_mode IN ('off', 'incoming', 'all'));

-- Guest inquiry and ordinary conversation UUIDs occupy distinct namespaces.
-- These are the authenticated recipient's choices, not a guest identity.
CREATE TABLE IF NOT EXISTS guest_inquiry_viewer_prefs (
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  session_id UUID NOT NULL REFERENCES guest_profile_chat_inbound(id) ON DELETE CASCADE,
  target_language VARCHAR(10) NOT NULL DEFAULT 'auto'
    CHECK (target_language IN ('auto', 'en', 'es', 'fr', 'ht', 'ar')),
  translate_all BOOLEAN NOT NULL DEFAULT FALSE,
  translate_mode TEXT CHECK (translate_mode IN ('off', 'incoming', 'all')),
  level TEXT NOT NULL DEFAULT 'all' CHECK (level IN ('all', 'mentions', 'none')),
  email_digest BOOLEAN NOT NULL DEFAULT FALSE,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (user_id, session_id)
);

-- A durable one-hour email reminder for unread guest messages. Only
-- operational IDs are stored, never a guest name, address or message body.
CREATE TABLE IF NOT EXISTS guest_inquiry_email_reminders (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  session_id UUID NOT NULL REFERENCES guest_profile_chat_inbound(id) ON DELETE CASCADE,
  message_id BIGINT REFERENCES guest_profile_chat_messages(id) ON DELETE CASCADE,
  event_key TEXT NOT NULL UNIQUE,
  mentioned BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  next_attempt_at TIMESTAMPTZ NOT NULL DEFAULT NOW() + INTERVAL '1 hour',
  attempts INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','sending','sent','suppressed','failed')),
  locked_at TIMESTAMPTZ,
  lease_token UUID
);
CREATE INDEX IF NOT EXISTS guest_inquiry_email_reminders_due_idx
  ON guest_inquiry_email_reminders(next_attempt_at, id)
  WHERE status IN ('pending','sending');
