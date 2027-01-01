-- Durable, non-secret attempt identity prevents retry from reviving a
-- definitively cancelled provider intent or creating a second uncertain one.
ALTER TABLE marketplace_orders ADD COLUMN IF NOT EXISTS checkout_tender_request_hash CHAR(64);
CREATE TABLE IF NOT EXISTS marketplace_checkout_attempts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  cart_id UUID NOT NULL,
  customer_id UUID NOT NULL,
  terms_hash CHAR(64) NOT NULL CHECK(terms_hash ~ '^[a-f0-9]{64}$'),
  status TEXT NOT NULL DEFAULT 'reserved' CHECK(status IN ('reserved','intent_created','bound','cancelled','reconcile_required')),
  provider_payment_intent_id TEXT UNIQUE,
  order_id BIGINT UNIQUE REFERENCES marketplace_orders(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE UNIQUE INDEX IF NOT EXISTS marketplace_checkout_once_unresolved
 ON marketplace_checkout_attempts(cart_id)
 WHERE status IN ('reserved','intent_created','reconcile_required');
CREATE INDEX IF NOT EXISTS marketplace_checkout_attempt_customer
 ON marketplace_checkout_attempts(customer_id,cart_id,created_at DESC);
