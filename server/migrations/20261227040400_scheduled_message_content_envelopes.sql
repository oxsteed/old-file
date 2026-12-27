-- Additive scheduled-message body shadow; no backfill or activation.
-- Side table avoids ciphertext leaking through existing SELECT/RETURNING *.
CREATE TABLE IF NOT EXISTS scheduled_message_content_envelopes (
  scheduled_message_id UUID PRIMARY KEY REFERENCES scheduled_messages(id) ON DELETE CASCADE,
  content_encrypted TEXT NOT NULL,
  encryption_version SMALLINT NOT NULL CHECK (encryption_version = 2),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Any older binary's body edit invalidates derived ciphertext, including
-- same-value time-only updates. The staged writer seals in the same tx.
CREATE OR REPLACE FUNCTION invalidate_scheduled_message_envelope()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  DELETE FROM scheduled_message_content_envelopes WHERE scheduled_message_id=NEW.id;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS invalidate_scheduled_message_envelope_on_body ON scheduled_messages;
CREATE TRIGGER invalidate_scheduled_message_envelope_on_body
AFTER UPDATE OF content ON scheduled_messages FOR EACH ROW
EXECUTE FUNCTION invalidate_scheduled_message_envelope();

-- Existing authorized subject erasure sets both fields in its user UPDATE.
-- Protect rollback binaries too: cancel ONLY pending schedules and erase
-- body, preserve terminal states and other existing metadata/timing.
-- Ordinary account soft-delete/disable or literal text is not proof.
CREATE OR REPLACE FUNCTION redact_scheduled_messages_for_erased_sender()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.pseudonymized_at IS NOT NULL AND NEW.deleted_at IS NOT NULL THEN
    UPDATE scheduled_messages
      SET content='[erased]',
          status=CASE WHEN status='pending' THEN 'cancelled' ELSE status END,
          updated_at=NOW()
      WHERE sender_id=NEW.id;
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS redact_scheduled_messages_for_erased_sender_on_user ON users;
CREATE TRIGGER redact_scheduled_messages_for_erased_sender_on_user
AFTER UPDATE OF pseudonymized_at ON users FOR EACH ROW
EXECUTE FUNCTION redact_scheduled_messages_for_erased_sender();
