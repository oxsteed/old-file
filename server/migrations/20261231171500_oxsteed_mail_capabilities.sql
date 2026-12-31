-- Mail expansion is feature-complete in software before each real-world
-- capability can be activated. Only an authorized operations approval
-- with a readiness reference can turn an individual capability on.
CREATE TABLE oxsteed_mail_capabilities (
  capability_key TEXT PRIMARY KEY CHECK (capability_key IN ('letters','express','home','community','stationOps','assisted','business','international','digital')),
  enabled BOOLEAN NOT NULL DEFAULT FALSE,
  revision INTEGER NOT NULL DEFAULT 1 CHECK (revision > 0),
  approved_by UUID REFERENCES users(id) ON DELETE SET NULL,
  approved_at TIMESTAMPTZ,
  readiness_ref TEXT CHECK (readiness_ref IS NULL OR readiness_ref ~ '^[A-Z0-9][A-Z0-9._:-]{2,96}$'),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (NOT enabled OR (approved_at IS NOT NULL AND readiness_ref IS NOT NULL))
);
INSERT INTO oxsteed_mail_capabilities(capability_key)
VALUES ('letters'),('express'),('home'),('community'),('stationOps'),('assisted'),('business'),('international'),('digital')
ON CONFLICT DO NOTHING;
CREATE TABLE oxsteed_mail_capability_events (
  id BIGSERIAL PRIMARY KEY,
  capability_key TEXT NOT NULL REFERENCES oxsteed_mail_capabilities(capability_key) ON DELETE RESTRICT,
  revision INTEGER NOT NULL CHECK (revision > 0),
  enabled BOOLEAN NOT NULL,
  actor_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  readiness_ref TEXT NOT NULL CHECK (readiness_ref ~ '^[A-Z0-9][A-Z0-9._:-]{2,96}$'),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(capability_key,revision)
);
