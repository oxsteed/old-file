-- G8-15 (2026-12-12 fix loop): proactive late-order alert claim stamp.
-- Additive only; the sweeper claims an order by stamping late_alerted_at
-- so managers are alerted once when an order crosses its promised time.
ALTER TABLE food_orders ADD COLUMN IF NOT EXISTS late_alerted_at TIMESTAMPTZ;

CREATE INDEX IF NOT EXISTS idx_food_orders_late_alert_pending
  ON food_orders (promised_at)
  WHERE late_alerted_at IS NULL AND status IN ('received','accepted','preparing');
