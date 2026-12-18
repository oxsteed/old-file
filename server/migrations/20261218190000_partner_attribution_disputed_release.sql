-- Partner existing-customer attribution + disputed-commission admin
-- release (approved 2026-12-17, PART-A1/PART-A2; D-2319..D-2324).
--
-- Long-term system: one attribution ledger for every partner touch
-- (signup and existing customer) and one recorded admin decision for
-- every fraud-screened commission. Deletes: signup-only attribution
-- (an existing customer who arrived through a partner link was never
-- recorded) and 'disputed' as a dead-end status with no exit.
--
-- source_kind labels how the attribution was earned; existing rows
-- are signup attributions by construction. The checkout resolver
-- reads both kinds inside the same 90-day window (D-2212).
ALTER TABLE affiliate_referral_attributions
  ADD COLUMN IF NOT EXISTS source_kind VARCHAR(20) NOT NULL DEFAULT 'signup';

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conname = 'affiliate_referral_attributions_source_kind_check'
       AND conrelid = 'affiliate_referral_attributions'::regclass
  ) THEN
    ALTER TABLE affiliate_referral_attributions
      ADD CONSTRAINT affiliate_referral_attributions_source_kind_check
      CHECK (source_kind IN ('signup', 'existing_customer'));
  END IF;
END $$;

-- The admin decision on a disputed commission is stored on the row it
-- decides, in the same transaction as the status change: 'released'
-- returns the row to 'confirmed' (claimable through the normal payout
-- claim, never paid directly by the decision) and records the
-- clearance so the claim fraud screen does not re-block a row an
-- admin already cleared; 'voided' is terminal. A disputed row has
-- payout_id NULL and was never counted in program totals, so neither
-- decision adjusts totals.
ALTER TABLE affiliate_commissions
  ADD COLUMN IF NOT EXISTS disputed_decision VARCHAR(20),
  ADD COLUMN IF NOT EXISTS disputed_decided_by UUID REFERENCES users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS disputed_decided_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS disputed_decision_note VARCHAR(500);

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conname = 'affiliate_commissions_disputed_decision_check'
       AND conrelid = 'affiliate_commissions'::regclass
  ) THEN
    ALTER TABLE affiliate_commissions
      ADD CONSTRAINT affiliate_commissions_disputed_decision_check
      CHECK (disputed_decision IS NULL OR disputed_decision IN ('released', 'voided'));
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_affiliate_commissions_disputed
  ON affiliate_commissions(created_at DESC)
  WHERE status = 'disputed';
