-- Automated deletion is irreversible. A public email assertion is only a
-- request association, not proof of the requester. Existing requests and
-- queued jobs get no fabricated proof; they must be verified or reviewed.
ALTER TABLE ccpa_data_requests
  ADD COLUMN IF NOT EXISTS erasure_verified_subject_id UUID,
  ADD COLUMN IF NOT EXISTS erasure_verified_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS erasure_verification_method TEXT;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'ccpa_erasure_proof_consistent' AND conrelid='ccpa_data_requests'::regclass) THEN
    ALTER TABLE ccpa_data_requests ADD CONSTRAINT ccpa_erasure_proof_consistent CHECK (
      (erasure_verified_subject_id IS NULL AND erasure_verified_at IS NULL AND erasure_verification_method IS NULL)
      OR (
        request_type = 'deletion'
        AND erasure_verified_subject_id IS NOT NULL AND erasure_verified_at IS NOT NULL
        AND erasure_verified_at >= submitted_at
        AND erasure_verification_method IS NOT NULL AND erasure_verification_method = 'account_reauth'
        AND (user_id IS NULL OR user_id = erasure_verified_subject_id)
      )
    );
  END IF;
END $$;

-- Deliberately not a foreign key: the already-retained request and erasure
-- job must remain reconcilable after the verified subject is deleted and
-- the existing request.user_id foreign key is set NULL. No secret, email,
-- credential, identity document, or new contact snapshot is stored here.
