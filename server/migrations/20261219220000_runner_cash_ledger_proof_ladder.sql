-- Runner Phase 2 checkpoint (D-2356..D-2360): append-only cash ledger
-- and proof ladder. Settlement rows stay the workflow state; every money
-- fact also lands here in the same transaction and balances derive from
-- these events, never from a balance column. Corrections and paid
-- reversals are new events; history is never rewritten. Proof codes are
-- stored hashed only. Backfill mirrors existing settlements once, keyed
-- idempotently so a replay cannot double-count.

CREATE TABLE IF NOT EXISTS restaurant_runner_cash_ledger_events (
  id BIGSERIAL PRIMARY KEY,
  restaurant_id BIGINT NOT NULL REFERENCES food_restaurants(id) ON DELETE CASCADE,
  location_id BIGINT,
  settlement_id BIGINT REFERENCES restaurant_runner_settlements(id) ON DELETE SET NULL,
  task_id BIGINT REFERENCES restaurant_runner_tasks(id) ON DELETE SET NULL,
  food_order_id BIGINT REFERENCES food_orders(id) ON DELETE SET NULL,
  runner_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  actor_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  event_type VARCHAR(40) NOT NULL
    CHECK (event_type IN ('cash_expected', 'cash_collected', 'cash_remitted',
                          'cash_adjustment', 'fee_earned', 'tip_earned',
                          'fee_adjusted', 'tip_adjusted',
                          'settlement_approved', 'settlement_paid',
                          'settlement_reversed', 'settlement_disputed', 'settlement_voided',
                          'proof_dispute_opened', 'proof_dispute_resolved',
                          'single_manager_exception')),
  amount_cents BIGINT NOT NULL,
  currency_code VARCHAR(3) NOT NULL,
  reference VARCHAR(200),
  reason TEXT,
  corrects_event_id BIGINT REFERENCES restaurant_runner_cash_ledger_events(id) ON DELETE SET NULL,
  idempotency_key VARCHAR(200),
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_runner_cash_ledger_idempotency
  ON restaurant_runner_cash_ledger_events (restaurant_id, idempotency_key)
  WHERE idempotency_key IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_runner_cash_ledger_runner
  ON restaurant_runner_cash_ledger_events (restaurant_id, runner_user_id, currency_code, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_runner_cash_ledger_settlement
  ON restaurant_runner_cash_ledger_events (settlement_id, created_at ASC);
CREATE INDEX IF NOT EXISTS idx_runner_cash_ledger_task
  ON restaurant_runner_cash_ledger_events (task_id, created_at ASC);

CREATE OR REPLACE FUNCTION forbid_runner_cash_ledger_mutation()
RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'restaurant_runner_cash_ledger_events is append-only';
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_runner_cash_ledger_append_only
  ON restaurant_runner_cash_ledger_events;
CREATE TRIGGER trg_runner_cash_ledger_append_only
  BEFORE UPDATE OR DELETE ON restaurant_runner_cash_ledger_events
  FOR EACH ROW EXECUTE FUNCTION forbid_runner_cash_ledger_mutation();

-- Proof ladder: recipient/artifact facts and dispute state on the proof.
-- The dispute audit trail itself is ledger events; this is current state.
ALTER TABLE restaurant_runner_proofs
  ADD COLUMN IF NOT EXISTS recipient_name VARCHAR(200),
  ADD COLUMN IF NOT EXISTS artifact_reference VARCHAR(500),
  ADD COLUMN IF NOT EXISTS artifact_hash VARCHAR(128),
  ADD COLUMN IF NOT EXISTS dispute_state VARCHAR(16) NOT NULL DEFAULT 'none'
    CHECK (dispute_state IN ('none', 'open', 'resolved')),
  ADD COLUMN IF NOT EXISTS dispute_reason TEXT,
  ADD COLUMN IF NOT EXISTS disputed_by UUID REFERENCES users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS disputed_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS dispute_resolved_by UUID REFERENCES users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS dispute_resolved_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS dispute_resolution TEXT;

CREATE INDEX IF NOT EXISTS idx_runner_proofs_dispute_open
  ON restaurant_runner_proofs (restaurant_id, dispute_state, created_at DESC);

-- Customer one-time code: hash only, expiry, attempt budget, single use.
ALTER TABLE restaurant_runner_tasks
  ADD COLUMN IF NOT EXISTS proof_code_hash VARCHAR(128),
  ADD COLUMN IF NOT EXISTS proof_code_expires_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS proof_code_attempts INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS proof_code_issued_by UUID REFERENCES users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS proof_code_issued_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS proof_code_verified_at TIMESTAMPTZ;

-- Settlement correction/reversal/exception state (history in ledger).
ALTER TABLE restaurant_runner_settlements
  ADD COLUMN IF NOT EXISTS paid_by UUID REFERENCES users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS single_manager_exception BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS exception_reason TEXT,
  ADD COLUMN IF NOT EXISTS reversed_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS reversed_by UUID REFERENCES users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS reversal_reason TEXT;

-- Backfill: one idempotent event per existing money fact. Currency comes
-- from the order, else the restaurant; never invented per row.
INSERT INTO restaurant_runner_cash_ledger_events
  (restaurant_id, location_id, settlement_id, task_id, food_order_id,
   runner_user_id, actor_user_id, event_type, amount_cents, currency_code,
   reference, reason, idempotency_key, metadata)
SELECT s.restaurant_id, s.location_id, s.id, s.task_id, s.food_order_id,
       s.runner_user_id, NULL, v.event_type, v.amount_cents,
       COALESCE(o.currency_code, fr.currency_code, 'USD'),
       s.payment_reference, 'backfill from existing settlement',
       'backfill:settlement:' || s.id || ':' || v.event_type,
       jsonb_build_object('backfill', TRUE, 'settlement_status', s.status)
  FROM restaurant_runner_settlements s
  JOIN food_restaurants fr ON fr.id = s.restaurant_id
  LEFT JOIN food_orders o ON o.id = s.food_order_id
  CROSS JOIN LATERAL (VALUES
    ('fee_earned', s.delivery_fee_cents::bigint),
    ('tip_earned', s.tip_cents::bigint),
    ('cash_collected', s.cash_collected_cents::bigint),
    ('cash_remitted', s.cash_remitted_cents::bigint)
  ) AS v(event_type, amount_cents)
 WHERE v.amount_cents <> 0 AND s.status <> 'voided'
ON CONFLICT (restaurant_id, idempotency_key) WHERE idempotency_key IS NOT NULL
DO NOTHING;

INSERT INTO restaurant_runner_cash_ledger_events
  (restaurant_id, location_id, settlement_id, task_id, food_order_id,
   runner_user_id, actor_user_id, event_type, amount_cents, currency_code,
   reference, reason, idempotency_key, metadata)
SELECT s.restaurant_id, s.location_id, s.id, s.task_id, s.food_order_id,
       s.runner_user_id, s.approved_by, 'settlement_approved',
       (s.delivery_fee_cents + s.tip_cents)::bigint,
       COALESCE(o.currency_code, fr.currency_code, 'USD'),
       s.payment_reference, 'backfill from existing settlement',
       'backfill:settlement:' || s.id || ':settlement_approved',
       jsonb_build_object('backfill', TRUE, 'settlement_status', s.status)
  FROM restaurant_runner_settlements s
  JOIN food_restaurants fr ON fr.id = s.restaurant_id
  LEFT JOIN food_orders o ON o.id = s.food_order_id
 WHERE s.status IN ('approved', 'paid')
ON CONFLICT (restaurant_id, idempotency_key) WHERE idempotency_key IS NOT NULL
DO NOTHING;

INSERT INTO restaurant_runner_cash_ledger_events
  (restaurant_id, location_id, settlement_id, task_id, food_order_id,
   runner_user_id, actor_user_id, event_type, amount_cents, currency_code,
   reference, reason, idempotency_key, metadata)
SELECT s.restaurant_id, s.location_id, s.id, s.task_id, s.food_order_id,
       s.runner_user_id, NULL, 'settlement_paid',
       (s.delivery_fee_cents + s.tip_cents)::bigint,
       COALESCE(o.currency_code, fr.currency_code, 'USD'),
       s.payment_reference, 'backfill from existing settlement',
       'backfill:settlement:' || s.id || ':settlement_paid',
       jsonb_build_object('backfill', TRUE, 'settlement_status', s.status)
  FROM restaurant_runner_settlements s
  JOIN food_restaurants fr ON fr.id = s.restaurant_id
  LEFT JOIN food_orders o ON o.id = s.food_order_id
 WHERE s.status = 'paid'
ON CONFLICT (restaurant_id, idempotency_key) WHERE idempotency_key IS NOT NULL
DO NOTHING;
