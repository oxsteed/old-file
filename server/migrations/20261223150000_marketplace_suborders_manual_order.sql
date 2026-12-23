-- Batch B (2026-12-23): parent/child marketplace suborders.
-- Long-term system: every new marketplace parent order carries one
-- child suborder per seller (plus one seller-less child for legacy
-- catalog lines), with tax/shipping/discount/Bonus/Credit/manual
-- amounts allocated to the cent. Credit holds/captures/refunds are
-- per-suborder allocations against the Credit ledger; a manual
-- outside payment creates a full parent order record that is
-- explicitly NOT guaranteed by OxSteed, with proof fingerprints for
-- duplicate detection. Deletes: the single-seller-only Credit and
-- orderless manual-record assumptions.

CREATE TABLE IF NOT EXISTS marketplace_suborders (
  id BIGSERIAL PRIMARY KEY,
  order_id BIGINT NOT NULL REFERENCES marketplace_orders(id) ON DELETE CASCADE,
  seller_business_id INTEGER REFERENCES businesses(id) ON DELETE SET NULL,
  seller_owner_id UUID REFERENCES users(id) ON DELETE SET NULL,
  status VARCHAR(32) NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending','paid','processing','completed','cancelled','refunded')),
  currency_code CHAR(3) NOT NULL DEFAULT 'USD' CHECK (currency_code ~ '^[A-Z]{3}$'),
  subtotal_cents BIGINT NOT NULL DEFAULT 0 CHECK (subtotal_cents >= 0),
  tax_cents BIGINT NOT NULL DEFAULT 0 CHECK (tax_cents >= 0),
  shipping_cents BIGINT NOT NULL DEFAULT 0 CHECK (shipping_cents >= 0),
  discount_cents BIGINT NOT NULL DEFAULT 0 CHECK (discount_cents >= 0),
  bonus_paid_minor BIGINT NOT NULL DEFAULT 0 CHECK (bonus_paid_minor >= 0),
  credit_paid_minor BIGINT NOT NULL DEFAULT 0 CHECK (credit_paid_minor >= 0),
  manual_paid_minor BIGINT NOT NULL DEFAULT 0 CHECK (manual_paid_minor >= 0),
  total_cents BIGINT NOT NULL DEFAULT 0 CHECK (total_cents >= 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (total_cents = subtotal_cents + tax_cents + shipping_cents - discount_cents),
  CHECK (bonus_paid_minor + credit_paid_minor + manual_paid_minor <= total_cents)
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_marketplace_suborders_order_seller
  ON marketplace_suborders(order_id, seller_business_id)
  WHERE seller_business_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS uq_marketplace_suborders_order_sellerless
  ON marketplace_suborders(order_id) WHERE seller_business_id IS NULL;
CREATE INDEX IF NOT EXISTS idx_marketplace_suborders_seller
  ON marketplace_suborders(seller_business_id, status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_marketplace_suborders_order
  ON marketplace_suborders(order_id);

ALTER TABLE marketplace_order_items
  ADD COLUMN IF NOT EXISTS suborder_id BIGINT
    REFERENCES marketplace_suborders(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS idx_marketplace_order_items_suborder
  ON marketplace_order_items(suborder_id);

CREATE TABLE IF NOT EXISTS marketplace_credit_allocations (
  id BIGSERIAL PRIMARY KEY,
  order_id BIGINT NOT NULL REFERENCES marketplace_orders(id) ON DELETE CASCADE,
  suborder_id BIGINT NOT NULL REFERENCES marketplace_suborders(id) ON DELETE CASCADE,
  seller_business_id INTEGER NOT NULL REFERENCES businesses(id) ON DELETE RESTRICT,
  amount_minor BIGINT NOT NULL CHECK (amount_minor > 0),
  refunded_minor BIGINT NOT NULL DEFAULT 0
    CHECK (refunded_minor >= 0 AND refunded_minor <= amount_minor),
  status VARCHAR(32) NOT NULL DEFAULT 'hold_pending'
    CHECK (status IN ('hold_pending','held','captured','released','partially_refunded','refunded')),
  hold_id UUID REFERENCES oxsteed_credit_holds(id) ON DELETE SET NULL,
  purchase_transaction_id UUID REFERENCES oxsteed_credit_transactions(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (order_id, suborder_id)
);
CREATE INDEX IF NOT EXISTS idx_marketplace_credit_allocations_order
  ON marketplace_credit_allocations(order_id, status);

CREATE TABLE IF NOT EXISTS marketplace_manual_payments (
  id BIGSERIAL PRIMARY KEY,
  payment_request_id BIGINT NOT NULL UNIQUE
    REFERENCES main_app_payment_requests(id) ON DELETE CASCADE,
  order_id BIGINT NOT NULL UNIQUE REFERENCES marketplace_orders(id) ON DELETE CASCADE,
  payer_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  payee_id UUID REFERENCES users(id) ON DELETE SET NULL,
  provider VARCHAR(40),
  amount_minor BIGINT NOT NULL CHECK (amount_minor > 0),
  currency_code CHAR(3) NOT NULL DEFAULT 'USD' CHECK (currency_code ~ '^[A-Z]{3}$'),
  -- An outside payment is recorded, never held or guaranteed.
  guarantee_status VARCHAR(32) NOT NULL DEFAULT 'not_guaranteed'
    CHECK (guarantee_status = 'not_guaranteed'),
  status VARCHAR(32) NOT NULL DEFAULT 'pending_confirmation'
    CHECK (status IN ('pending_confirmation','confirmed','cancelled','expired')),
  proof_fingerprint CHAR(64),
  confirmation_fingerprint CHAR(64),
  confirmed_by_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  confirmed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
-- Duplicate proof: the same proof link, or the same confirmation
-- reference for the same payer/payee/provider/amount, can back only
-- one live-or-confirmed manual order. Cancelled/expired records free
-- the fingerprint so a genuine retry after cancellation can proceed.
CREATE UNIQUE INDEX IF NOT EXISTS uq_marketplace_manual_proof_live
  ON marketplace_manual_payments(proof_fingerprint)
  WHERE proof_fingerprint IS NOT NULL
    AND status IN ('pending_confirmation','confirmed');
CREATE UNIQUE INDEX IF NOT EXISTS uq_marketplace_manual_confirmation_live
  ON marketplace_manual_payments(confirmation_fingerprint)
  WHERE confirmation_fingerprint IS NOT NULL
    AND status IN ('pending_confirmation','confirmed');

-- Parent status is authoritative; children follow it in the same
-- transaction whichever path moved the parent (webhook, cancel,
-- expiry, refund, admin), so no caller can strand a child state.
CREATE OR REPLACE FUNCTION sync_marketplace_suborders_status()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF OLD.status IS DISTINCT FROM NEW.status THEN
    UPDATE marketplace_suborders
       SET status = NEW.status, updated_at = NOW()
     WHERE order_id = NEW.id AND status IS DISTINCT FROM NEW.status;
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS marketplace_suborders_status_sync ON marketplace_orders;
CREATE TRIGGER marketplace_suborders_status_sync
  AFTER UPDATE OF status ON marketplace_orders
  FOR EACH ROW EXECUTE FUNCTION sync_marketplace_suborders_status();
