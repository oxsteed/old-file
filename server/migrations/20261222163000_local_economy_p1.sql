-- Local Economy Backbone P1 (D-2485..D-2489, spec 2026-12-22).
-- Long-term system: one town/facility/operator/service registry composing
-- the shared primitives Facility, Operator, ServiceOffering, CapacitySlot,
-- Appointment, Ticket, MeterAccount, Tariff, ConsentRecord and Subsidy.
-- P1 covers utility accounts/tickets, health appointments/pharmacy and
-- education fees. P2 (housing/agriculture/safety/civic) and P3
-- (elder/funeral/partner portal/offline depth) compose the same tables.
-- Deletes: hardcoded town/service lists and ad-hoc bill/booking shapes for
-- these domains; nothing here seeds a town, facility or price, so page
-- honesty holds until an operator is verified and a facility is opened.
-- Money fails closed: charges are obligations with tariff snapshots and
-- subsidy math; no live rail moves here. Settlement is an operator/admin
-- cash-received attestation (audited, idempotent, exact-amount) or a
-- zero-due subsidy settlement. Sensitive free text (ticket detail,
-- appointment reason, consent detail) is field-encrypted ciphertext only.
-- The local_economy sector seeds public; the localEconomy feature seeds
-- invite_only in the access catalog, so the stricter feature level keeps
-- the whole surface unseen until control-state graduation.

INSERT INTO platform_sectors (key, access_level, staff_only, sort_order)
VALUES ('local_economy', 'public', false, 34)
ON CONFLICT (key) DO NOTHING;

