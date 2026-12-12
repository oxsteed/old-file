-- G2R-B1 (D-2007): the household-delegate spending approval gate.
--
-- household_spending_approvals existed as a record only: nothing read
-- it on any spend path, and no threshold existed anywhere, so a
-- book-scope delegate could book at any amount without the owner ever
-- approving. The owner now sets an optional per-delegation threshold
-- (NULL means no gate, behavior unchanged). A delegate booking above
-- the threshold needs a recorded owner approval; the approval is
-- consumed by exactly one booking so it cannot be replayed.
-- Additive and idempotent; no money moves in this migration.
ALTER TABLE household_delegations
  ADD COLUMN IF NOT EXISTS spending_threshold_cents INTEGER,
  ADD COLUMN IF NOT EXISTS spending_threshold_currency VARCHAR(10);

ALTER TABLE household_spending_approvals
  ADD COLUMN IF NOT EXISTS consumed_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS consumed_booking_id UUID
    REFERENCES booking_requests(id) ON DELETE SET NULL;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'household_delegations_spending_threshold_check'
      AND conrelid = 'household_delegations'::regclass
  ) THEN
    ALTER TABLE household_delegations
      ADD CONSTRAINT household_delegations_spending_threshold_check
      CHECK (spending_threshold_cents IS NULL OR spending_threshold_cents >= 0);
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_household_spending_pending
  ON household_spending_approvals (delegation_id, status, created_at DESC);
