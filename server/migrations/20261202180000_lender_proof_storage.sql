-- Private proof-of-payment storage key on commitments.

ALTER TABLE lender_commitments
  ADD COLUMN IF NOT EXISTS proof_storage_key VARCHAR(512);

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conname = 'lender_commitments_proof_storage_key_len'
       AND conrelid = 'public.lender_commitments'::regclass
  ) THEN
    ALTER TABLE public.lender_commitments
      ADD CONSTRAINT lender_commitments_proof_storage_key_len
      CHECK (proof_storage_key IS NULL OR length(proof_storage_key) <= 512);
  END IF;
END $$;