CREATE TABLE IF NOT EXISTS le_towns (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  country_code CHAR(2) NOT NULL CHECK (country_code ~ '^[A-Z]{2}$'),
  region_code TEXT,
  name TEXT NOT NULL CHECK (char_length(name) BETWEEN 1 AND 160),
  slug TEXT NOT NULL CHECK (slug ~ '^[a-z0-9][a-z0-9-]{0,79}$'),
  timezone TEXT NOT NULL DEFAULT 'UTC',
  currency_code CHAR(3) NOT NULL CHECK (currency_code ~ '^[A-Z]{3}$'),
  status TEXT NOT NULL DEFAULT 'draft'
    CHECK (status IN ('draft', 'active', 'emergency', 'archived')),
  created_by UUID REFERENCES users (id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (country_code, slug)
);

CREATE TABLE IF NOT EXISTS le_operators (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  town_id UUID NOT NULL REFERENCES le_towns (id),
  user_id UUID REFERENCES users (id),
  name TEXT NOT NULL CHECK (char_length(name) BETWEEN 1 AND 200),
  kind TEXT NOT NULL
    CHECK (kind IN ('utility', 'health', 'education', 'municipal', 'cooperative', 'private')),
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'active', 'suspended', 'archived')),
  credential_status TEXT NOT NULL DEFAULT 'unverified'
    CHECK (credential_status IN ('unverified', 'verified', 'expired')),
  credential_expires_at TIMESTAMPTZ,
  created_by UUID REFERENCES users (id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS le_operators_town_status_idx
  ON le_operators (town_id, status);
CREATE INDEX IF NOT EXISTS le_operators_user_idx
  ON le_operators (user_id) WHERE user_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS le_facilities (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  town_id UUID NOT NULL REFERENCES le_towns (id),
  operator_id UUID NOT NULL REFERENCES le_operators (id),
  name TEXT NOT NULL CHECK (char_length(name) BETWEEN 1 AND 200),
  kind TEXT NOT NULL CHECK (kind IN (
    'service_center', 'clinic', 'pharmacy', 'lab', 'dental', 'maternal',
    'school', 'childcare', 'library', 'computer_center', 'utility_office',
    'water_point', 'power_station')),
  status TEXT NOT NULL DEFAULT 'draft'
    CHECK (status IN ('draft', 'open', 'closed', 'emergency', 'archived')),
  opens_minute INTEGER CHECK (opens_minute BETWEEN 0 AND 1439),
  closes_minute INTEGER CHECK (closes_minute BETWEEN 0 AND 1439),
  capacity INTEGER CHECK (capacity IS NULL OR capacity >= 0),
  emergency_mode BOOLEAN NOT NULL DEFAULT FALSE,
  created_by UUID REFERENCES users (id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (opens_minute IS NULL OR closes_minute IS NULL OR closes_minute > opens_minute)
);
CREATE INDEX IF NOT EXISTS le_facilities_town_status_idx
  ON le_facilities (town_id, status);
CREATE INDEX IF NOT EXISTS le_facilities_operator_idx
  ON le_facilities (operator_id, status);

CREATE TABLE IF NOT EXISTS le_stock_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  facility_id UUID NOT NULL REFERENCES le_facilities (id),
  item_code TEXT NOT NULL CHECK (char_length(item_code) BETWEEN 1 AND 80),
  name TEXT NOT NULL CHECK (char_length(name) BETWEEN 1 AND 200),
  quantity_on_hand INTEGER NOT NULL DEFAULT 0 CHECK (quantity_on_hand >= 0),
  unit_kind TEXT NOT NULL DEFAULT 'item',
  cold_chain_required BOOLEAN NOT NULL DEFAULT FALSE,
  expires_on DATE,
  status TEXT NOT NULL DEFAULT 'active'
    CHECK (status IN ('active', 'paused', 'archived')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (facility_id, item_code)
);

CREATE TABLE IF NOT EXISTS le_service_offerings (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  facility_id UUID NOT NULL REFERENCES le_facilities (id),
  stock_item_id UUID REFERENCES le_stock_items (id),
  name TEXT NOT NULL CHECK (char_length(name) BETWEEN 1 AND 200),
  kind TEXT NOT NULL CHECK (kind IN (
    'utility_account', 'utility_ticket', 'health_appointment',
    'pharmacy_order', 'education_fee', 'childcare_booking')),
  status TEXT NOT NULL DEFAULT 'draft'
    CHECK (status IN ('draft', 'active', 'paused', 'archived')),
  price_minor BIGINT CHECK (price_minor IS NULL OR price_minor >= 0),
  currency_code CHAR(3) CHECK (currency_code IS NULL OR currency_code ~ '^[A-Z]{3}$'),
  requires_consent BOOLEAN NOT NULL DEFAULT FALSE,
  requires_appointment BOOLEAN NOT NULL DEFAULT FALSE,
  created_by UUID REFERENCES users (id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK ((price_minor IS NULL) = (currency_code IS NULL))
);
CREATE INDEX IF NOT EXISTS le_offerings_facility_status_idx
  ON le_service_offerings (facility_id, status);

CREATE TABLE IF NOT EXISTS le_capacity_slots (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  offering_id UUID NOT NULL REFERENCES le_service_offerings (id),
  starts_at TIMESTAMPTZ NOT NULL,
  ends_at TIMESTAMPTZ NOT NULL,
  capacity INTEGER NOT NULL CHECK (capacity > 0),
  booked_count INTEGER NOT NULL DEFAULT 0 CHECK (booked_count >= 0),
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'closed')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (ends_at > starts_at),
  CHECK (booked_count <= capacity),
  UNIQUE (offering_id, starts_at)
);
CREATE INDEX IF NOT EXISTS le_slots_offering_starts_idx
  ON le_capacity_slots (offering_id, starts_at) WHERE status = 'open';

CREATE TABLE IF NOT EXISTS le_tariffs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  offering_id UUID NOT NULL REFERENCES le_service_offerings (id),
  utility_kind TEXT CHECK (utility_kind IS NULL OR utility_kind IN
    ('water', 'power', 'internet', 'fuel', 'waste')),
  unit_kind TEXT NOT NULL DEFAULT 'month',
  unit_price_minor BIGINT NOT NULL CHECK (unit_price_minor >= 0),
  currency_code CHAR(3) NOT NULL CHECK (currency_code ~ '^[A-Z]{3}$'),
  effective_from TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  effective_to TIMESTAMPTZ,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'archived')),
  created_by UUID REFERENCES users (id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (effective_to IS NULL OR effective_to > effective_from)
);
CREATE INDEX IF NOT EXISTS le_tariffs_offering_idx
  ON le_tariffs (offering_id, status, effective_from DESC);

