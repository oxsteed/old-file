-- Local Economy Backbone P3 (D-2520..D-2524, spec 2026-12-22).
-- Elder/disability/funeral, local government/NGO partner portal,
-- disaster/offline depth and Android parity compose the P1/P2 primitives
-- (Facility, Operator, ServiceOffering, CapacitySlot, Appointment, Ticket,
-- ConsentRecord, Subsidy, stock, EmergencyAlert, ContractMilestone) plus
-- five shared primitives: CarePlan, SavingsPlan, PartnerGrant (+review),
-- AlertAck/SafetyCheckin and OfflineSubmission. No module invents identity,
-- money, search or notifications; the same invite-only feature gate,
-- orderable projection and cash-attested settlement apply.
-- Deletes: helper-only elder care, admin-only partner work, support-only
-- disaster response and web-only local economy as the shapes for these
-- domains. Nothing seeds a town, facility, price, grant or alert.
-- Money fails closed: a funeral savings balance grows only from an exact
-- cash-attested contribution charge, and savings applied to a funeral or
-- cemetery charge is snapshotted on that charge (due = amount - subsidy -
-- savings) and restored only when the still-due charge is cancelled. No
-- live rail, withdrawal or ledger auto-correct moves here. Sensitive
-- narrative (care needs, partner review detail, check-in detail) is
-- field-encrypted ciphertext only; partner reporting is aggregates and a
-- permit queue with no resident narrative (data minimization, D-2521).

ALTER TABLE le_operators DROP CONSTRAINT IF EXISTS le_operators_kind_check;
ALTER TABLE le_operators ADD CONSTRAINT le_operators_kind_check
  CHECK (kind IN ('utility', 'health', 'education', 'municipal',
    'cooperative', 'private', 'housing', 'agriculture', 'safety', 'civic',
    'elder_care', 'funeral', 'ngo'));

ALTER TABLE le_facilities DROP CONSTRAINT IF EXISTS le_facilities_kind_check;
ALTER TABLE le_facilities ADD CONSTRAINT le_facilities_kind_check
  CHECK (kind IN (
    'service_center', 'clinic', 'pharmacy', 'lab', 'dental', 'maternal',
    'school', 'childcare', 'library', 'computer_center', 'utility_office',
    'water_point', 'power_station',
    'housing_office', 'construction_yard', 'materials_depot',
    'farm', 'cooperative_store', 'cold_storage', 'market',
    'shelter', 'emergency_station',
    'community_hall', 'plaza', 'sports_field', 'faith_center',
    'elder_center', 'care_home', 'funeral_home', 'cemetery',
    'partner_office', 'relief_center'));

ALTER TABLE le_service_offerings DROP CONSTRAINT IF EXISTS le_service_offerings_kind_check;
ALTER TABLE le_service_offerings ADD CONSTRAINT le_service_offerings_kind_check
  CHECK (kind IN (
    'utility_account', 'utility_ticket', 'health_appointment',
    'pharmacy_order', 'education_fee', 'childcare_booking',
    'housing_rent', 'housing_maintenance', 'construction_project',
    'materials_order',
    'farm_input', 'produce_contract', 'storage_booking', 'group_buy',
    'shelter_booking', 'incident_report',
    'civic_event', 'hall_booking', 'volunteer_shift', 'permit_application',
    'elder_care_plan', 'caregiver_visit', 'accessibility_support',
    'funeral_service', 'funeral_savings', 'cemetery_plot',
    'disaster_relief'));

ALTER TABLE le_tickets DROP CONSTRAINT IF EXISTS le_tickets_kind_check;
ALTER TABLE le_tickets ADD CONSTRAINT le_tickets_kind_check
  CHECK (kind IN ('outage', 'leak', 'meter_fault', 'billing', 'connection',
    'maintenance', 'inspection', 'safety_hazard', 'incident',
    'missing_person', 'permit', 'accessibility', 'caregiver', 'funeral',
    'disaster_need', 'welfare_check', 'relief', 'other'));

ALTER TABLE le_consent_records DROP CONSTRAINT IF EXISTS le_consent_records_consent_kind_check;
ALTER TABLE le_consent_records ADD CONSTRAINT le_consent_records_consent_kind_check
  CHECK (consent_kind IN ('health_care', 'pharmacy', 'education', 'utility',
    'childcare', 'housing', 'agriculture', 'safety', 'civic',
    'elder_care', 'funeral'));

