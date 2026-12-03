-- Lender oversight: reject support for proof funding, payouts and withdrawals.
-- Additive and idempotent. A rejecting admin is recorded and must differ from
-- the first approver (maker-checker: nobody both approves and rejects).

ALTER TABLE lender_commitments
  ADD COLUMN IF NOT EXISTS proof_rejected_by UUID REFERENCES users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS proof_rejected_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS proof_reject_reason TEXT;

ALTER TABLE lender_payout_releases
  ADD COLUMN IF NOT EXISTS rejected_by UUID REFERENCES users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS rejected_at TIMESTAMPTZ;

ALTER TABLE lender_withdrawal_requests
  ADD COLUMN IF NOT EXISTS rejected_by UUID REFERENCES users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS rejected_at TIMESTAMPTZ;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'lender_commitments_proof_reject_distinct' AND conrelid = 'lender_commitments'::regclass) THEN
    ALTER TABLE lender_commitments
      ADD CONSTRAINT lender_commitments_proof_reject_distinct CHECK (
        proof_rejected_by IS NULL OR proof_first_confirmed_by IS NULL
          OR proof_rejected_by <> proof_first_confirmed_by
      );
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'lender_payout_releases_reject_distinct' AND conrelid = 'lender_payout_releases'::regclass) THEN
    ALTER TABLE lender_payout_releases
      ADD CONSTRAINT lender_payout_releases_reject_distinct CHECK (
        rejected_by IS NULL OR first_approved_by IS NULL OR rejected_by <> first_approved_by
      );
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'lender_withdrawals_reject_distinct' AND conrelid = 'lender_withdrawal_requests'::regclass) THEN
    ALTER TABLE lender_withdrawal_requests
      ADD CONSTRAINT lender_withdrawals_reject_distinct CHECK (
        rejected_by IS NULL OR first_approved_by IS NULL OR rejected_by <> first_approved_by
      );
  END IF;
END $$;
