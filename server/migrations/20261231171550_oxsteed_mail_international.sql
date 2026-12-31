CREATE TABLE oxsteed_mail_carriers (
 id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
 code TEXT NOT NULL UNIQUE CHECK(code ~ '^[A-Z][A-Z0-9_]{2,31}$'),
 name TEXT NOT NULL CHECK(length(name) BETWEEN 1 AND 100),
 carrier_user_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
 status TEXT NOT NULL DEFAULT 'paused' CHECK(status IN ('active','paused')),
 approved_by UUID REFERENCES users(id) ON DELETE RESTRICT,
 approved_at TIMESTAMPTZ,
 created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
 CHECK(status<>'active' OR (approved_by IS NOT NULL AND approved_at IS NOT NULL AND approved_by<>carrier_user_id))
);
CREATE TABLE oxsteed_mail_forward_routes (
 id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
 carrier_id UUID NOT NULL REFERENCES oxsteed_mail_carriers(id) ON DELETE RESTRICT,
 origin_country CHAR(2) NOT NULL CHECK(origin_country ~ '^[A-Z]{2}$' AND origin_country<>'HT'),
 facility_name TEXT NOT NULL CHECK(length(facility_name) BETWEEN 1 AND 100),
 facility_address_ciphertext TEXT NOT NULL,
 entry_station_id UUID NOT NULL REFERENCES credit_stations(id) ON DELETE RESTRICT,
 status TEXT NOT NULL DEFAULT 'paused' CHECK(status IN ('active','paused')),
 base_minor BIGINT NOT NULL CHECK(base_minor BETWEEN 0 AND 10000000),
 per_kg_minor BIGINT NOT NULL CHECK(per_kg_minor BETWEEN 0 AND 1000000),
 insurance_bps INTEGER NOT NULL CHECK(insurance_bps BETWEEN 0 AND 10000),
 max_weight_grams INTEGER NOT NULL CHECK(max_weight_grams BETWEEN 1 AND 500000),
 max_value_minor BIGINT NOT NULL CHECK(max_value_minor BETWEEN 0 AND 100000000),
 approved_by UUID REFERENCES users(id) ON DELETE RESTRICT,
 approved_at TIMESTAMPTZ,
 created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
 CHECK(status<>'active' OR (approved_by IS NOT NULL AND approved_at IS NOT NULL))
);
CREATE TABLE oxsteed_mail_forward_assignments (
 box_id UUID PRIMARY KEY REFERENCES oxsteed_mail_boxes(id) ON DELETE RESTRICT,
 route_id UUID NOT NULL REFERENCES oxsteed_mail_forward_routes(id) ON DELETE RESTRICT,
 box_revision INTEGER NOT NULL CHECK(box_revision>0),
 revision INTEGER NOT NULL DEFAULT 1 CHECK(revision>0),
 updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE TABLE oxsteed_mail_forward_manifests (
 id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
 box_id UUID NOT NULL REFERENCES oxsteed_mail_boxes(id) ON DELETE RESTRICT,
 customer_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
 route_id UUID NOT NULL REFERENCES oxsteed_mail_forward_routes(id) ON DELETE RESTRICT,
 assignment_revision INTEGER NOT NULL,
 box_revision INTEGER NOT NULL,
 entry_station_id UUID NOT NULL REFERENCES credit_stations(id) ON DELETE RESTRICT,
 dest_station_id UUID NOT NULL REFERENCES credit_stations(id) ON DELETE RESTRICT,
 weight_grams INTEGER NOT NULL CHECK(weight_grams BETWEEN 1 AND 500000),
 category TEXT NOT NULL CHECK(category IN ('general','clothing','electronics','food_nonperishable','merchant_stock','other')),
 declared_minor BIGINT NOT NULL CHECK(declared_minor>=0),
 insured BOOLEAN NOT NULL,
 base_minor BIGINT NOT NULL CHECK(base_minor>=0),
 weight_fee_minor BIGINT NOT NULL CHECK(weight_fee_minor>=0),
 insurance_minor BIGINT NOT NULL CHECK(insurance_minor>=0),
 total_minor BIGINT NOT NULL CHECK(total_minor=base_minor+weight_fee_minor+insurance_minor),
 status TEXT NOT NULL DEFAULT 'quoted' CHECK(status IN ('quoted','accepted','carrier_received','in_transit','arrived_entry','handed_off','cancelled')),
 customs_status TEXT NOT NULL DEFAULT 'pending' CHECK(customs_status IN ('pending','held','cleared')),
 customs_by UUID REFERENCES users(id) ON DELETE RESTRICT,
 customs_at TIMESTAMPTZ,
 customs_reference TEXT CHECK(customs_reference ~ '^[A-Z0-9][A-Z0-9._:-]{2,96}$'),
 shipment_id UUID UNIQUE REFERENCES logistics_shipments(id) ON DELETE RESTRICT,
 request_key UUID NOT NULL,
 expires_at TIMESTAMPTZ NOT NULL DEFAULT NOW()+INTERVAL '30 minutes',
 created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
 UNIQUE(customer_id,request_key),
 CHECK((status='handed_off')=(shipment_id IS NOT NULL))
);
CREATE TABLE oxsteed_mail_carrier_events (
 id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
 carrier_id UUID NOT NULL REFERENCES oxsteed_mail_carriers(id) ON DELETE RESTRICT,
 manifest_id UUID NOT NULL REFERENCES oxsteed_mail_forward_manifests(id) ON DELETE RESTRICT,
 event_key UUID NOT NULL,
 kind TEXT NOT NULL CHECK(kind IN ('carrier_received','in_transit','arrived_entry')),
 occurred_at TIMESTAMPTZ NOT NULL,
 received_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
 UNIQUE(carrier_id,event_key)
);
CREATE INDEX oxsteed_mail_forward_manifests_customer_idx ON oxsteed_mail_forward_manifests(customer_id,created_at DESC);
CREATE INDEX oxsteed_mail_forward_manifests_route_idx ON oxsteed_mail_forward_manifests(route_id,created_at DESC);
CREATE INDEX oxsteed_mail_carrier_events_manifest_idx ON oxsteed_mail_carrier_events(manifest_id,occurred_at,id);
CREATE TABLE oxsteed_mail_customs_events (
 id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
 manifest_id UUID NOT NULL REFERENCES oxsteed_mail_forward_manifests(id) ON DELETE RESTRICT,
 actor_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
 decision TEXT NOT NULL CHECK(decision IN ('held','cleared')),
 reference TEXT NOT NULL CHECK(reference ~ '^[A-Z0-9][A-Z0-9._:-]{2,96}$'),
 created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX oxsteed_mail_customs_events_manifest_idx ON oxsteed_mail_customs_events(manifest_id,created_at,id);
