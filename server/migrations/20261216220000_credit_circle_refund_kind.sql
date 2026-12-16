-- Fix round 6 (PR #1042): savings circle close refunds current-cycle
-- contributions instead of trapping them in escrow when a cycle
-- defaults. Refund entries need their own kind; the unique
-- (circle, cycle, member, kind) index already bounds them to one
-- refund per member per cycle. Additive and idempotent.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conname = 'credit_savings_circle_entries_kind_check'
       AND conrelid = 'credit_savings_circle_entries'::regclass
  ) THEN
    ALTER TABLE credit_savings_circle_entries
      DROP CONSTRAINT credit_savings_circle_entries_kind_check;
  END IF;
  ALTER TABLE credit_savings_circle_entries
    ADD CONSTRAINT credit_savings_circle_entries_kind_check
    CHECK (kind IN ('contribution', 'payout', 'refund'));
END $$;
