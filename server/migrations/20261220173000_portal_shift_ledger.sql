-- Portal Phase 1 identity/ledger checkpoint (D-2385..D-2388): the
-- append-only, hash-chained shift ledger. Every punch fact (clock
-- in/out, breaks, attestation, manager manual entry/edit/void,
-- correction requested/approved/rejected, shift published, offline
-- signed punch applied, system close) dual-writes one immutable
-- event in the same transaction as the fact itself, so the employee
-- and the manager read the same history and neither can rewrite it.
-- Chain is per business+employee; payload is minimized (no
-- coordinates, IP, PIN, description, or free-text reason: reason
-- text stays in its source table where retention can scrub it).
-- Disputes attach
-- to a ledger event; resolution is a new event and moves no pay.

CREATE TABLE IF NOT EXISTS restaurant_shift_ledger_events (
  id BIGSERIAL PRIMARY KEY,
  business_id INTEGER NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  restaurant_id BIGINT,
  location_id BIGINT,
  employee_user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  shift_id BIGINT,
  time_entry_id BIGINT,
  event_type VARCHAR(32) NOT NULL CHECK (event_type IN (
    'shift_published', 'clock_in', 'clock_out', 'break_start',
    'break_end', 'attestation', 'correction_requested',
    'correction_approved', 'correction_rejected', 'manager_edit',
    'void', 'dispute_opened', 'dispute_resolved'
  )),
  actor_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  actor_role VARCHAR(16) NOT NULL DEFAULT 'employee'
    CHECK (actor_role IN ('employee', 'manager', 'system')),
  occurred_at TIMESTAMPTZ NOT NULL,
  recorded_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  work_date DATE,
  store_timezone VARCHAR(64),
  before_clock_in_at TIMESTAMPTZ,
  before_clock_out_at TIMESTAMPTZ,
  after_clock_in_at TIMESTAMPTZ,
  after_clock_out_at TIMESTAMPTZ,
  hours_worked NUMERIC(6,2),
  reason TEXT,
  source VARCHAR(16) NOT NULL DEFAULT 'portal'
    CHECK (source IN ('portal', 'manager', 'offline_sync', 'system')),
  client_event_id UUID,
  idempotency_key VARCHAR(160) NOT NULL,
  payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  prev_event_hash VARCHAR(64),
  event_hash VARCHAR(64) NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_shift_ledger_idempotency
  ON restaurant_shift_ledger_events (business_id, idempotency_key);
CREATE INDEX IF NOT EXISTS idx_shift_ledger_employee
  ON restaurant_shift_ledger_events (business_id, employee_user_id, id DESC);
CREATE INDEX IF NOT EXISTS idx_shift_ledger_entry
  ON restaurant_shift_ledger_events (business_id, time_entry_id, id DESC);
CREATE INDEX IF NOT EXISTS idx_shift_ledger_location
  ON restaurant_shift_ledger_events (business_id, location_id, id DESC);

CREATE OR REPLACE FUNCTION forbid_shift_ledger_mutation()
RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'restaurant_shift_ledger_events is append-only';
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_shift_ledger_append_only
  ON restaurant_shift_ledger_events;
CREATE TRIGGER trg_shift_ledger_append_only
  BEFORE UPDATE OR DELETE ON restaurant_shift_ledger_events
  FOR EACH ROW EXECUTE FUNCTION forbid_shift_ledger_mutation();

-- Employee dispute on one ledger event. The dispute row carries the
-- workflow state; the ledger carries the evidence (dispute_opened /
-- dispute_resolved events). Resolving a dispute never rewrites a
-- punch and moves no pay: the correction flow is the apply path.
CREATE TABLE IF NOT EXISTS restaurant_shift_ledger_disputes (
  id BIGSERIAL PRIMARY KEY,
  business_id INTEGER NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  location_id BIGINT,
  employee_user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  ledger_event_id BIGINT NOT NULL
    REFERENCES restaurant_shift_ledger_events(id) ON DELETE CASCADE,
  category VARCHAR(24) NOT NULL CHECK (category IN (
    'wrong_time', 'missing_punch', 'break', 'schedule', 'other'
  )),
  reason TEXT NOT NULL,
  status VARCHAR(16) NOT NULL DEFAULT 'open'
    CHECK (status IN ('open', 'resolved', 'rejected')),
  resolved_by UUID REFERENCES users(id) ON DELETE SET NULL,
  resolution_note TEXT,
  resolved_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- One open dispute per event: a second open dispute on the same fact
-- is a duplicate, not new evidence.
CREATE UNIQUE INDEX IF NOT EXISTS uq_shift_ledger_dispute_open
  ON restaurant_shift_ledger_disputes (ledger_event_id)
  WHERE status = 'open';
CREATE INDEX IF NOT EXISTS idx_shift_ledger_disputes_business
  ON restaurant_shift_ledger_disputes (business_id, status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_shift_ledger_disputes_employee
  ON restaurant_shift_ledger_disputes (business_id, employee_user_id, created_at DESC);