CREATE TABLE IF NOT EXISTS le_subsidies (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  town_id UUID NOT NULL REFERENCES le_towns (id),
  name TEXT NOT NULL CHECK (char_length(name) BETWEEN 1 AND 200),
  funder_kind TEXT NOT NULL DEFAULT 'municipal'
    CHECK (funder_kind IN ('municipal', 'ngo', 'cooperative', 'platform', 'private')),
  percent_bps INTEGER NOT NULL CHECK (percent_bps BETWEEN 0 AND 10000),
  cap_minor BIGINT CHECK (cap_minor IS NULL OR cap_minor >= 0),
  currency_code CHAR(3) NOT NULL CHECK (currency_code ~ '^[A-Z]{3}$'),
  status TEXT NOT NULL DEFAULT 'draft'
    CHECK (status IN ('draft', 'active', 'paused', 'archived')),
  starts_at TIMESTAMPTZ,
  ends_at TIMESTAMPTZ,
  created_by UUID REFERENCES users (id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (starts_at IS NULL OR ends_at IS NULL OR ends_at > starts_at)
);

CREATE TABLE IF NOT EXISTS le_meter_accounts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users (id),
  facility_id UUID NOT NULL REFERENCES le_facilities (id),
  offering_id UUID NOT NULL REFERENCES le_service_offerings (id),
  tariff_id UUID REFERENCES le_tariffs (id),
  subsidy_id UUID REFERENCES le_subsidies (id),
  utility_kind TEXT NOT NULL
    CHECK (utility_kind IN ('water', 'power', 'internet', 'fuel', 'waste')),
  meter_ref_hash TEXT,
  meter_ref_last4 TEXT CHECK (meter_ref_last4 IS NULL OR char_length(meter_ref_last4) <= 4),
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'active', 'suspended', 'closed')),
  balance_minor BIGINT NOT NULL DEFAULT 0 CHECK (balance_minor >= 0),
  currency_code CHAR(3) NOT NULL CHECK (currency_code ~ '^[A-Z]{3}$'),
  shutoff_protected BOOLEAN NOT NULL DEFAULT TRUE,
  idempotency_key TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE UNIQUE INDEX IF NOT EXISTS le_meter_accounts_idempotency_idx
  ON le_meter_accounts (user_id, idempotency_key) WHERE idempotency_key IS NOT NULL;
CREATE INDEX IF NOT EXISTS le_meter_accounts_user_idx
  ON le_meter_accounts (user_id, status);
CREATE INDEX IF NOT EXISTS le_meter_accounts_facility_idx
  ON le_meter_accounts (facility_id, status);

