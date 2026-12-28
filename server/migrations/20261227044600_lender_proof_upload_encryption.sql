ALTER TABLE lender_commitments
 ADD COLUMN IF NOT EXISTS proof_encrypted_storage_key text,
 ADD COLUMN IF NOT EXISTS proof_encrypted_payload_format text,
 ADD COLUMN IF NOT EXISTS proof_encrypted_at timestamptz,
 ADD COLUMN IF NOT EXISTS proof_mime_type text,
 ADD COLUMN IF NOT EXISTS proof_size_bytes integer;
DO $$ BEGIN
 IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='lender_commitments'::regclass AND conname='lender_proof_shadow_check') THEN
  ALTER TABLE lender_commitments ADD CONSTRAINT lender_proof_shadow_check CHECK (
    (proof_encrypted_storage_key IS NULL AND proof_encrypted_payload_format IS NULL AND proof_encrypted_at IS NULL AND proof_mime_type IS NULL AND proof_size_bytes IS NULL)
    OR (proof_storage_key IS NOT NULL AND proof_encrypted_storage_key IS NOT NULL AND proof_encrypted_payload_format IS NOT NULL
      AND proof_encrypted_at IS NOT NULL AND proof_mime_type IS NOT NULL AND proof_size_bytes IS NOT NULL
      AND proof_encrypted_storage_key ~ '^private/encrypted-lender-proofs/[a-f0-9]{64}[.]enc$'
      AND proof_encrypted_payload_format='lender-proof-v2'
      AND proof_mime_type IN ('image/jpeg','image/png','image/webp','application/pdf')
      AND proof_size_bytes BETWEEN 1 AND 10485760));
 END IF;
END $$;
CREATE UNIQUE INDEX IF NOT EXISTS lender_proof_shadow_key_idx ON lender_commitments(proof_encrypted_storage_key) WHERE proof_encrypted_storage_key IS NOT NULL;
