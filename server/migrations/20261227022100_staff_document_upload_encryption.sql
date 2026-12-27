-- Inert additive shadow metadata. No backfill, read switch, or plaintext drop.
ALTER TABLE restaurant_staff_documents
  ADD COLUMN IF NOT EXISTS encrypted_storage_key text,
  ADD COLUMN IF NOT EXISTS encrypted_payload_format text,
  ADD COLUMN IF NOT EXISTS encrypted_at timestamptz;

ALTER TABLE restaurant_staff_documents
  ADD CONSTRAINT restaurant_staff_documents_encrypted_shadow_check CHECK (
    (encrypted_storage_key IS NULL AND encrypted_payload_format IS NULL AND encrypted_at IS NULL)
    OR
    (encrypted_storage_key IS NOT NULL AND encrypted_payload_format IS NOT DISTINCT FROM 'staff-document-v2'
      AND encrypted_at IS NOT NULL
      AND encrypted_storage_key ~ '^private/encrypted-staff-documents/[a-f0-9]{64}\.enc$')
  );

CREATE UNIQUE INDEX IF NOT EXISTS restaurant_staff_documents_encrypted_storage_key_idx
  ON restaurant_staff_documents(encrypted_storage_key)
  WHERE encrypted_storage_key IS NOT NULL;
