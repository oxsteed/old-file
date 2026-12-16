-- Credit cashback food + retail verticals (slice C, 2026-12-15).
-- Additive only. Money fails closed and commission is never invented:
--   * food_orders.platform_fee_cents is the platform application fee
--     actually charged on the order's card PaymentIntent (stamped at
--     order creation from the verified intent), 0 for modes that
--     charge no platform fee, NULL for legacy orders whose fee is
--     unknown. NULL and 0 both earn zero platform bonus with reason
--     no_platform_commission; a merchant-funded boost may still issue.
--   * marketplace_orders.platform_fee_cents is stamped 0 at checkout:
--     the retail PaymentIntent charges no application fee today, so
--     platform cashback is honestly zero until a real commission
--     exists. Legacy orders stay NULL (unknown), never backfilled
--     with an invented fee.
--   * marketplace_orders.currency_code backfills from the order's
--     latest transaction currency (the currency actually charged).
--   * bonus_paid_minor / bonus_spend_reference on both order tables
--     for the tender slice (slice D), mirroring jobs: the portion
--     paid with Bonus Credit never earns bonus, and refund clawback
--     restores spent bonus against reference food_order/<id> or
--     marketplace_order/<id>. NULL means no bonus tender was used.
ALTER TABLE food_orders
  ADD COLUMN IF NOT EXISTS platform_fee_cents BIGINT
    CHECK (platform_fee_cents IS NULL OR platform_fee_cents >= 0),
  ADD COLUMN IF NOT EXISTS bonus_paid_minor BIGINT
    CHECK (bonus_paid_minor IS NULL OR bonus_paid_minor >= 0),
  ADD COLUMN IF NOT EXISTS bonus_spend_reference VARCHAR(200);

ALTER TABLE marketplace_orders
  ADD COLUMN IF NOT EXISTS platform_fee_cents BIGINT
    CHECK (platform_fee_cents IS NULL OR platform_fee_cents >= 0),
  ADD COLUMN IF NOT EXISTS currency_code CHAR(3)
    CHECK (currency_code IS NULL OR currency_code ~ '^[A-Z]{3}$'),
  ADD COLUMN IF NOT EXISTS bonus_paid_minor BIGINT
    CHECK (bonus_paid_minor IS NULL OR bonus_paid_minor >= 0),
  ADD COLUMN IF NOT EXISTS bonus_spend_reference VARCHAR(200);

UPDATE marketplace_orders mo
   SET currency_code = UPPER(mt.currency)
  FROM (
    SELECT DISTINCT ON (order_id) order_id, currency
      FROM marketplace_transactions
     WHERE currency ~* '^[A-Z]{3}$'
     ORDER BY order_id, created_at DESC, id DESC
  ) mt
 WHERE mt.order_id = mo.id
   AND mo.currency_code IS NULL;

-- Earn reconciliation sweeps: recent completed food orders and recent
-- paid marketplace orders without an earn event. Partial indexes keep
-- the sweep scans bounded as the order tables grow.
CREATE INDEX IF NOT EXISTS idx_food_orders_completed_cashback_sweep
  ON food_orders (completed_at)
  WHERE status = 'completed' AND completed_at IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_marketplace_orders_paid_cashback_sweep
  ON marketplace_orders (completed_at)
  WHERE status IN ('paid', 'processing', 'completed') AND completed_at IS NOT NULL;
