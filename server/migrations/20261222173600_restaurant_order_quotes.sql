-- Persisted restaurant order quotes (merchant host truth, 2026-12-22).
-- Long-term system: a server quote is a durable, expiring snapshot, not
-- an ephemeral response the client re-prices from. Card PaymentIntents
-- bind to exactly one quote and take their amount from it, so a paid
-- intent always names the cart, total, and restaurant it paid for and
-- order creation consumes that same quote. That deletes the
-- client-amount intent and the paid-but-no-order blind spot where a
-- succeeded charge had no server record of what it was for.
-- Additive only; money fails closed when the quote is missing,
-- expired before payment started, or bound to another customer.
CREATE TABLE IF NOT EXISTS food_order_quotes (
  id UUID PRIMARY KEY,
  restaurant_id BIGINT NOT NULL REFERENCES food_restaurants(id) ON DELETE CASCADE,
  location_id BIGINT REFERENCES restaurant_locations(id) ON DELETE SET NULL,
  customer_id UUID REFERENCES users(id) ON DELETE SET NULL,
  payment_mode VARCHAR(40) NOT NULL,
  fulfillment_type VARCHAR(24) NOT NULL,
  order_source VARCHAR(24) NOT NULL,
  total_cents BIGINT NOT NULL CHECK (total_cents >= 0),
  currency_code VARCHAR(3) NOT NULL,
  request_fingerprint VARCHAR(64) NOT NULL,
  snapshot JSONB NOT NULL DEFAULT '{}'::jsonb,
  status VARCHAR(24) NOT NULL DEFAULT 'active'
    CHECK (status IN ('active', 'payment_started', 'consumed', 'expired')),
  payment_intent_id VARCHAR(255),
  consumed_order_id BIGINT REFERENCES food_orders(id) ON DELETE SET NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  consumed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_food_order_quotes_restaurant_created
  ON food_order_quotes (restaurant_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_food_order_quotes_customer_created
  ON food_order_quotes (customer_id, created_at DESC)
  WHERE customer_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_food_order_quotes_open_expiry
  ON food_order_quotes (expires_at)
  WHERE status IN ('active', 'payment_started');
CREATE UNIQUE INDEX IF NOT EXISTS uq_food_order_quotes_payment_intent
  ON food_order_quotes (payment_intent_id)
  WHERE payment_intent_id IS NOT NULL;

ALTER TABLE food_card_payment_intents
  ADD COLUMN IF NOT EXISTS quote_id UUID;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conname = 'food_card_payment_intents_quote_fk'
       AND conrelid = 'food_card_payment_intents'::regclass
  ) THEN
    ALTER TABLE food_card_payment_intents
      ADD CONSTRAINT food_card_payment_intents_quote_fk
      FOREIGN KEY (quote_id) REFERENCES food_order_quotes(id) ON DELETE SET NULL;
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_food_card_payment_intents_quote
  ON food_card_payment_intents (quote_id)
  WHERE quote_id IS NOT NULL;
