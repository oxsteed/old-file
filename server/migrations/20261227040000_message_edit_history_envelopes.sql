-- Additive v2 shadow for immutable previous message bodies. No backfill
-- or activation. The original history row remains the canonical record.
CREATE TABLE IF NOT EXISTS message_edit_history_envelopes (
  history_id UUID PRIMARY KEY REFERENCES message_edit_history(id) ON DELETE CASCADE,
  previous_content_encrypted TEXT NOT NULL,
  encryption_version SMALLINT NOT NULL CHECK (encryption_version = 2),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Preserve the existing authorized account erasure even if an older
-- application binary runs after migration. This is a body UPDATE only,
-- and requires the actual pseudonymized/deleted author and exact
-- canonical erased/deleted parent. Ordinary soft delete or a user's
-- literal '[erased]' text is NEVER enough to remove edit history.
CREATE OR REPLACE FUNCTION purge_edit_history_for_erased_message()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.content = '[erased]' AND NEW.deleted_at IS NOT NULL AND EXISTS (
    SELECT 1 FROM users u WHERE u.id = NEW.sender_id
      AND u.pseudonymized_at IS NOT NULL AND u.deleted_at IS NOT NULL
  ) THEN
    DELETE FROM message_edit_history WHERE message_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS purge_edit_history_for_erased_message_on_body ON messages;
CREATE TRIGGER purge_edit_history_for_erased_message_on_body
AFTER UPDATE OF content ON messages
FOR EACH ROW EXECUTE FUNCTION purge_edit_history_for_erased_message();

-- A legacy/operator correction of the immutable history body must not
-- leave stale derived ciphertext. Never change the original body.
CREATE OR REPLACE FUNCTION invalidate_message_edit_history_envelope()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  DELETE FROM message_edit_history_envelopes WHERE history_id = NEW.id;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS invalidate_message_edit_history_envelope_on_body ON message_edit_history;
CREATE TRIGGER invalidate_message_edit_history_envelope_on_body
AFTER UPDATE OF previous_content ON message_edit_history
FOR EACH ROW EXECUTE FUNCTION invalidate_message_edit_history_envelope();
