-- Physical station operations only. Shipment custody and payment remain in logistics.
CREATE TABLE oxsteed_mail_station_proposals (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  station_id UUID NOT NULL REFERENCES credit_stations(id) ON DELETE RESTRICT,
  revision INTEGER NOT NULL CHECK (revision > 0),
  proposed_by UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  proposed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  slot_codes JSONB NOT NULL CHECK (jsonb_typeof(slot_codes)='array'),
  readiness_attested BOOLEAN NOT NULL CHECK (readiness_attested),
  status VARCHAR(16) NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected','superseded')),
  decided_by UUID REFERENCES users(id) ON DELETE RESTRICT,
  decided_at TIMESTAMPTZ,
  UNIQUE(station_id,revision),
  CHECK ((status IN ('approved','rejected'))=(decided_by IS NOT NULL AND decided_at IS NOT NULL))
);
CREATE UNIQUE INDEX ox_mail_station_one_pending ON oxsteed_mail_station_proposals(station_id) WHERE status='pending';
CREATE TABLE oxsteed_mail_station_slots (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  station_id UUID NOT NULL REFERENCES credit_stations(id) ON DELETE RESTRICT,
  code VARCHAR(64) NOT NULL,
  active BOOLEAN NOT NULL DEFAULT TRUE,
  approved_proposal_id UUID NOT NULL REFERENCES oxsteed_mail_station_proposals(id) ON DELETE RESTRICT,
  UNIQUE(station_id,code),
  UNIQUE(station_id,id)
);
CREATE TABLE oxsteed_mail_station_placements (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  station_id UUID NOT NULL REFERENCES credit_stations(id) ON DELETE RESTRICT,
  slot_id UUID NOT NULL,
  shipment_id UUID NOT NULL REFERENCES logistics_shipments(id) ON DELETE RESTRICT,
  placed_by UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  placed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  intake_event_id UUID NOT NULL REFERENCES logistics_custody_events(id) ON DELETE RESTRICT,
  released_by UUID REFERENCES users(id) ON DELETE RESTRICT,
  released_at TIMESTAMPTZ,
  release_reason VARCHAR(16) CHECK (release_reason IN ('relocated','canonical_exit')),
  exit_event_id UUID REFERENCES logistics_custody_events(id) ON DELETE RESTRICT,
  FOREIGN KEY(station_id,slot_id) REFERENCES oxsteed_mail_station_slots(station_id,id) ON DELETE RESTRICT,
  CHECK ((released_at IS NULL AND released_by IS NULL AND release_reason IS NULL AND exit_event_id IS NULL)
    OR (released_at IS NOT NULL AND released_by IS NOT NULL AND release_reason IS NOT NULL AND (release_reason='relocated' AND exit_event_id IS NULL OR release_reason='canonical_exit' AND exit_event_id IS NOT NULL)))
);
CREATE UNIQUE INDEX ox_mail_station_one_slot ON oxsteed_mail_station_placements(slot_id) WHERE released_at IS NULL;
CREATE UNIQUE INDEX ox_mail_station_one_placement ON oxsteed_mail_station_placements(shipment_id) WHERE released_at IS NULL;
CREATE INDEX ox_mail_station_placements_by_station ON oxsteed_mail_station_placements(station_id,placed_at DESC);
CREATE TABLE oxsteed_mail_station_observations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  placement_id UUID NOT NULL REFERENCES oxsteed_mail_station_placements(id) ON DELETE RESTRICT,
  observed_by UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  state VARCHAR(12) NOT NULL CHECK (state IN ('present','missing')),
  observed_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX ox_mail_station_observations_recent ON oxsteed_mail_station_observations(placement_id,observed_at DESC,id DESC);
