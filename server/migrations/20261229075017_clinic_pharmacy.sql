-- Clinic module Phase 3 (Haiti clinic management system, goal_9dcda01bcd86):
-- pharmacy catalog, stock lots with batch and expiry, prescriptions on the
-- visit, and dispensing that deducts stock FEFO (first expiry, first out).
--
-- Privacy shape follows Phase 1: the only patient-linked free text here is
-- the prescription instructions, stored ONLY as an envelope-encrypted
-- column (purpose 'identity', same as the visit encounter payload).
-- Medication catalog data is clinic operations data, not patient data, and
-- stays plaintext with per-column justifications in
-- security/dataClassification.js. Zero new plaintext debt.
--
-- Stock truth is a movement ledger: every receive, dispense, adjustment,
-- waste, and return writes a signed movement row, and lot quantities are
-- the running balance. Dispensing allocates across lots FEFO inside one
-- transaction with lot rows locked, so two dispensers can never hand out
-- the same units and an expired lot is never dispensed.

CREATE TABLE IF NOT EXISTS public.clinic_medications (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  clinic_id UUID NOT NULL REFERENCES public.clinics(id),
  name TEXT NOT NULL,
  generic_name TEXT,
  strength TEXT,
  form TEXT NOT NULL DEFAULT 'tablet'
    CHECK (form IN ('tablet', 'capsule', 'syrup', 'injection', 'cream',
                    'drops', 'inhaler', 'suppository', 'other')),
  unit_label TEXT NOT NULL DEFAULT 'unit',
  reorder_threshold INTEGER NOT NULL DEFAULT 0 CHECK (reorder_threshold >= 0),
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_by_user_id UUID REFERENCES public.users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  deleted_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_clinic_medications_clinic
  ON public.clinic_medications (clinic_id, name)
  WHERE deleted_at IS NULL;

CREATE TABLE IF NOT EXISTS public.clinic_stock_lots (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  clinic_id UUID NOT NULL REFERENCES public.clinics(id),
  medication_id UUID NOT NULL REFERENCES public.clinic_medications(id),
  batch_number TEXT,
  expires_on DATE,
  quantity_on_hand INTEGER NOT NULL DEFAULT 0 CHECK (quantity_on_hand >= 0),
  quantity_received INTEGER NOT NULL CHECK (quantity_received > 0),
  unit_cost NUMERIC(12, 2),
  cost_currency CHAR(3) CHECK (cost_currency IS NULL OR cost_currency IN ('HTG', 'USD')),
  received_by_user_id UUID REFERENCES public.users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  deleted_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_clinic_stock_lots_fefo
  ON public.clinic_stock_lots (clinic_id, medication_id, expires_on ASC NULLS LAST, created_at ASC)
  WHERE deleted_at IS NULL AND quantity_on_hand > 0;
CREATE INDEX IF NOT EXISTS idx_clinic_stock_lots_expiry
  ON public.clinic_stock_lots (clinic_id, expires_on)
  WHERE deleted_at IS NULL AND quantity_on_hand > 0 AND expires_on IS NOT NULL;

CREATE TABLE IF NOT EXISTS public.clinic_prescriptions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  clinic_id UUID NOT NULL REFERENCES public.clinics(id),
  visit_id UUID NOT NULL REFERENCES public.clinic_visits(id),
  patient_id UUID NOT NULL REFERENCES public.clinic_patients(id),
  medication_id UUID NOT NULL REFERENCES public.clinic_medications(id),
  quantity_prescribed INTEGER NOT NULL CHECK (quantity_prescribed > 0),
  quantity_dispensed INTEGER NOT NULL DEFAULT 0
    CHECK (quantity_dispensed >= 0 AND quantity_dispensed <= quantity_prescribed),
  -- Encrypted instructions payload (purpose 'identity'): JSON with
  -- dosage, frequency, duration, notes for the patient.
  instructions_encrypted TEXT,
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'partially_dispensed', 'dispensed', 'cancelled')),
  prescribed_by_user_id UUID REFERENCES public.users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  deleted_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_clinic_prescriptions_visit
  ON public.clinic_prescriptions (clinic_id, visit_id)
  WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_clinic_prescriptions_pending
  ON public.clinic_prescriptions (clinic_id, status)
  WHERE deleted_at IS NULL AND status IN ('pending', 'partially_dispensed');

CREATE TABLE IF NOT EXISTS public.clinic_dispenses (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  clinic_id UUID NOT NULL REFERENCES public.clinics(id),
  prescription_id UUID REFERENCES public.clinic_prescriptions(id),
  patient_id UUID NOT NULL REFERENCES public.clinic_patients(id),
  quantity INTEGER NOT NULL CHECK (quantity > 0),
  status TEXT NOT NULL DEFAULT 'completed'
    CHECK (status IN ('completed', 'voided')),
  dispensed_by_user_id UUID REFERENCES public.users(id),
  voided_by_user_id UUID REFERENCES public.users(id),
  void_reason TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_clinic_dispenses_prescription
  ON public.clinic_dispenses (clinic_id, prescription_id)
  WHERE status = 'completed';

CREATE TABLE IF NOT EXISTS public.clinic_dispense_allocations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  dispense_id UUID NOT NULL REFERENCES public.clinic_dispenses(id) ON DELETE CASCADE,
  lot_id UUID NOT NULL REFERENCES public.clinic_stock_lots(id),
  quantity INTEGER NOT NULL CHECK (quantity > 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_clinic_dispense_allocations_lot
  ON public.clinic_dispense_allocations (lot_id);

CREATE TABLE IF NOT EXISTS public.clinic_stock_movements (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  clinic_id UUID NOT NULL REFERENCES public.clinics(id),
  medication_id UUID NOT NULL REFERENCES public.clinic_medications(id),
  lot_id UUID REFERENCES public.clinic_stock_lots(id),
  movement_type TEXT NOT NULL
    CHECK (movement_type IN ('receive', 'dispense', 'void_return',
                             'adjust', 'waste_expired', 'waste_other')),
  quantity_delta INTEGER NOT NULL CHECK (quantity_delta <> 0),
  reason TEXT,
  dispense_id UUID REFERENCES public.clinic_dispenses(id),
  actor_user_id UUID REFERENCES public.users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_clinic_stock_movements_lot
  ON public.clinic_stock_movements (clinic_id, lot_id, created_at);
CREATE INDEX IF NOT EXISTS idx_clinic_stock_movements_medication
  ON public.clinic_stock_movements (clinic_id, medication_id, created_at DESC);
