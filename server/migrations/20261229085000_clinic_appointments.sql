-- Clinic appointments (goal_9dcda01bcd86, review finding 2).
--
-- Phase 1 shipped the walk-in queue only: visit_type could say
-- 'appointment' but nothing could book one. Appointments are booked for
-- a clinic-local date with an optional time (many small clinics book
-- by day, not by the minute, so time stays nullable). The reason for
-- the visit is clinical free text and follows the module rule: it
-- exists ONLY as envelope ciphertext (purpose 'identity'). Arriving
-- converts the appointment into a same-day visit through the normal
-- check-in path and links it, so the queue stays the single board for
-- everyone physically present.

CREATE TABLE IF NOT EXISTS clinic_appointments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  clinic_id UUID NOT NULL REFERENCES clinics(id),
  patient_id UUID NOT NULL REFERENCES clinic_patients(id),
  appointment_date DATE NOT NULL,
  appointment_time TIME,
  reason_encrypted TEXT,
  status TEXT NOT NULL DEFAULT 'scheduled' CHECK (status IN (
    'scheduled', 'arrived', 'cancelled', 'no_show'
  )),
  arrived_visit_id UUID REFERENCES clinic_visits(id),
  created_by_user_id UUID NOT NULL REFERENCES users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  deleted_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_clinic_appointments_day
  ON clinic_appointments (clinic_id, appointment_date, status)
  WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_clinic_appointments_patient
  ON clinic_appointments (patient_id, appointment_date DESC)
  WHERE deleted_at IS NULL;
