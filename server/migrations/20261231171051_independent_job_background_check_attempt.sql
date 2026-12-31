-- The irreversible provider invitation must be preceded by a committed
-- once-per-offer reservation. Uncertain failures need reconciliation.
CREATE TABLE IF NOT EXISTS career_background_check_attempts (
  offer_id BIGINT PRIMARY KEY REFERENCES career_offers(id) ON DELETE CASCADE,
  attempt_id UUID NOT NULL UNIQUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
