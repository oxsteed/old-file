-- Credit cashback bonus tender (slice D, 2026-12-15).
-- Additive only. Money fails closed:
--   * food_card_payment_intents gains the server quote binding for
--     bonus tender: amount_cents stays the amount actually charged
--     to the card (gross total minus bonus), gross_amount_cents is
--     the order total the intent was minted for, bonus_paid_minor
--     is the Bonus Credit reserved (spent) at intent creation
--     against reference food_card_intent/<restaurant>:<key>, rebound
--     to food_order/<id> when the order is created. An abandoned
--     intent's bonus is restored by the tender sweep; the columns
--     are NULL on legacy intents that never carried tender.
ALTER TABLE food_card_payment_intents
  ADD COLUMN IF NOT EXISTS gross_amount_cents BIGINT
    CHECK (gross_amount_cents IS NULL OR gross_amount_cents >= 0),
  ADD COLUMN IF NOT EXISTS bonus_paid_minor BIGINT
    CHECK (bonus_paid_minor IS NULL OR bonus_paid_minor >= 0),
  ADD COLUMN IF NOT EXISTS bonus_spend_reference VARCHAR(200);

-- Tender reconciliation sweeps: stale card intents holding reserved
-- bonus, cancelled jobs and abandoned pay_now orders whose bonus
-- restore never ran, paid food orders still missing their Stripe
-- top-up stamp. Partial indexes keep the scans bounded.
CREATE INDEX IF NOT EXISTS idx_food_card_intents_bonus_sweep
  ON food_card_payment_intents (created_at)
  WHERE bonus_paid_minor IS NOT NULL AND bonus_paid_minor > 0 AND status = 'created';
CREATE INDEX IF NOT EXISTS idx_food_orders_bonus_tender_sweep
  ON food_orders (created_at)
  WHERE bonus_paid_minor IS NOT NULL AND bonus_paid_minor > 0;
CREATE INDEX IF NOT EXISTS idx_jobs_bonus_tender_sweep
  ON jobs (updated_at)
  WHERE bonus_paid_minor IS NOT NULL AND bonus_paid_minor > 0;
CREATE INDEX IF NOT EXISTS idx_marketplace_orders_bonus_tender_sweep
  ON marketplace_orders (created_at)
  WHERE bonus_paid_minor IS NOT NULL AND bonus_paid_minor > 0;
