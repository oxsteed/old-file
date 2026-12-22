-- D-2580..D-2582: promo lifecycle remainder on the shared ledger.
-- Partial refunds and lost disputes pro-rate the funded discount
-- instead of keeping it whole until a full refund; an opened dispute
-- holds the disputed share and a won dispute reinstates it; a manual
-- payment proof at marketplace checkout reserves the promo while the
-- proof is pending. promo_redemptions stays the one ledger:
-- final_reversed_cents is value permanently returned (refund or lost
-- dispute), held_reversed_cents is the provisional dispute hold, and
-- reversed_cents is the effective reversal (the greater of the two),
-- so every net reader subtracts reversed_cents exactly once.
-- promo_redemption_adjustments is the append-only audit trail: one
-- row per idempotent adjustment, never updated or deleted.
-- No backfill: historical partial refunds were never recorded against
-- redemptions, and inventing adjustments would fabricate funding
-- evidence. Existing rows start at zero reversed, which is exactly
-- what the old all-or-nothing reversal recorded.
ALTER TABLE promo_redemptions
  ADD COLUMN IF NOT EXISTS reversed_cents BIGINT NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS final_reversed_cents BIGINT NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS held_reversed_cents BIGINT NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS dispute_state TEXT,
  ADD COLUMN IF NOT EXISTS last_adjustment_at TIMESTAMPTZ;

DO $$ BEGIN
  ALTER TABLE promo_redemptions ADD CONSTRAINT promo_redemptions_reversed_bounds_check
    CHECK (reversed_cents >= 0 AND reversed_cents <= discount_cents
       AND final_reversed_cents >= 0 AND final_reversed_cents <= discount_cents
       AND held_reversed_cents >= 0 AND held_reversed_cents <= discount_cents
       AND reversed_cents = GREATEST(final_reversed_cents, held_reversed_cents)) NOT VALID;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  ALTER TABLE promo_redemptions ADD CONSTRAINT promo_redemptions_dispute_state_check
    CHECK (dispute_state IS NULL OR dispute_state IN ('held', 'lost', 'won')) NOT VALID;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  ALTER TABLE promo_redemptions ADD CONSTRAINT promo_redemptions_full_reversal_check
    CHECK (status <> 'reversed' OR final_reversed_cents = discount_cents) NOT VALID;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

CREATE TABLE IF NOT EXISTS promo_redemption_adjustments (
  id BIGSERIAL PRIMARY KEY,
  redemption_id BIGINT NOT NULL REFERENCES promo_redemptions(id) ON DELETE RESTRICT,
  kind TEXT NOT NULL CHECK (kind IN (
    'refund', 'dispute_hold', 'dispute_lost', 'dispute_reinstate',
    'full_reversal', 'manual_proof_reserve', 'manual_proof_redeem',
    'manual_proof_release')),
  -- Signed change to effective reversed_cents (negative on reinstate).
  amount_cents BIGINT NOT NULL,
  cumulative_reversed_cents BIGINT NOT NULL CHECK (cumulative_reversed_cents >= 0),
  final_reversed_cents BIGINT NOT NULL CHECK (final_reversed_cents >= 0),
  held_reversed_cents BIGINT NOT NULL CHECK (held_reversed_cents >= 0),
  -- The value-return basis the pro-rating used, when one exists.
  cumulative_value_cents BIGINT,
  original_value_cents BIGINT,
  currency_code CHAR(3) NOT NULL CHECK (currency_code ~ '^[A-Z]{3}$'),
  reason TEXT,
  source_reference TEXT,
  actor_user_id UUID,
  idempotency_key TEXT NOT NULL UNIQUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK ((cumulative_value_cents IS NULL) = (original_value_cents IS NULL)),
  CHECK (original_value_cents IS NULL OR original_value_cents > 0),
  CHECK (cumulative_value_cents IS NULL OR cumulative_value_cents >= 0)
);
CREATE INDEX IF NOT EXISTS promo_redemption_adjustments_redemption
  ON promo_redemption_adjustments (redemption_id, created_at DESC);
CREATE INDEX IF NOT EXISTS promo_redemption_adjustments_created
  ON promo_redemption_adjustments (created_at DESC);
CREATE INDEX IF NOT EXISTS promo_redemptions_partially_reversed
  ON promo_redemptions (status) WHERE reversed_cents > 0 AND status <> 'reversed';

CREATE OR REPLACE FUNCTION promo_redemption_adjustments_append_only()
RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'promo_redemption_adjustments is append-only';
END;
$$ LANGUAGE plpgsql;
DROP TRIGGER IF EXISTS promo_redemption_adjustments_no_update
  ON promo_redemption_adjustments;
CREATE TRIGGER promo_redemption_adjustments_no_update
  BEFORE UPDATE OR DELETE ON promo_redemption_adjustments
  FOR EACH ROW EXECUTE FUNCTION promo_redemption_adjustments_append_only();
