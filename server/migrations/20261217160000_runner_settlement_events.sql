-- Runner Phase 0 (D-2297): append-only settlement event guard.
-- Every settlement mutation records one immutable event in the same
-- transaction: previous/new status and cash figures, actor, reference.
-- Omitted cash fields preserve recorded values (never zero); this table is
-- the bridge audit trail until the Phase 2 append-only cash ledger.

CREATE TABLE IF NOT EXISTS restaurant_runner_settlement_events (
  id BIGSERIAL PRIMARY KEY,
  restaurant_id BIGINT NOT NULL REFERENCES food_restaurants(id) ON DELETE CASCADE,
  settlement_id BIGINT REFERENCES restaurant_runner_settlements(id) ON DELETE SET NULL,
  task_id BIGINT REFERENCES restaurant_runner_tasks(id) ON DELETE SET NULL,
  runner_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  actor_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  event_type VARCHAR(40) NOT NULL
    CHECK (event_type IN ('created', 'status_changed', 'cash_reported', 'remittance_recorded', 'updated')),
  previous_status VARCHAR(24),
  new_status VARCHAR(24) NOT NULL,
  cash_collected_cents INTEGER NOT NULL DEFAULT 0 CHECK (cash_collected_cents >= 0),
  cash_remitted_cents INTEGER NOT NULL DEFAULT 0 CHECK (cash_remitted_cents >= 0),
  delivery_fee_cents INTEGER NOT NULL DEFAULT 0 CHECK (delivery_fee_cents >= 0),
  tip_cents INTEGER NOT NULL DEFAULT 0 CHECK (tip_cents >= 0),
  payment_reference VARCHAR(200),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_runner_settlement_events_settlement
  ON restaurant_runner_settlement_events (settlement_id, created_at ASC);
CREATE INDEX IF NOT EXISTS idx_runner_settlement_events_restaurant
  ON restaurant_runner_settlement_events (restaurant_id, created_at DESC);

-- Append-only: block UPDATE/DELETE at the database, not just in code.
CREATE OR REPLACE FUNCTION forbid_runner_settlement_event_mutation()
RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'restaurant_runner_settlement_events is append-only';
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_runner_settlement_events_append_only
  ON restaurant_runner_settlement_events;
CREATE TRIGGER trg_runner_settlement_events_append_only
  BEFORE UPDATE OR DELETE ON restaurant_runner_settlement_events
  FOR EACH ROW EXECUTE FUNCTION forbid_runner_settlement_event_mutation();
