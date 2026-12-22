-- Local Economy Backbone P2 (D-2501..D-2505, spec 2026-12-22).
-- Housing/construction, agriculture/food system, safety/emergency and
-- social/civic compose the P1 primitives (Facility, Operator,
-- ServiceOffering, CapacitySlot, Appointment, Ticket, Tariff, Subsidy,
-- ConsentRecord, stock) plus three new shared primitives:
-- ContractMilestone (construction + produce buyer contracts),
-- EmergencyAlert and market prices. No module invents identity, money,
-- search or notifications; the same invite-only feature gate, orderable
-- projection and cash-attested settlement apply.
-- Deletes: job-only construction flow, retail-only food, support-only
-- emergencies and event-only civic pages as the shapes for these
-- domains. Nothing seeds a town, facility, price or alert.
-- Money fails closed: a milestone creates its charge obligation only
-- when the resident confirms operator-completed work; safety, shelter
-- and volunteer flows never create charges. Sensitive narrative
-- (milestone detail, alert detail) is field-encrypted ciphertext only;
-- alert titles and market-price names are public-by-design directory
-- fields, classified O1 with justification.

ALTER TABLE le_operators DROP CONSTRAINT IF EXISTS le_operators_kind_check;
ALTER TABLE le_operators ADD CONSTRAINT le_operators_kind_check
  CHECK (kind IN ('utility', 'health', 'education', 'municipal',
    'cooperative', 'private', 'housing', 'agriculture', 'safety', 'civic'));

ALTER TABLE le_facilities DROP CONSTRAINT IF EXISTS le_facilities_kind_check;
ALTER TABLE le_facilities ADD CONSTRAINT le_facilities_kind_check
  CHECK (kind IN (
    'service_center', 'clinic', 'pharmacy', 'lab', 'dental', 'maternal',
    'school', 'childcare', 'library', 'computer_center', 'utility_office',
    'water_point', 'power_station',
    'housing_office', 'construction_yard', 'materials_depot',
    'farm', 'cooperative_store', 'cold_storage', 'market',
    'shelter', 'emergency_station',
    'community_hall', 'plaza', 'sports_field', 'faith_center'));

ALTER TABLE le_service_offerings DROP CONSTRAINT IF EXISTS le_service_offerings_kind_check;
ALTER TABLE le_service_offerings ADD CONSTRAINT le_service_offerings_kind_check
  CHECK (kind IN (
    'utility_account', 'utility_ticket', 'health_appointment',
    'pharmacy_order', 'education_fee', 'childcare_booking',
    'housing_rent', 'housing_maintenance', 'construction_project',
    'materials_order',
    'farm_input', 'produce_contract', 'storage_booking', 'group_buy',
    'shelter_booking', 'incident_report',
    'civic_event', 'hall_booking', 'volunteer_shift', 'permit_application'));

ALTER TABLE le_tickets DROP CONSTRAINT IF EXISTS le_tickets_kind_check;
ALTER TABLE le_tickets ADD CONSTRAINT le_tickets_kind_check
  CHECK (kind IN ('outage', 'leak', 'meter_fault', 'billing', 'connection',
    'maintenance', 'inspection', 'safety_hazard', 'incident',
    'missing_person', 'permit', 'other'));

ALTER TABLE le_consent_records DROP CONSTRAINT IF EXISTS le_consent_records_consent_kind_check;
ALTER TABLE le_consent_records ADD CONSTRAINT le_consent_records_consent_kind_check
  CHECK (consent_kind IN ('health_care', 'pharmacy', 'education', 'utility',
    'childcare', 'housing', 'agriculture', 'safety', 'civic'));

ALTER TABLE le_charges DROP CONSTRAINT IF EXISTS le_charges_kind_check;
ALTER TABLE le_charges ADD CONSTRAINT le_charges_kind_check
  CHECK (kind IN ('utility_bill', 'education_fee', 'pharmacy', 'health_fee',
    'childcare_fee', 'rent', 'construction_milestone', 'materials',
    'farm_input', 'produce', 'storage_fee', 'group_buy', 'civic_ticket',
    'hall_fee', 'permit_fee'));

