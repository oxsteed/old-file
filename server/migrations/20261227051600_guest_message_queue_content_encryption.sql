-- Additive, source-gated transition-queue body shadow. Existing NOT NULL
-- plaintext stays untouched; no backfill, processing or activation here.
ALTER TABLE chat_message_queue
  ADD COLUMN IF NOT EXISTS message_encrypted TEXT,
  ADD COLUMN IF NOT EXISTS message_encryption_version SMALLINT;

DO $$ BEGIN
  IF NOT EXISTS(
    SELECT 1 FROM pg_constraint
    WHERE conname='chat_message_queue_envelope_consistent'
      AND conrelid='chat_message_queue'::regclass
  ) THEN
    ALTER TABLE chat_message_queue ADD CONSTRAINT chat_message_queue_envelope_consistent CHECK (
      (message_encrypted IS NULL AND message_encryption_version IS NULL)
      OR (message_encrypted IS NOT NULL AND message_encryption_version IS NOT DISTINCT FROM 2)
    );
  END IF;
END $$;

-- The existing drain changes only processed_at. Preserve ciphertext on
-- that workflow transition, but invalidate it on any legacy raw/body/identity
-- change. Never let a stale shadow silently bind to altered queue content.
CREATE OR REPLACE FUNCTION invalidate_chat_message_queue_envelope()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  NEW.message_encrypted := NULL;
  NEW.message_encryption_version := NULL;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS invalidate_chat_message_queue_on_update ON chat_message_queue;
CREATE TRIGGER invalidate_chat_message_queue_on_update
BEFORE UPDATE OF id,session_id,sender_type,sender_id,message ON chat_message_queue
FOR EACH ROW WHEN (
  OLD.id IS DISTINCT FROM NEW.id OR OLD.session_id IS DISTINCT FROM NEW.session_id
  OR OLD.sender_type IS DISTINCT FROM NEW.sender_type OR OLD.sender_id IS DISTINCT FROM NEW.sender_id
  OR OLD.message IS DISTINCT FROM NEW.message
)
EXECUTE FUNCTION invalidate_chat_message_queue_envelope();
