-- Additive file-shadow metadata only. No backfill, plaintext deletion or activation.
ALTER TABLE oxsteed_credit_dispute_evidence
  ADD COLUMN IF NOT EXISTS encrypted_storage_key text,
  ADD COLUMN IF NOT EXISTS encrypted_payload_format text,
  ADD COLUMN IF NOT EXISTS encrypted_at timestamptz;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint
    WHERE conrelid='oxsteed_credit_dispute_evidence'::regclass
      AND conname='credit_dispute_evidence_encrypted_shadow_check') THEN
    ALTER TABLE oxsteed_credit_dispute_evidence
      ADD CONSTRAINT credit_dispute_evidence_encrypted_shadow_check CHECK (
        (encrypted_storage_key IS NULL AND encrypted_payload_format IS NULL AND encrypted_at IS NULL)
        OR (kind='file' AND encrypted_storage_key IS NOT NULL
          AND encrypted_payload_format IS NOT DISTINCT FROM 'credit-dispute-evidence-v2'
          AND encrypted_at IS NOT NULL
          AND encrypted_storage_key ~ '^private/encrypted-credit-dispute-evidence/[a-f0-9]{64}\.enc$')
      );
  END IF;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS credit_dispute_evidence_encrypted_storage_key_idx
  ON oxsteed_credit_dispute_evidence(encrypted_storage_key)
  WHERE encrypted_storage_key IS NOT NULL;
