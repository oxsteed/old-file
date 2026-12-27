ALTER TABLE franchise_standard_acknowledgments
 ADD COLUMN IF NOT EXISTS signature_encrypted_storage_key text,
 ADD COLUMN IF NOT EXISTS signature_encrypted_payload_format text,
 ADD COLUMN IF NOT EXISTS signature_encrypted_at timestamptz,
 ADD COLUMN IF NOT EXISTS signature_size_bytes integer;
DO $$ BEGIN
 IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='franchise_standard_acknowledgments'::regclass AND conname='franchise_standard_signature_shadow_check') THEN
  ALTER TABLE franchise_standard_acknowledgments ADD CONSTRAINT franchise_standard_signature_shadow_check CHECK (
    (signature_encrypted_storage_key IS NULL AND signature_encrypted_payload_format IS NULL AND signature_encrypted_at IS NULL AND signature_size_bytes IS NULL)
    OR (signature_storage_key IS NOT NULL AND signature_encrypted_storage_key IS NOT NULL AND signature_encrypted_payload_format IS NOT NULL
      AND signature_encrypted_at IS NOT NULL AND signature_size_bytes IS NOT NULL
      AND signature_encrypted_storage_key ~ '^private/encrypted-franchise-standard-signatures/[a-f0-9]{64}[.]enc$'
      AND signature_encrypted_payload_format='franchise-standard-signature-v2' AND signature_size_bytes BETWEEN 8 AND 2097152));
 END IF;
END $$;
CREATE UNIQUE INDEX IF NOT EXISTS franchise_standard_signature_shadow_key_idx ON franchise_standard_acknowledgments(signature_encrypted_storage_key) WHERE signature_encrypted_storage_key IS NOT NULL;
