ALTER TABLE restaurant_sop_acknowledgements
 ADD COLUMN IF NOT EXISTS signature_encrypted_storage_key text,
 ADD COLUMN IF NOT EXISTS signature_encrypted_payload_format text,
 ADD COLUMN IF NOT EXISTS signature_encrypted_at timestamptz,
 ADD COLUMN IF NOT EXISTS signature_size_bytes integer;
DO $$ BEGIN
 IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='restaurant_sop_acknowledgements'::regclass AND conname='restaurant_sop_signature_shadow_check') THEN
  ALTER TABLE restaurant_sop_acknowledgements ADD CONSTRAINT restaurant_sop_signature_shadow_check CHECK (
    (signature_encrypted_storage_key IS NULL AND signature_encrypted_payload_format IS NULL AND signature_encrypted_at IS NULL AND signature_size_bytes IS NULL)
    OR (signature_storage_key IS NOT NULL AND signature_encrypted_storage_key IS NOT NULL AND signature_encrypted_payload_format IS NOT NULL
      AND signature_encrypted_at IS NOT NULL AND signature_size_bytes IS NOT NULL
      AND signature_encrypted_storage_key ~ '^private/encrypted-restaurant-sop-signatures/[a-f0-9]{64}[.]enc$'
      AND signature_encrypted_payload_format='restaurant-sop-signature-v2' AND signature_size_bytes BETWEEN 8 AND 2097152));
 END IF;
END $$;
CREATE UNIQUE INDEX IF NOT EXISTS restaurant_sop_signature_shadow_key_idx ON restaurant_sop_acknowledgements(signature_encrypted_storage_key) WHERE signature_encrypted_storage_key IS NOT NULL;
