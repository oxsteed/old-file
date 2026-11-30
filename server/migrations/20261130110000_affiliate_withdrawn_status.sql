-- G15-A11 (D-912): the owner can withdraw a pending correction request
-- or an open statement dispute. Both status CHECKs gain 'withdrawn' as a
-- terminal value; the decide guards already 409 on non-pending/non-open
-- rows, so a withdrawn row can never be decided afterwards.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'affiliate_referral_correction_requests_status_check'
      AND conrelid = 'affiliate_referral_correction_requests'::regclass
  ) THEN
    ALTER TABLE affiliate_referral_correction_requests
      DROP CONSTRAINT affiliate_referral_correction_requests_status_check;
  END IF;
  ALTER TABLE affiliate_referral_correction_requests
    ADD CONSTRAINT affiliate_referral_correction_requests_status_check
    CHECK (status IN ('pending', 'approved', 'declined', 'withdrawn'));

  IF EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'affiliate_statement_disputes_status_check'
      AND conrelid = 'affiliate_statement_disputes'::regclass
  ) THEN
    ALTER TABLE affiliate_statement_disputes
      DROP CONSTRAINT affiliate_statement_disputes_status_check;
  END IF;
  ALTER TABLE affiliate_statement_disputes
    ADD CONSTRAINT affiliate_statement_disputes_status_check
    CHECK (status IN ('open', 'resolved', 'declined', 'withdrawn'));
END $$;