ALTER TABLE le_charges DROP CONSTRAINT IF EXISTS le_charges_kind_check;
ALTER TABLE le_charges ADD CONSTRAINT le_charges_kind_check
  CHECK (kind IN ('utility_bill', 'education_fee', 'pharmacy', 'health_fee',
    'childcare_fee', 'rent', 'construction_milestone', 'materials',
    'farm_input', 'produce', 'storage_fee', 'group_buy', 'civic_ticket',
    'hall_fee', 'permit_fee', 'elder_care_fee', 'caregiver_fee',
    'funeral_fee', 'cemetery_fee', 'funeral_savings_contribution'));

-- CarePlan: elder/disability care composed from offering + consent. The
-- resident proposes, the facility operator activates; only activation of a
-- priced plan creates its charge obligation (D-2520).
CREATE TABLE IF NOT EXISTS le_care_plans (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users (id),
  offering_id UUID NOT NULL REFERENCES le_service_offerings (id),
  facility_id UUID NOT NULL REFERENCES le_facilities (id),
  consent_id UUID REFERENCES le_consent_records (id),
  charge_id UUID REFERENCES le_charges (id),
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'active', 'paused', 'closed', 'cancelled')),
  needs_ciphertext TEXT,
  review_on DATE,
  idempotency_key TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE UNIQUE INDEX IF NOT EXISTS le_care_plans_idempotency_idx
  ON le_care_plans (user_id, idempotency_key) WHERE idempotency_key IS NOT NULL;
CREATE INDEX IF NOT EXISTS le_care_plans_user_idx
  ON le_care_plans (user_id, status, created_at DESC);
CREATE INDEX IF NOT EXISTS le_care_plans_facility_idx
  ON le_care_plans (facility_id, status, created_at DESC);

-- SavingsPlan: funeral savings held as an attested-cash ledger against one
-- facility. saved_minor only ever moves by a settled contribution charge
-- (up) or a snapshotted application to a funeral/cemetery charge (down).
CREATE TABLE IF NOT EXISTS le_savings_plans (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users (id),
  offering_id UUID NOT NULL REFERENCES le_service_offerings (id),
  facility_id UUID NOT NULL REFERENCES le_facilities (id),
  target_minor BIGINT NOT NULL CHECK (target_minor > 0),
  saved_minor BIGINT NOT NULL DEFAULT 0 CHECK (saved_minor >= 0),
  currency_code CHAR(3) NOT NULL CHECK (currency_code ~ '^[A-Z]{3}$'),
  status TEXT NOT NULL DEFAULT 'active'
    CHECK (status IN ('active', 'paused', 'closed')),
  idempotency_key TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (saved_minor <= target_minor)
);
CREATE UNIQUE INDEX IF NOT EXISTS le_savings_plans_idempotency_idx
  ON le_savings_plans (user_id, idempotency_key) WHERE idempotency_key IS NOT NULL;
CREATE INDEX IF NOT EXISTS le_savings_plans_user_idx
  ON le_savings_plans (user_id, status, created_at DESC);
CREATE INDEX IF NOT EXISTS le_savings_plans_facility_idx
  ON le_savings_plans (facility_id, status, created_at DESC);

ALTER TABLE le_charges
  ADD COLUMN IF NOT EXISTS savings_plan_id UUID REFERENCES le_savings_plans (id),
  ADD COLUMN IF NOT EXISTS savings_minor BIGINT NOT NULL DEFAULT 0
    CHECK (savings_minor >= 0);
-- Replace the P1 due-math check (unnamed in P1, so find it by definition,
-- scoped to this table) with the savings-aware equation below.
DO $$
DECLARE constraint_name TEXT;
BEGIN
  SELECT conname INTO constraint_name
    FROM pg_constraint
   WHERE conrelid = 'le_charges'::regclass
     AND contype = 'c'
     AND pg_get_constraintdef(oid) LIKE '%due_minor = (amount_minor - subsidy_minor)%';
  IF constraint_name IS NOT NULL THEN
    EXECUTE format('ALTER TABLE le_charges DROP CONSTRAINT %I', constraint_name);
  END IF;
END $$;
ALTER TABLE le_charges DROP CONSTRAINT IF EXISTS le_charges_due_math_check;
ALTER TABLE le_charges ADD CONSTRAINT le_charges_due_math_check
  CHECK (subsidy_minor + savings_minor <= amount_minor
    AND due_minor = amount_minor - subsidy_minor - savings_minor);
