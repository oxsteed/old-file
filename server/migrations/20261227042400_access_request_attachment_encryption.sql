-- Metadata only. Legacy source remains authoritative until separately reviewed cutover.
ALTER TABLE access_request_attachments
  ADD COLUMN IF NOT EXISTS encrypted_storage_key text,
  ADD COLUMN IF NOT EXISTS encrypted_payload_format text,
  ADD COLUMN IF NOT EXISTS encrypted_at timestamptz;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='access_request_attachments'::regclass
      AND conname='access_request_attachment_shadow_check') THEN
    ALTER TABLE access_request_attachments ADD CONSTRAINT access_request_attachment_shadow_check CHECK (
      (encrypted_storage_key IS NULL AND encrypted_payload_format IS NULL AND encrypted_at IS NULL)
      OR (encrypted_storage_key IS NOT NULL AND encrypted_payload_format IS NOT NULL AND encrypted_storage_key ~ '^private/encrypted-access-request-attachments/[a-f0-9]{64}\.enc$'
        AND encrypted_payload_format='access-request-attachment-v2' AND encrypted_at IS NOT NULL)
    );
  END IF;
END $$;
CREATE UNIQUE INDEX IF NOT EXISTS access_request_attachment_shadow_key_idx
 ON access_request_attachments(encrypted_storage_key) WHERE encrypted_storage_key IS NOT NULL;
