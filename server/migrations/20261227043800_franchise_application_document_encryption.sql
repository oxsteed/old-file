-- Additive authenticated object shadows; existing retained document is unchanged.
ALTER TABLE franchise_application_documents
  ADD COLUMN IF NOT EXISTS encrypted_storage_key text,
  ADD COLUMN IF NOT EXISTS encrypted_payload_format text,
  ADD COLUMN IF NOT EXISTS encrypted_at timestamptz;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='franchise_application_documents'::regclass
    AND conname='franchise_application_document_shadow_check') THEN
    ALTER TABLE franchise_application_documents ADD CONSTRAINT franchise_application_document_shadow_check CHECK (
      (encrypted_storage_key IS NULL AND encrypted_payload_format IS NULL AND encrypted_at IS NULL)
      OR (encrypted_storage_key IS NOT NULL AND encrypted_payload_format IS NOT NULL AND
          encrypted_storage_key ~ '^private/encrypted-franchise-application-documents/[a-f0-9]{64}\.enc$'
          AND encrypted_payload_format='franchise-application-document-v2' AND encrypted_at IS NOT NULL)
    );
  END IF;
END $$;
CREATE UNIQUE INDEX IF NOT EXISTS franchise_application_document_shadow_key_idx
 ON franchise_application_documents(encrypted_storage_key) WHERE encrypted_storage_key IS NOT NULL;
