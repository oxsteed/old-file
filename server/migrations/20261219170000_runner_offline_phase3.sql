-- Runner Phase 3 offline checkpoint (D-2337): signed offline event queue.
-- A runner device registers an ECDSA P-256 public key (the private key
-- never leaves the device; the server stores no signing secret). Custody
-- actions taken offline are signed, hash-chained, monotonically sequenced
-- events. The server inbox is append-only: every authenticated event is
-- recorded exactly once with its final result (applied / conflict /
-- rejected), so a conflict is surfaced for a named human instead of
-- silently overwriting server state. Online endpoints keep working
-- throughout; disabling the client queue never loses recorded events.

CREATE TABLE IF NOT EXISTS restaurant_runner_devices (
  id UUID PRIMARY KEY,
  restaurant_id BIGINT NOT NULL REFERENCES food_restaurants(id) ON DELETE CASCADE,
  runner_user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  public_key_jwk JSONB NOT NULL,
  label VARCHAR(120),
  last_sequence BIGINT NOT NULL DEFAULT 0,
  last_event_hash VARCHAR(64),
  revoked_at TIMESTAMPTZ,
  revoked_by UUID REFERENCES users(id) ON DELETE SET NULL,
  last_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_runner_devices_runner
  ON restaurant_runner_devices (restaurant_id, runner_user_id, revoked_at);

CREATE TABLE IF NOT EXISTS restaurant_runner_offline_events (
  event_id UUID PRIMARY KEY,
  restaurant_id BIGINT NOT NULL REFERENCES food_restaurants(id) ON DELETE CASCADE,
  location_id BIGINT,
  device_id UUID NOT NULL REFERENCES restaurant_runner_devices(id) ON DELETE CASCADE,
  runner_user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  task_id BIGINT REFERENCES restaurant_runner_tasks(id) ON DELETE SET NULL,
  action VARCHAR(24) NOT NULL CHECK (action IN ('status', 'proof', 'issue')),
  payload JSONB NOT NULL,
  payload_hash VARCHAR(64) NOT NULL,
  prev_hash VARCHAR(64),
  event_hash VARCHAR(64) NOT NULL,
  sequence BIGINT NOT NULL,
  client_ts TIMESTAMPTZ NOT NULL,
  result VARCHAR(16) NOT NULL CHECK (result IN ('applied', 'conflict', 'rejected')),
  conflict_reason VARCHAR(64),
  applied_status VARCHAR(24),
  received_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_runner_offline_events_restaurant
  ON restaurant_runner_offline_events (restaurant_id, received_at DESC);
CREATE INDEX IF NOT EXISTS idx_runner_offline_events_conflicts
  ON restaurant_runner_offline_events (restaurant_id, result, received_at DESC);
CREATE INDEX IF NOT EXISTS idx_runner_offline_events_device
  ON restaurant_runner_offline_events (device_id, sequence ASC);
CREATE INDEX IF NOT EXISTS idx_runner_offline_events_task
  ON restaurant_runner_offline_events (task_id, received_at DESC);

CREATE OR REPLACE FUNCTION forbid_runner_offline_event_mutation()
RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'restaurant_runner_offline_events is append-only';
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_runner_offline_events_append_only
  ON restaurant_runner_offline_events;
CREATE TRIGGER trg_runner_offline_events_append_only
  BEFORE UPDATE OR DELETE ON restaurant_runner_offline_events
  FOR EACH ROW EXECUTE FUNCTION forbid_runner_offline_event_mutation();

-- Manager acknowledgement of a surfaced conflict is its own append-only
-- fact; the event row itself is never rewritten.
CREATE TABLE IF NOT EXISTS restaurant_runner_offline_conflict_resolutions (
  event_id UUID PRIMARY KEY
    REFERENCES restaurant_runner_offline_events(event_id) ON DELETE CASCADE,
  restaurant_id BIGINT NOT NULL REFERENCES food_restaurants(id) ON DELETE CASCADE,
  resolved_by UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  resolution VARCHAR(24) NOT NULL DEFAULT 'acknowledged'
    CHECK (resolution IN ('acknowledged')),
  note TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_runner_offline_resolutions_restaurant
  ON restaurant_runner_offline_conflict_resolutions (restaurant_id, created_at DESC);

DROP TRIGGER IF EXISTS trg_runner_offline_resolutions_append_only
  ON restaurant_runner_offline_conflict_resolutions;
CREATE TRIGGER trg_runner_offline_resolutions_append_only
  BEFORE UPDATE OR DELETE ON restaurant_runner_offline_conflict_resolutions
  FOR EACH ROW EXECUTE FUNCTION forbid_runner_offline_event_mutation();
