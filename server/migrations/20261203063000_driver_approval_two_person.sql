-- D-1 / D-2 (open build list audit): two-person control on driver approval
-- and on payout amount changes after approval.
--
-- D-1: a driver profile becomes approved only after a first operator records
-- the approval request and a second, distinct operator confirms it. The two
-- stamps are recorded on the profile so the rule is enforceable and auditable.
-- Profiles approved before this migration keep approved = TRUE with NULL
-- stamps (no approver is invented for them).
--
-- D-2: adjusting an already-approved payout amount sends it back to accrued so
-- a different operator must re-approve the new amount. The adjustment row
-- records that the approval was reset and who had approved the old amount.
BEGIN;

ALTER TABLE delivery_driver_profiles
  ADD COLUMN IF NOT EXISTS approval_requested_by_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS approval_requested_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS approved_by_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS approved_at TIMESTAMPTZ;

ALTER TABLE delivery_payout_adjustments
  ADD COLUMN IF NOT EXISTS reset_approval BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS previous_approved_by_user_id UUID REFERENCES users(id) ON DELETE SET NULL;

COMMIT;
