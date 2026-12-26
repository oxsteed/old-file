-- Station consent + selected-station workspace lifecycle
-- (2026-12-22). Additive only.
-- Transaction-bound ratings: one rating row per station cash
-- transaction, created only by that transaction's customer; the
-- station aggregate moves only when this row is inserted.
CREATE TABLE IF NOT EXISTS credit_station_ratings (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  transaction_id UUID NOT NULL UNIQUE
    REFERENCES credit_station_transactions(id) ON DELETE RESTRICT,
  station_id UUID NOT NULL REFERENCES credit_stations(id) ON DELETE RESTRICT,
  customer_user_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  rating INTEGER NOT NULL CHECK (rating >= 1 AND rating <= 5),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_station_ratings_station
  ON credit_station_ratings(station_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_station_ratings_customer
  ON credit_station_ratings(customer_user_id, created_at DESC);

-- Complaint and open-session workspace reads.
CREATE INDEX IF NOT EXISTS idx_station_complaints_station
  ON credit_station_complaints(station_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_station_complaints_transaction
  ON credit_station_complaints(transaction_id, category)
  WHERE status = 'open';
CREATE INDEX IF NOT EXISTS idx_station_sessions_open
  ON credit_station_sessions(station_id, kind, expires_at)
  WHERE status = 'open';