-- Quantity for stock-backed orders (materials, farm inputs, group buy):
-- reserved atomically and restored on cancel, exactly like pharmacy.
ALTER TABLE le_appointments
  ADD COLUMN IF NOT EXISTS quantity INTEGER NOT NULL DEFAULT 1
  CHECK (quantity BETWEEN 1 AND 1000);

CREATE TABLE IF NOT EXISTS le_contract_milestones (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users (id),
  offering_id UUID NOT NULL REFERENCES le_service_offerings (id),
  facility_id UUID NOT NULL REFERENCES le_facilities (id),
  subsidy_id UUID REFERENCES le_subsidies (id),
  charge_id UUID REFERENCES le_charges (id),
  amount_minor BIGINT NOT NULL CHECK (amount_minor >= 0),
  currency_code CHAR(3) NOT NULL CHECK (currency_code ~ '^[A-Z]{3}$'),
  status TEXT NOT NULL DEFAULT 'proposed'
    CHECK (status IN ('proposed', 'approved', 'in_progress', 'completed',
      'confirmed', 'rejected', 'cancelled')),
  detail_ciphertext TEXT,
  due_on DATE,
  confirmed_at TIMESTAMPTZ,
  idempotency_key TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (status <> 'confirmed' OR charge_id IS NOT NULL)
);
CREATE UNIQUE INDEX IF NOT EXISTS le_milestones_idempotency_idx
  ON le_contract_milestones (user_id, idempotency_key)
  WHERE idempotency_key IS NOT NULL;
CREATE INDEX IF NOT EXISTS le_milestones_user_idx
  ON le_contract_milestones (user_id, status, created_at DESC);
CREATE INDEX IF NOT EXISTS le_milestones_facility_idx
  ON le_contract_milestones (facility_id, status, created_at DESC);

ALTER TABLE le_charges
  ADD COLUMN IF NOT EXISTS milestone_id UUID
  REFERENCES le_contract_milestones (id);

CREATE TABLE IF NOT EXISTS le_emergency_alerts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  town_id UUID NOT NULL REFERENCES le_towns (id),
  facility_id UUID REFERENCES le_facilities (id),
  operator_id UUID REFERENCES le_operators (id),
  kind TEXT NOT NULL CHECK (kind IN ('weather', 'fire', 'flood', 'security',
    'health', 'outage', 'missing_person', 'shelter_open', 'other')),
  severity TEXT NOT NULL DEFAULT 'info'
    CHECK (severity IN ('info', 'warning', 'critical')),
  status TEXT NOT NULL DEFAULT 'draft'
    CHECK (status IN ('draft', 'active', 'resolved', 'archived')),
  title TEXT NOT NULL CHECK (char_length(title) BETWEEN 1 AND 200),
  detail_ciphertext TEXT,
  starts_at TIMESTAMPTZ,
  ends_at TIMESTAMPTZ,
  created_by UUID REFERENCES users (id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (starts_at IS NULL OR ends_at IS NULL OR ends_at > starts_at)
);
CREATE INDEX IF NOT EXISTS le_alerts_town_status_idx
  ON le_emergency_alerts (town_id, status, created_at DESC);

CREATE TABLE IF NOT EXISTS le_market_prices (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  town_id UUID NOT NULL REFERENCES le_towns (id),
  facility_id UUID REFERENCES le_facilities (id),
  item_code TEXT NOT NULL CHECK (char_length(item_code) BETWEEN 1 AND 80),
  name TEXT NOT NULL CHECK (char_length(name) BETWEEN 1 AND 200),
  unit_kind TEXT NOT NULL DEFAULT 'item',
  price_minor BIGINT NOT NULL CHECK (price_minor >= 0),
  currency_code CHAR(3) NOT NULL CHECK (currency_code ~ '^[A-Z]{3}$'),
  status TEXT NOT NULL DEFAULT 'draft'
    CHECK (status IN ('draft', 'active', 'paused', 'archived')),
  effective_from TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  effective_to TIMESTAMPTZ,
  created_by UUID REFERENCES users (id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (effective_to IS NULL OR effective_to > effective_from)
);
CREATE INDEX IF NOT EXISTS le_market_prices_town_status_idx
  ON le_market_prices (town_id, status, effective_from DESC);
