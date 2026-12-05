-- Group 19 slice 1 (G19-A1): outbound webhook dispatcher foundation.
--
-- The delivery_log schema from migration 227 already holds the delivery
-- lifecycle (attempt_number, next_retry_at, http_status_code,
-- response_body, error_message, completed_at), so no lifecycle columns are
-- added. Two things are missing:
--   1. is_test: the owner test-send endpoint (businessWebhookDispatcher
--      .enqueueTestDelivery) must be able to mark a row as a synthetic test
--      delivery so delivery history (slice 3) can tell it apart from real
--      event deliveries.
--   2. A due-rows index: the retry worker scans for completed_at IS NULL
--      AND next_retry_at <= NOW() every 2 minutes; without an index that
--      scan grows with the log. The partial index covers exactly that
--      predicate.
-- Additive and idempotent only; no existing column or constraint changes.

ALTER TABLE IF EXISTS webhook_delivery_log
  ADD COLUMN IF NOT EXISTS is_test BOOLEAN NOT NULL DEFAULT FALSE;

CREATE INDEX IF NOT EXISTS idx_webhook_delivery_log_due
  ON webhook_delivery_log (next_retry_at)
  WHERE completed_at IS NULL;
