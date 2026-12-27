-- Inert additive message-body storage, no production backfill/read activation.
ALTER TABLE restaurant_support_case_messages
  ADD COLUMN IF NOT EXISTS message_encrypted text,
  ADD COLUMN IF NOT EXISTS translated_message_encrypted text,
  ADD COLUMN IF NOT EXISTS translated_message_present boolean,
  ADD COLUMN IF NOT EXISTS message_encryption_version smallint;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.restaurant_support_case_messages'::regclass
    AND conname = 'restaurant_support_case_message_envelope_consistent') THEN
  ALTER TABLE restaurant_support_case_messages
  ADD CONSTRAINT restaurant_support_case_message_envelope_consistent CHECK (
    (message_encryption_version IS NULL AND message_encrypted IS NULL
      AND translated_message_encrypted IS NULL AND translated_message_present IS NULL)
    OR
    (message_encryption_version IS NOT DISTINCT FROM 2
      AND message_encrypted IS NOT NULL AND translated_message_present IS NOT NULL
      AND (translated_message_present = (translated_message IS NOT NULL))
      AND (translated_message_present = (translated_message_encrypted IS NOT NULL)))
  );
  END IF;
END $$;