CREATE TABLE IF NOT EXISTS le_consent_records (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users (id),
  offering_id UUID NOT NULL REFERENCES le_service_offerings (id),
  consent_kind TEXT NOT NULL
    CHECK (consent_kind IN ('health_care', 'pharmacy', 'education', 'utility', 'childcare')),
  consent_version_code TEXT NOT NULL DEFAULT 'v1',
  status TEXT NOT NULL DEFAULT 'granted' CHECK (status IN ('granted', 'revoked')),
  detail_ciphertext TEXT,
  granted_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  revoked_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS le_consent_user_offering_idx
  ON le_consent_records (user_id, offering_id, status);

CREATE TABLE IF NOT EXISTS le_appointments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users (id),
  offering_id UUID NOT NULL REFERENCES le_service_offerings (id),
  facility_id UUID NOT NULL REFERENCES le_facilities (id),
  slot_id UUID REFERENCES le_capacity_slots (id),
  consent_id UUID REFERENCES le_consent_records (id),
  status TEXT NOT NULL DEFAULT 'booked'
    CHECK (status IN ('booked', 'cancelled', 'completed', 'no_show')),
  reason_ciphertext TEXT,
  idempotency_key TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE UNIQUE INDEX IF NOT EXISTS le_appointments_idempotency_idx
  ON le_appointments (user_id, idempotency_key) WHERE idempotency_key IS NOT NULL;
CREATE INDEX IF NOT EXISTS le_appointments_user_idx
  ON le_appointments (user_id, status, created_at DESC);
CREATE INDEX IF NOT EXISTS le_appointments_facility_idx
  ON le_appointments (facility_id, status, created_at DESC);

CREATE TABLE IF NOT EXISTS le_tickets (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users (id),
  facility_id UUID NOT NULL REFERENCES le_facilities (id),
  offering_id UUID REFERENCES le_service_offerings (id),
  meter_account_id UUID REFERENCES le_meter_accounts (id),
  kind TEXT NOT NULL CHECK (kind IN
    ('outage', 'leak', 'meter_fault', 'billing', 'connection', 'other')),
  priority TEXT NOT NULL DEFAULT 'normal'
    CHECK (priority IN ('low', 'normal', 'high', 'urgent')),
  status TEXT NOT NULL DEFAULT 'open'
    CHECK (status IN ('open', 'assigned', 'in_progress', 'resolved', 'closed', 'cancelled')),
  detail_ciphertext TEXT,
  idempotency_key TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE UNIQUE INDEX IF NOT EXISTS le_tickets_idempotency_idx
  ON le_tickets (user_id, idempotency_key) WHERE idempotency_key IS NOT NULL;
CREATE INDEX IF NOT EXISTS le_tickets_user_idx
  ON le_tickets (user_id, status, created_at DESC);
CREATE INDEX IF NOT EXISTS le_tickets_facility_idx
  ON le_tickets (facility_id, status, created_at DESC);

CREATE TABLE IF NOT EXISTS le_charges (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users (id),
  offering_id UUID NOT NULL REFERENCES le_service_offerings (id),
  facility_id UUID NOT NULL REFERENCES le_facilities (id),
  meter_account_id UUID REFERENCES le_meter_accounts (id),
  appointment_id UUID REFERENCES le_appointments (id),
  subsidy_id UUID REFERENCES le_subsidies (id),
  kind TEXT NOT NULL CHECK (kind IN
    ('utility_bill', 'education_fee', 'pharmacy', 'health_fee', 'childcare_fee')),
  amount_minor BIGINT NOT NULL CHECK (amount_minor >= 0),
  subsidy_minor BIGINT NOT NULL DEFAULT 0 CHECK (subsidy_minor >= 0),
  due_minor BIGINT NOT NULL CHECK (due_minor >= 0),
  currency_code CHAR(3) NOT NULL CHECK (currency_code ~ '^[A-Z]{3}$'),
  tariff_snapshot_minor BIGINT CHECK (tariff_snapshot_minor IS NULL OR tariff_snapshot_minor >= 0),
  usage_quantity INTEGER CHECK (usage_quantity IS NULL OR usage_quantity >= 0),
  status TEXT NOT NULL DEFAULT 'due'
    CHECK (status IN ('due', 'paid', 'waived', 'refunded', 'cancelled')),
  settlement_kind TEXT CHECK (settlement_kind IS NULL OR settlement_kind IN
    ('cash_attested', 'subsidy_zero_due', 'waived')),
  receipt_ref TEXT,
  settled_by UUID REFERENCES users (id),
  settled_at TIMESTAMPTZ,
  idempotency_key TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (subsidy_minor <= amount_minor),
  CHECK (due_minor = amount_minor - subsidy_minor),
  CHECK (status <> 'paid' OR settlement_kind IS NOT NULL)
);
CREATE UNIQUE INDEX IF NOT EXISTS le_charges_idempotency_idx
  ON le_charges (user_id, idempotency_key) WHERE idempotency_key IS NOT NULL;
CREATE INDEX IF NOT EXISTS le_charges_user_idx
  ON le_charges (user_id, status, created_at DESC);
CREATE INDEX IF NOT EXISTS le_charges_facility_idx
  ON le_charges (facility_id, status, created_at DESC);

CREATE TABLE IF NOT EXISTS le_audit_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_user_id UUID REFERENCES users (id),
  entity_kind TEXT NOT NULL,
  entity_id UUID NOT NULL,
  action TEXT NOT NULL,
  amount_minor BIGINT,
  currency_code CHAR(3),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS le_audit_entity_idx
  ON le_audit_events (entity_kind, entity_id, created_at DESC);
