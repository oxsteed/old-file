-- Messages mobile refactor v2: per-user starred conversations.
--
-- Mirrors conversation_pins / conversation_mutes: conversation_key is
-- TEXT so guest inquiry rows (key "guest-<uuid>") star exactly like real
-- conversations. Access is validated per request in
-- messageListController; user rows are removed when the user is deleted.

CREATE TABLE IF NOT EXISTS conversation_stars (
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  conversation_key TEXT NOT NULL CHECK (conversation_key <> ''),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (user_id, conversation_key)
);

CREATE INDEX IF NOT EXISTS idx_conversation_stars_user_created
  ON conversation_stars (user_id, created_at DESC);
