-- Additive side table avoids ciphertext exposure through legacy messages.*.
-- No historical body or search migration, no automatic stage/read cutover.
CREATE TABLE IF NOT EXISTS message_content_envelopes (
  message_id UUID PRIMARY KEY REFERENCES messages(id) ON DELETE CASCADE,
  content_encrypted TEXT NOT NULL,
  encryption_version SMALLINT NOT NULL CHECK (encryption_version = 2),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Any old binary, legacy-mode edit or privacy erasure updating content
-- invalidates its derived shadow inside that same transaction, including
-- same-value assignments. The reviewed staged writer re-seals after the
-- UPDATE; no trigger can recover or rewrite the original body.
CREATE OR REPLACE FUNCTION invalidate_message_content_envelope()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  DELETE FROM message_content_envelopes WHERE message_id=NEW.id;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS invalidate_message_content_envelope_on_body ON messages;
CREATE TRIGGER invalidate_message_content_envelope_on_body
AFTER UPDATE OF content ON messages FOR EACH ROW
EXECUTE FUNCTION invalidate_message_content_envelope();
