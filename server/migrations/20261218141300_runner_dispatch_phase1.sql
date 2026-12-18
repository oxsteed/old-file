-- Runner Phase 1 (D-2318): runner mode presence + dispatch board.
-- Presence is the visibility truth for offers: no row means online by
-- default (existing runners keep working), an explicit offline row hides
-- offers and blocks self-claim. Manager direct assignment stays allowed
-- and is audited. Dispatch events are append-only; corrections are new
-- events, never rewrites. Issue reports gain a structured type and a
-- named exception owner so the dispatch exception queue has an owner.

CREATE TABLE IF NOT EXISTS restaurant_runner_presence (
  restaurant_id BIGINT NOT NULL REFERENCES food_restaurants(id) ON DELETE CASCADE,
  location_id BIGINT,
  runner_user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  is_online BOOLEAN NOT NULL DEFAULT TRUE,
  gps_status VARCHAR(24) NOT NULL DEFAULT 'unknown'
    CHECK (gps_status IN ('unknown', 'granted', 'denied', 'unavailable')),
  online_since TIMESTAMPTZ,
  last_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (restaurant_id, runner_user_id)
);

DO $$ BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conname = 'restaurant_runner_presence_restaurant_location_fk'
       AND conrelid = 'restaurant_runner_presence'::regclass
  ) THEN
    ALTER TABLE restaurant_runner_presence
      ADD CONSTRAINT restaurant_runner_presence_restaurant_location_fk
      FOREIGN KEY (restaurant_id, location_id)
      REFERENCES restaurant_locations(restaurant_id, id) ON DELETE SET NULL;
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_runner_presence_online
  ON restaurant_runner_presence (restaurant_id, is_online, last_seen_at DESC);

CREATE TABLE IF NOT EXISTS restaurant_runner_dispatch_events (
  id BIGSERIAL PRIMARY KEY,
  restaurant_id BIGINT NOT NULL REFERENCES food_restaurants(id) ON DELETE CASCADE,
  location_id BIGINT,
  task_id BIGINT REFERENCES restaurant_runner_tasks(id) ON DELETE SET NULL,
  actor_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  event_type VARCHAR(40) NOT NULL
    CHECK (event_type IN ('assigned', 'reassigned', 'unassigned', 'cancelled',
                          'issue_owner_assigned', 'issue_resolved')),
  from_assigned_to UUID REFERENCES users(id) ON DELETE SET NULL,
  to_assigned_to UUID REFERENCES users(id) ON DELETE SET NULL,
  reason TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_runner_dispatch_events_task
  ON restaurant_runner_dispatch_events (task_id, created_at ASC);
CREATE INDEX IF NOT EXISTS idx_runner_dispatch_events_restaurant
  ON restaurant_runner_dispatch_events (restaurant_id, created_at DESC);

CREATE OR REPLACE FUNCTION forbid_runner_dispatch_event_mutation()
RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'restaurant_runner_dispatch_events is append-only';
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_runner_dispatch_events_append_only
  ON restaurant_runner_dispatch_events;
CREATE TRIGGER trg_runner_dispatch_events_append_only
  BEFORE UPDATE OR DELETE ON restaurant_runner_dispatch_events
  FOR EACH ROW EXECUTE FUNCTION forbid_runner_dispatch_event_mutation();

ALTER TABLE restaurant_runner_issue_reports
  ADD COLUMN IF NOT EXISTS issue_type VARCHAR(40) NOT NULL DEFAULT 'other'
    CHECK (issue_type IN ('customer_unreachable', 'wrong_address',
                          'customer_absent', 'damaged', 'delivery_failure',
                          'vehicle_failure', 'unsafe_location', 'accident',
                          'cash_dispute', 'app_failure', 'other')),
  ADD COLUMN IF NOT EXISTS owner_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS resolved_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS resolved_by UUID REFERENCES users(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_runner_issue_reports_open
  ON restaurant_runner_issue_reports (restaurant_id, resolved_at, created_at DESC);
