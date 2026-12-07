-- Message page slice A (items 1-10, D-1456): per-user pinned conversations.
--
-- conversation_key is TEXT (not a FK to conversations) so guest inquiry rows
-- (key "guest-<uuid>") can be pinned like real conversations (UUID keys).
-- Access is validated per request in messageListController; user rows are
-- removed automatically when the user is deleted.

CREATE TABLE IF NOT EXISTS conversation_pins (
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  conversation_key TEXT NOT NULL CHECK (conversation_key <> ''),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (user_id, conversation_key)
);

CREATE INDEX IF NOT EXISTS idx_conversation_pins_user_created
  ON conversation_pins (user_id, created_at DESC);
