-- Additive only: retain both historical and modern signature evidence,
-- all legal holds, revocations, document identities, audit logs and consent.
ALTER TABLE public.user_legal_acceptances
  ADD COLUMN IF NOT EXISTS signature_first_name_encrypted TEXT,
  ADD COLUMN IF NOT EXISTS signature_last_name_encrypted TEXT,
  ADD COLUMN IF NOT EXISTS first_name_encrypted TEXT,
  ADD COLUMN IF NOT EXISTS last_name_encrypted TEXT;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint
    WHERE conname = 'user_legal_acceptances_signature_cipher_format'
      AND conrelid = 'public.user_legal_acceptances'::regclass) THEN
    ALTER TABLE public.user_legal_acceptances ADD CONSTRAINT user_legal_acceptances_signature_cipher_format CHECK (
      (signature_first_name_encrypted IS NULL OR signature_first_name_encrypted LIKE 'v2.%') AND
      (signature_last_name_encrypted IS NULL OR signature_last_name_encrypted LIKE 'v2.%') AND
      (first_name_encrypted IS NULL OR first_name_encrypted LIKE 'v2.%') AND
      (last_name_encrypted IS NULL OR last_name_encrypted LIKE 'v2.%')
    );
  END IF;
END $$;
