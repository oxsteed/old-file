-- Runner bond / payout / fairness remainder (D-2680..D-2685).
-- Bond money leg: the profile bond columns become a projection of
-- append-only ledger events (bond_deposited / bond_withdrawn /
-- bond_reserved / bond_released / bond_slashed) written in the same
-- transaction as every projection change. Reservations link cover to
-- exactly one task; a slash needs a request plus a different approver.
-- No live money moves here: deposits, withdrawals, and slashes record
-- external movement with a required reference, like settlement payment.

ALTER TABLE restaurant_runner_cash_ledger_events
  DROP CONSTRAINT IF EXISTS restaurant_runner_cash_ledger_events_event_type_check;
ALTER TABLE restaurant_runner_cash_ledger_events
  ADD CONSTRAINT restaurant_runner_cash_ledger_events_event_type_check
  CHECK (event_type IN ('cash_expected', 'cash_collected', 'cash_remitted',
                        'cash_adjustment', 'fee_earned', 'tip_earned',
                        'fee_adjusted', 'tip_adjusted',
                        'settlement_approved', 'settlement_paid',
                        'settlement_reversed', 'settlement_disputed', 'settlement_voided',
                        'proof_dispute_opened', 'proof_dispute_resolved',
                        'single_manager_exception',
                        'bond_deposited', 'bond_withdrawn', 'bond_reserved',
                        'bond_released', 'bond_slashed'));

CREATE TABLE IF NOT EXISTS restaurant_runner_bond_reservations (
  id BIGSERIAL PRIMARY KEY,
  restaurant_id BIGINT NOT NULL REFERENCES food_restaurants(id) ON DELETE CASCADE,
  location_id BIGINT,
  task_id BIGINT NOT NULL REFERENCES restaurant_runner_tasks(id) ON DELETE CASCADE,
  runner_user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  amount_cents BIGINT NOT NULL CHECK (amount_cents > 0),
  slashed_cents BIGINT NOT NULL DEFAULT 0 CHECK (slashed_cents >= 0),
  currency_code CHAR(3) NOT NULL,
  status VARCHAR(24) NOT NULL DEFAULT 'reserved'
    CHECK (status IN ('reserved', 'released', 'slashed')),
  release_reason TEXT,
  reserved_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  released_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT runner_bond_reservation_slash_bounds
    CHECK (slashed_cents <= amount_cents)
);

-- One live reservation per task: cover can never double-count a job.
CREATE UNIQUE INDEX IF NOT EXISTS idx_runner_bond_reservation_live_task
  ON restaurant_runner_bond_reservations (task_id)
  WHERE status = 'reserved';
CREATE INDEX IF NOT EXISTS idx_runner_bond_reservation_runner
  ON restaurant_runner_bond_reservations (runner_user_id, status, reserved_at DESC);
CREATE INDEX IF NOT EXISTS idx_runner_bond_reservation_store
  ON restaurant_runner_bond_reservations (restaurant_id, status, reserved_at DESC);

CREATE TABLE IF NOT EXISTS restaurant_runner_bond_slash_requests (
  id BIGSERIAL PRIMARY KEY,
  restaurant_id BIGINT NOT NULL REFERENCES food_restaurants(id) ON DELETE CASCADE,
  reservation_id BIGINT NOT NULL REFERENCES restaurant_runner_bond_reservations(id) ON DELETE CASCADE,
  runner_user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  amount_cents BIGINT NOT NULL CHECK (amount_cents > 0),
  currency_code CHAR(3) NOT NULL,
  reason TEXT NOT NULL,
  status VARCHAR(24) NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'approved', 'rejected')),
  requested_by UUID REFERENCES users(id) ON DELETE SET NULL,
  decided_by UUID REFERENCES users(id) ON DELETE SET NULL,
  decision_reason TEXT,
  idempotency_key VARCHAR(200),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  decided_at TIMESTAMPTZ
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_runner_bond_slash_idempotency
  ON restaurant_runner_bond_slash_requests (restaurant_id, idempotency_key)
  WHERE idempotency_key IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_runner_bond_slash_pending
  ON restaurant_runner_bond_slash_requests (restaurant_id, status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_runner_bond_slash_runner
  ON restaurant_runner_bond_slash_requests (runner_user_id, status, created_at DESC);
