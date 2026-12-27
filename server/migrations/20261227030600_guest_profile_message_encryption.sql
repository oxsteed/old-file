-- Additive, source-gated message body shadow; no actual backfill or activation.
ALTER TABLE guest_profile_chat_messages
  ADD COLUMN IF NOT EXISTS message_encrypted text,
  ADD COLUMN IF NOT EXISTS message_encryption_version smallint;

DO $$ BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname='guest_profile_chat_messages_envelope_consistent'
      AND conrelid='guest_profile_chat_messages'::regclass
  ) THEN
    ALTER TABLE guest_profile_chat_messages
      ADD CONSTRAINT guest_profile_chat_messages_envelope_consistent CHECK (
        (message_encryption_version IS NULL AND message_encrypted IS NULL)
        OR (message_encryption_version IS NOT DISTINCT FROM 2 AND message_encrypted IS NOT NULL)
      );
  END IF;
END $$;
