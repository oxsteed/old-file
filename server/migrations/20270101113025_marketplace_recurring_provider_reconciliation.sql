-- Evidence only: existing provider subscriptions are never synthesized or
-- associated with a purchase by guessing. This migration creates no charge,
-- payable, recurring entitlement, seller payout, or historical backfill.
CREATE TABLE marketplace_api_recurring_reconciliations (
  subscription_row_id BIGINT PRIMARY KEY REFERENCES api_product_subscriptions(id) ON DELETE CASCADE,
  order_item_id BIGINT NOT NULL UNIQUE REFERENCES marketplace_order_items(id) ON DELETE CASCADE,
  binding_digest TEXT NOT NULL CHECK(binding_digest ~ '^[0-9a-f]{64}$'),
  state TEXT NOT NULL CHECK(state IN ('review_required','paid_current','awaiting_payment','ending','cancelled','refunded')),
  period_start TIMESTAMPTZ,
  period_end TIMESTAMPTZ,
  invoice_digest TEXT CHECK(invoice_digest IS NULL OR invoice_digest ~ '^[0-9a-f]{64}$'),
  refreshed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK(period_end IS NULL OR period_start IS NULL OR period_end>period_start)
);
CREATE INDEX marketplace_api_recurring_invoice_digest ON marketplace_api_recurring_reconciliations(invoice_digest) WHERE invoice_digest IS NOT NULL;
CREATE TABLE marketplace_api_recurring_events (
  event_digest TEXT PRIMARY KEY CHECK(event_digest ~ '^[0-9a-f]{64}$'),
  subscription_row_id BIGINT NOT NULL REFERENCES marketplace_api_recurring_reconciliations(subscription_row_id) ON DELETE CASCADE,
  event_type TEXT NOT NULL,
  recorded_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
