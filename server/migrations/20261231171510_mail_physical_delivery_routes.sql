-- Optional physical last-mile routes and private recipient-owned destination.
CREATE TABLE oxsteed_mail_delivery_routes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  station_id UUID NOT NULL REFERENCES credit_stations(id) ON DELETE RESTRICT,
  mode TEXT NOT NULL CHECK (mode IN ('home','community')),
  starts_at TIMESTAMPTZ NOT NULL,
  booking_closes_at TIMESTAMPTZ NOT NULL CHECK(booking_closes_at < starts_at),
  ends_at TIMESTAMPTZ NOT NULL CHECK (ends_at > starts_at),
  fee_usd_minor INTEGER NOT NULL CHECK (fee_usd_minor>0 AND fee_usd_minor<=1000000),
  max_weight_grams INTEGER NOT NULL CHECK(max_weight_grams BETWEEN 1 AND 500000),
  capacity INTEGER NOT NULL CHECK(capacity BETWEEN 1 AND 1000),
  radius_meters INTEGER NOT NULL CHECK(radius_meters BETWEEN 1 AND 50000),
  community_point_ciphertext TEXT,
  status TEXT NOT NULL DEFAULT 'open' CHECK(status IN ('open','closed')),
  approved_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK ((mode='community')=(community_point_ciphertext IS NOT NULL))
);
CREATE INDEX ix_mail_delivery_routes_station ON oxsteed_mail_delivery_routes(station_id,starts_at) WHERE status='open';
CREATE TABLE oxsteed_mail_delivery_preferences (
  box_id UUID PRIMARY KEY REFERENCES oxsteed_mail_boxes(id) ON DELETE CASCADE,
  route_id UUID REFERENCES oxsteed_mail_delivery_routes(id) ON DELETE RESTRICT,
  revision INTEGER NOT NULL DEFAULT 1 CHECK(revision>0),
  box_revision INTEGER NOT NULL CHECK(box_revision>0),
  destination_ciphertext TEXT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
ALTER TABLE logistics_shipments ADD COLUMN mail_delivery_route_id UUID REFERENCES oxsteed_mail_delivery_routes(id) ON DELETE RESTRICT;
ALTER TABLE logistics_shipments ADD COLUMN mail_destination_ciphertext TEXT;
CREATE INDEX ix_parcel_mail_delivery_route ON logistics_shipments(mail_delivery_route_id) WHERE mail_delivery_route_id IS NOT NULL;
