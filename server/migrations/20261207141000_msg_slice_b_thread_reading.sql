-- Migration 20261207141000: message-page slice B (thread reading)
-- Adds reply-to, delivered receipts, per-user message stars, and edit history.
-- All changes are additive and idempotent.

-- Reply target + delivery timestamp on messages.
ALTER TABLE messages
  ADD COLUMN IF NOT EXISTS reply_to_message_id UUID REFERENCES messages(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS delivered_at TIMESTAMP WITH TIME ZONE;

CREATE INDEX IF NOT EXISTS idx_messages_reply_to
  ON messages(reply_to_message_id)
  WHERE reply_to_message_id IS NOT NULL;

-- Per-user starred messages (slice B item 16).
CREATE TABLE IF NOT EXISTS message_stars (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  message_id UUID NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
  UNIQUE (message_id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_message_stars_user
  ON message_stars(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_message_stars_message
  ON message_stars(message_id);

-- Previous versions of edited messages (slice B item 19). One row is
-- written per successful edit, before the message content is replaced.
CREATE TABLE IF NOT EXISTS message_edit_history (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  message_id UUID NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  previous_content TEXT NOT NULL,
  edited_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_message_edit_history_message
  ON message_edit_history(message_id, edited_at DESC);
