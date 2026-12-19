-- Portal Phase 2 offline clock checkpoint (D-2345..D-2348): signed
-- offline punch queue, generalizing the runner Phase 3 system
-- (D-2337..D-2340). A staff device registers an ECDSA P-256 public key
-- (the private key never leaves the device; the server stores no
-- signing secret and never stores a staff PIN). Clock/break actions
-- taken offline are signed, hash-chained, monotonically sequenced
-- events. The server inbox is append-only: every authenticated event
-- is recorded exactly once with its final result (applied / conflict),
-- so an unprovable punch is surfaced for a named manager instead of
-- silently overwriting server state or vanishing. Online endpoints
-- keep working throughout; disabling the client queue never loses
-- recorded events.

CREATE TABLE IF NOT EXISTS business_staff_offline_devices (
  id UUID PRIMARY KEY,
  business_id INTEGER NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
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

CREATE INDEX IF NOT EXISTS idx_staff_offline_devices_user
  ON business_staff_offline_devices (business_id, user_id, revoked_at);

CREATE TABLE IF NOT EXISTS business_staff_offline_punch_events (
  event_id UUID PRIMARY KEY,
  business_id INTEGER NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  location_id BIGINT,
  device_id UUID NOT NULL REFERENCES business_staff_offline_devices(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  action VARCHAR(16) NOT NULL
    CHECK (action IN ('clock_in', 'clock_out', 'break_start', 'break_end')),
  payload JSONB NOT NULL,
  payload_hash VARCHAR(64) NOT NULL,
  prev_hash VARCHAR(64),
  event_hash VARCHAR(64) NOT NULL,
  sequence BIGINT NOT NULL,
  client_ts TIMESTAMPTZ NOT NULL,
  result VARCHAR(16) NOT NULL CHECK (result IN ('applied', 'conflict')),
  conflict_reason VARCHAR(64),
  time_entry_id BIGINT REFERENCES business_time_entries(id) ON DELETE SET NULL,
  received_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_staff_offline_punches_business
  ON business_staff_offline_punch_events (business_id, received_at DESC);
CREATE INDEX IF NOT EXISTS idx_staff_offline_punches_conflicts
  ON business_staff_offline_punch_events (business_id, result, client_ts DESC);
CREATE INDEX IF NOT EXISTS idx_staff_offline_punches_device
  ON business_staff_offline_punch_events (device_id, sequence ASC);
CREATE INDEX IF NOT EXISTS idx_staff_offline_punches_user
  ON business_staff_offline_punch_events (business_id, user_id, received_at DESC);

CREATE OR REPLACE FUNCTION forbid_staff_offline_punch_mutation()
RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'business_staff_offline_punch_events is append-only';
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_staff_offline_punches_append_only
  ON business_staff_offline_punch_events;
CREATE TRIGGER trg_staff_offline_punches_append_only
  BEFORE UPDATE OR DELETE ON business_staff_offline_punch_events
  FOR EACH ROW EXECUTE FUNCTION forbid_staff_offline_punch_mutation();

-- Manager acknowledgement of a surfaced conflict is its own append-only
-- fact; the event row itself is never rewritten, and acknowledgement
-- never rewrites the punch (the correction flow is the apply path).
CREATE TABLE IF NOT EXISTS business_staff_offline_punch_resolutions (
  event_id UUID PRIMARY KEY
    REFERENCES business_staff_offline_punch_events(event_id) ON DELETE CASCADE,
  business_id INTEGER NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  resolved_by UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  resolution VARCHAR(24) NOT NULL DEFAULT 'acknowledged'
    CHECK (resolution IN ('acknowledged')),
  note TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_staff_offline_resolutions_business
  ON business_staff_offline_punch_resolutions (business_id, created_at DESC);

DROP TRIGGER IF EXISTS trg_staff_offline_resolutions_append_only
  ON business_staff_offline_punch_resolutions;
CREATE TRIGGER trg_staff_offline_resolutions_append_only
  BEFORE UPDATE OR DELETE ON business_staff_offline_punch_resolutions
  FOR EACH ROW EXECUTE FUNCTION forbid_staff_offline_punch_mutation();
