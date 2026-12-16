-- OxSteed Logistics parcel network (approved spec 2026-12-15,
-- section 17 decisions; build decisions D-2274 onward).
-- Station plus person is the address. Drivers never carry cash:
-- payment is Credit escrow, Credit at pickup, or prepaid partner leg.
-- Escrow releases only on proof of delivery. Every handoff is a
-- chain-of-custody event. Additive only; the procurement logistics
-- tables (migration 247 onward) are untouched.

CREATE TABLE IF NOT EXISTS logistics_parcel_config (
  key VARCHAR(80) PRIMARY KEY,
  value JSONB NOT NULL,
  updated_by UUID REFERENCES users(id) ON DELETE SET NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
INSERT INTO logistics_parcel_config (key, value) VALUES
  ('enabled', 'true'::jsonb),
  ('station_parcels_enabled', 'true'::jsonb),
  ('last_mile_enabled', 'true'::jsonb),
  ('diaspora_enabled', 'true'::jsonb),
  ('merchant_enabled', 'true'::jsonb),
  ('base_minor_usd', '300'::jsonb),
  ('per_km_minor_usd', '12'::jsonb),
  ('per_kg_minor_usd', '150'::jsonb),
  ('urgent_multiplier_bps', '15000'::jsonb),
  ('handling_fee_minor_usd', '75'::jsonb),
  ('insurance_rate_bps', '300'::jsonb),
  ('insurance_pool_cap_minor_usd', '10000000'::jsonb),
  ('driver_share_bps', '7000'::jsonb),
  ('storage_free_days', '7'::jsonb),
  ('storage_fee_per_day_minor_usd', '50'::jsonb),
  ('storage_hold_days', '30'::jsonb),
  ('cold_chain_max_hours', '12'::jsonb),
  ('no_bond_declared_cap_minor_usd', '20000'::jsonb),
  ('prohibited_categories', '["weapons","explosives","illegal_drugs","live_animals","hazardous_chemicals","counterfeit_goods"]'::jsonb)
ON CONFLICT (key) DO NOTHING;

CREATE TABLE IF NOT EXISTS logistics_driver_profiles (
  user_id UUID PRIMARY KEY REFERENCES users(id) ON DELETE RESTRICT,
  vehicle_type VARCHAR(20) NOT NULL DEFAULT 'moto'
    CHECK (vehicle_type IN ('moto','car','truck','bicycle','foot')),
  service_area VARCHAR(160),
  bond_minor BIGINT NOT NULL DEFAULT 0 CHECK (bond_minor >= 0),
  bond_currency CHAR(3) NOT NULL DEFAULT 'USD',
  status VARCHAR(20) NOT NULL DEFAULT 'active'
    CHECK (status IN ('active','suspended','closed')),
  rating_sum INTEGER NOT NULL DEFAULT 0,
  rating_count INTEGER NOT NULL DEFAULT 0,
  completed_runs INTEGER NOT NULL DEFAULT 0,
  custody_breaks INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS logistics_shipments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tracking_code VARCHAR(24) NOT NULL UNIQUE,
  sender_user_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  recipient_user_id UUID REFERENCES users(id) ON DELETE RESTRICT,
  recipient_name VARCHAR(160) NOT NULL,
  recipient_phone VARCHAR(40),
  origin_station_id UUID REFERENCES credit_stations(id) ON DELETE RESTRICT,
  dest_station_id UUID REFERENCES credit_stations(id) ON DELETE RESTRICT,
  service_type VARCHAR(24) NOT NULL DEFAULT 'station_station'
    CHECK (service_type IN ('station_station','last_mile','diaspora_barrel','merchant','document','cold_chain')),
  contents_category VARCHAR(60) NOT NULL,
  weight_grams INTEGER NOT NULL CHECK (weight_grams > 0 AND weight_grams <= 500000),
  declared_value_minor BIGINT NOT NULL DEFAULT 0 CHECK (declared_value_minor >= 0),
  currency CHAR(3) NOT NULL DEFAULT 'USD',
  price_breakdown JSONB NOT NULL DEFAULT '{}'::jsonb,
  total_minor BIGINT NOT NULL CHECK (total_minor >= 0),
  insurance_minor BIGINT NOT NULL DEFAULT 0 CHECK (insurance_minor >= 0),
  payment_mode VARCHAR(24) NOT NULL
    CHECK (payment_mode IN ('credit_escrow','recipient_credit','prepaid_partner')),
  partner_reference VARCHAR(160),
  escrow_state VARCHAR(24) NOT NULL DEFAULT 'held'
    CHECK (escrow_state IN ('held','pending_recipient','prepaid','released','refunded','disputed')),
  status VARCHAR(24) NOT NULL DEFAULT 'created'
    CHECK (status IN ('created','dropped_off','in_transit','at_dest_station','out_for_delivery','delivered','exception','returned','cancelled')),
  driver_user_id UUID REFERENCES users(id) ON DELETE RESTRICT,
  pickup_code_hash VARCHAR(128) NOT NULL,
  pickup_attempts INTEGER NOT NULL DEFAULT 0,
  pickup_locked_until TIMESTAMPTZ,
  prohibited_attested BOOLEAN NOT NULL DEFAULT FALSE,
  fragile BOOLEAN NOT NULL DEFAULT FALSE,
  cold_chain BOOLEAN NOT NULL DEFAULT FALSE,
  landmark_note TEXT,
  storage_fee_minor BIGINT NOT NULL DEFAULT 0 CHECK (storage_fee_minor >= 0),
  storage_fee_paid BOOLEAN NOT NULL DEFAULT FALSE,
  idempotency_key VARCHAR(160) NOT NULL,
  arrived_dest_at TIMESTAMPTZ,
  delivered_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (sender_user_id, idempotency_key),
  CHECK (payment_mode <> 'prepaid_partner' OR partner_reference IS NOT NULL),
  CHECK (origin_station_id IS NOT NULL OR dest_station_id IS NOT NULL)
);
CREATE INDEX IF NOT EXISTS idx_parcel_shipments_sender ON logistics_shipments(sender_user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_parcel_shipments_recipient ON logistics_shipments(recipient_user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_parcel_shipments_status ON logistics_shipments(status, created_at);
CREATE INDEX IF NOT EXISTS idx_parcel_shipments_driver ON logistics_shipments(driver_user_id, status);
CREATE INDEX IF NOT EXISTS idx_parcel_shipments_dest ON logistics_shipments(dest_station_id, status);

CREATE TABLE IF NOT EXISTS logistics_custody_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  shipment_id UUID NOT NULL REFERENCES logistics_shipments(id) ON DELETE RESTRICT,
  event_type VARCHAR(32) NOT NULL
    CHECK (event_type IN ('created','intake','driver_accepted','dispatched','arrived_dest','out_for_delivery','delivered','exception','returned','cancelled','storage_fee_paid','claim_opened')),
  actor_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  actor_role VARCHAR(24) NOT NULL DEFAULT 'system',
  station_id UUID REFERENCES credit_stations(id) ON DELETE SET NULL,
  note TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_parcel_custody_shipment ON logistics_custody_events(shipment_id, created_at);

CREATE TABLE IF NOT EXISTS logistics_escrow_entries (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  shipment_id UUID NOT NULL REFERENCES logistics_shipments(id) ON DELETE RESTRICT,
  kind VARCHAR(32) NOT NULL
    CHECK (kind IN ('hold','recipient_hold','release_driver','release_origin_station','release_dest_station','platform_fee','insurance_pool','refund','storage_fee','claim_payout')),
  amount_minor BIGINT NOT NULL CHECK (amount_minor >= 0),
  currency CHAR(3) NOT NULL,
  payee_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  idempotency_key VARCHAR(200) NOT NULL UNIQUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_parcel_escrow_shipment ON logistics_escrow_entries(shipment_id, created_at);

CREATE TABLE IF NOT EXISTS logistics_parcel_claims (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  shipment_id UUID NOT NULL REFERENCES logistics_shipments(id) ON DELETE RESTRICT,
  claimant_user_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  kind VARCHAR(16) NOT NULL CHECK (kind IN ('loss','damage','delay')),
  amount_minor BIGINT NOT NULL CHECK (amount_minor > 0),
  currency CHAR(3) NOT NULL DEFAULT 'USD',
  evidence TEXT,
  status VARCHAR(16) NOT NULL DEFAULT 'open'
    CHECK (status IN ('open','approved','denied','paid')),
  decided_by UUID REFERENCES users(id) ON DELETE SET NULL,
  decision_note TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  decided_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_parcel_claims_status ON logistics_parcel_claims(status, created_at);
CREATE INDEX IF NOT EXISTS idx_parcel_claims_shipment ON logistics_parcel_claims(shipment_id);