ALTER TABLE le_charges DROP CONSTRAINT IF EXISTS le_charges_settlement_kind_check;
ALTER TABLE le_charges ADD CONSTRAINT le_charges_settlement_kind_check
  CHECK (settlement_kind IS NULL OR settlement_kind IN
    ('cash_attested', 'subsidy_zero_due', 'savings_zero_due', 'waived'));

-- PartnerGrant: a local government / NGO partner works only inside the
-- town and scope an admin granted, until expiry or revocation. The grant
-- is the whole authorization; there is no partner role on the user row.
CREATE TABLE IF NOT EXISTS le_partner_grants (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users (id),
  town_id UUID NOT NULL REFERENCES le_towns (id),
  operator_id UUID REFERENCES le_operators (id),
  scope TEXT NOT NULL CHECK (scope IN
    ('permits_review', 'subsidies_manage', 'reports_read', 'records_read')),
  status TEXT NOT NULL DEFAULT 'active'
    CHECK (status IN ('active', 'revoked')),
  expires_at TIMESTAMPTZ,
  created_by UUID REFERENCES users (id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE UNIQUE INDEX IF NOT EXISTS le_partner_grants_active_idx
  ON le_partner_grants (user_id, town_id, scope) WHERE status = 'active';
CREATE INDEX IF NOT EXISTS le_partner_grants_user_idx
  ON le_partner_grants (user_id, status);
CREATE INDEX IF NOT EXISTS le_partner_grants_town_idx
  ON le_partner_grants (town_id, status);

CREATE TABLE IF NOT EXISTS le_partner_reviews (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  appointment_id UUID NOT NULL UNIQUE REFERENCES le_appointments (id),
  grant_id UUID NOT NULL REFERENCES le_partner_grants (id),
  partner_user_id UUID NOT NULL REFERENCES users (id),
  decision TEXT NOT NULL CHECK (decision IN ('approved', 'rejected')),
  detail_ciphertext TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS le_partner_reviews_grant_idx
  ON le_partner_reviews (grant_id, created_at DESC);

-- Disaster depth: alert acknowledgement and resident safety check-in.
-- Operators and partners only ever read aggregates of these rows.
CREATE TABLE IF NOT EXISTS le_alert_acks (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users (id),
  alert_id UUID NOT NULL REFERENCES le_emergency_alerts (id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (user_id, alert_id)
);
CREATE INDEX IF NOT EXISTS le_alert_acks_alert_idx
  ON le_alert_acks (alert_id, created_at DESC);

CREATE TABLE IF NOT EXISTS le_safety_checkins (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users (id),
  town_id UUID NOT NULL REFERENCES le_towns (id),
  alert_id UUID REFERENCES le_emergency_alerts (id),
  status TEXT NOT NULL CHECK (status IN ('safe', 'needs_help')),
  detail_ciphertext TEXT,
  idempotency_key TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE UNIQUE INDEX IF NOT EXISTS le_safety_checkins_idempotency_idx
  ON le_safety_checkins (user_id, idempotency_key)
  WHERE idempotency_key IS NOT NULL;
CREATE INDEX IF NOT EXISTS le_safety_checkins_town_idx
  ON le_safety_checkins (town_id, status, created_at DESC);
CREATE INDEX IF NOT EXISTS le_safety_checkins_user_idx
  ON le_safety_checkins (user_id, created_at DESC);

-- OfflineSubmission: the server half of the offline queue. Only the kind,
-- outcome and resulting entity are stored, never the queued payload (the
-- narrative already lives encrypted on the ticket/appointment it created).
-- A replayed client submission id returns the stored outcome, so a phone
-- that syncs twice cannot double-book or double-report (D-2522).
CREATE TABLE IF NOT EXISTS le_offline_submissions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users (id),
  client_submission_id TEXT NOT NULL
    CHECK (char_length(client_submission_id) BETWEEN 1 AND 120),
  kind TEXT NOT NULL CHECK (kind IN ('ticket', 'appointment', 'alert_ack')),
  status TEXT NOT NULL CHECK (status IN ('accepted', 'rejected')),
  entity_id UUID,
  error_code TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (user_id, client_submission_id)
);
CREATE INDEX IF NOT EXISTS le_offline_submissions_user_idx
  ON le_offline_submissions (user_id, created_at DESC);
