-- Driver MED-3 (D-2288): voiding a driver payout recorded only the
-- status flip and updated_at, so the weekly report (which buckets
-- payouts by created_at week) could never show a payout voided in a
-- later week than it accrued, and nobody could tell who voided it or
-- why. The void path now stamps voided_at / voided_by_user_id /
-- void_reason, and the weekly report includes payouts voided in the
-- report week.
--
-- No backfill: for rows voided before this migration, updated_at is
-- not provably the void time (the note could be edited afterwards),
-- so voided_at stays NULL and the report treats those rows honestly
-- (they still appear in their created_at week bucket, never in a
-- guessed void week). No money moves here.

ALTER TABLE delivery_driver_payouts
  ADD COLUMN IF NOT EXISTS voided_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS voided_by_user_id UUID,
  ADD COLUMN IF NOT EXISTS void_reason TEXT;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conname = 'delivery_driver_payouts_voided_by_fk'
       AND conrelid = 'delivery_driver_payouts'::regclass
  ) THEN
    ALTER TABLE delivery_driver_payouts
      ADD CONSTRAINT delivery_driver_payouts_voided_by_fk
      FOREIGN KEY (voided_by_user_id) REFERENCES users(id) ON DELETE SET NULL;
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_delivery_driver_payouts_driver_voided
  ON delivery_driver_payouts (driver_user_id, voided_at DESC)
  WHERE voided_at IS NOT NULL;
