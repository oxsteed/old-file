-- Clinic module Phase 1 (Haiti clinic management system, goal_9dcda01bcd86):
-- clinics, staff roles, patients, visits, and the walk-in queue.
--
-- Privacy shape, deliberate from the first table: patient free text and
-- contact data exist ONLY as envelope-encrypted columns (utils/encryption)
-- plus HMAC blind indexes for phone lookup (utils/blindIndex). There is no
-- plaintext name, phone, address, or clinical-note column anywhere in this
-- module, so the data classification registry gains zero plaintext debt.
-- Structured fields (dates, closed enums, vitals numbers) stay plaintext
-- with per-column justifications in security/dataClassification.js.
--
-- Offline-readiness shape: UUID primary keys, soft deletes, and
-- created_at/updated_at on every row, so a later local-first sync phase is
-- a deployment change rather than a schema rewrite. Human-facing codes
-- (patient code, daily queue token) are clinic-scoped sequences only.

CREATE TABLE IF NOT EXISTS public.clinics (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_user_id UUID NOT NULL REFERENCES public.users(id),
  name TEXT NOT NULL,
  commune TEXT,
  department TEXT,
  phone_blind_index TEXT,
  default_currency CHAR(3) NOT NULL DEFAULT 'HTG'
    CHECK (default_currency IN ('HTG', 'USD')),
  timezone TEXT NOT NULL DEFAULT 'America/Port-au-Prince',
  next_patient_seq INTEGER NOT NULL DEFAULT 1 CHECK (next_patient_seq >= 1),
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  deleted_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_clinics_owner ON public.clinics (owner_user_id) WHERE deleted_at IS NULL;

CREATE TABLE IF NOT EXISTS public.clinic_staff (
  clinic_id UUID NOT NULL REFERENCES public.clinics(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK (role IN (
    'owner', 'admin', 'clinician', 'nurse', 'receptionist',
    'pharmacist', 'cashier', 'lab'
  )),
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (clinic_id, user_id)
);

CREATE TABLE IF NOT EXISTS public.clinic_patients (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  clinic_id UUID NOT NULL REFERENCES public.clinics(id),
  patient_code TEXT NOT NULL,
  -- Encrypted identity/contact payload (purpose 'contact'): JSON with
  -- firstName, lastName, phone, secondaryPhone, address,
  -- emergencyContactName, emergencyContactPhone.
  identity_encrypted TEXT NOT NULL,
  phone_blind_index TEXT,
  -- Encrypted standing clinical payload (purpose 'identity'): JSON with
  -- allergies, chronicConditions, notes.
  clinical_profile_encrypted TEXT,
  sex TEXT NOT NULL DEFAULT 'unknown'
    CHECK (sex IN ('female', 'male', 'other', 'unknown')),
  date_of_birth DATE,
  age_years INTEGER CHECK (age_years IS NULL OR (age_years >= 0 AND age_years <= 130)),
  blood_type TEXT CHECK (blood_type IS NULL OR blood_type IN (
    'A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-', 'unknown'
  )),
  created_by_user_id UUID REFERENCES public.users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  deleted_at TIMESTAMPTZ,
  UNIQUE (clinic_id, patient_code)
);
CREATE INDEX IF NOT EXISTS idx_clinic_patients_phone
  ON public.clinic_patients (clinic_id, phone_blind_index)
  WHERE phone_blind_index IS NOT NULL AND deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_clinic_patients_clinic
  ON public.clinic_patients (clinic_id, created_at DESC)
  WHERE deleted_at IS NULL;

-- One row per clinic per local date: the day's last issued queue token.
CREATE TABLE IF NOT EXISTS public.clinic_daily_counters (
  clinic_id UUID NOT NULL REFERENCES public.clinics(id) ON DELETE CASCADE,
  counter_date DATE NOT NULL,
  last_token INTEGER NOT NULL DEFAULT 0 CHECK (last_token >= 0),
  PRIMARY KEY (clinic_id, counter_date)
);

CREATE TABLE IF NOT EXISTS public.clinic_visits (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  clinic_id UUID NOT NULL REFERENCES public.clinics(id),
  patient_id UUID NOT NULL REFERENCES public.clinic_patients(id),
  visit_date DATE NOT NULL,
  queue_token INTEGER,
  visit_type TEXT NOT NULL DEFAULT 'walk_in'
    CHECK (visit_type IN ('walk_in', 'appointment', 'follow_up', 'emergency')),
  status TEXT NOT NULL DEFAULT 'waiting'
    CHECK (status IN ('waiting', 'in_consultation', 'completed', 'cancelled', 'no_show')),
  -- Encrypted clinical payload (purpose 'identity'): JSON with
  -- chiefComplaint, diagnosis, diagnosisNotes, treatmentNotes.
  encounter_encrypted TEXT,
  -- Numbers only, no free text: temperature, blood pressure, pulse,
  -- respiration, SpO2, weight, height, glucose.
  vitals JSONB NOT NULL DEFAULT '{}'::jsonb,
  clinician_user_id UUID REFERENCES public.users(id),
  checked_in_by_user_id UUID REFERENCES public.users(id),
  checked_in_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  started_at TIMESTAMPTZ,
  completed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  deleted_at TIMESTAMPTZ,
  UNIQUE (clinic_id, visit_date, queue_token)
);
CREATE INDEX IF NOT EXISTS idx_clinic_visits_queue
  ON public.clinic_visits (clinic_id, visit_date, status, queue_token)
  WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_clinic_visits_patient
  ON public.clinic_visits (patient_id, visit_date DESC)
  WHERE deleted_at IS NULL;
