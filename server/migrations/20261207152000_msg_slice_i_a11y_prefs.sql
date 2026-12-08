-- Slice I (message page, items 81-90): accessibility and language prefs.
-- message_display_prefs: per-user display prefs (larger text, high-contrast
-- bubbles, reduced motion), persisted on the server, never localStorage-only.
-- conversation_translate_prefs: per-user, per-conversation auto-translate
-- prefs (target language + translate-all for the whole thread view).
CREATE TABLE IF NOT EXISTS message_display_prefs (
  user_id UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  larger_text BOOLEAN NOT NULL DEFAULT FALSE,
  high_contrast_bubbles BOOLEAN NOT NULL DEFAULT FALSE,
  reduced_motion BOOLEAN NOT NULL DEFAULT FALSE,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- conversation_id carries no foreign key on purpose: a thread id can be a
-- row in conversations or in business_conversations, and both shapes share
-- this pref table. Participation is enforced in the controller for both
-- tables before any read or write, so a pref row is never reachable for a
-- conversation the viewer is not part of.
CREATE TABLE IF NOT EXISTS conversation_translate_prefs (
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  conversation_id UUID NOT NULL,
  target_language VARCHAR(10) NOT NULL DEFAULT 'auto'
    CHECK (target_language IN ('auto', 'en', 'es', 'fr', 'ht', 'ar')),
  translate_all BOOLEAN NOT NULL DEFAULT FALSE,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (user_id, conversation_id)
);

CREATE INDEX IF NOT EXISTS conversation_translate_prefs_conversation_idx
  ON conversation_translate_prefs(conversation_id);
