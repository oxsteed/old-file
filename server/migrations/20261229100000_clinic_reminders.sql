-- Clinic module Phase 6 (Haiti clinic management system, goal_9dcda01bcd86):
-- follow-up reminders, WhatsApp-first.
--
-- Haiti clinics reach patients on WhatsApp long before email. There
-- is no messaging API wired into OxSteed yet, so a reminder is a
-- work record: staff open the patient's WhatsApp from the due list
-- (wa.me deep link with the message prefilled), send it from the
-- clinic's own phone, and mark it sent here with the channel used.
-- The row is the audit trail and, when a real messaging rail lands,
-- the queue it drains. No status ever claims an automated send that
-- did not happen.
--
-- Booking an appointment also writes its reminder (due the day
-- before) in the same flow, so the follow-up list builds itself.
-- The reminder message can reference the patient's care, so it is
-- envelope-encrypted (purpose 'identity') like other clinical text.

CREATE TABLE IF NOT EXISTS public.clinic_reminders (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  clinic_id UUID NOT NULL REFERENCES public.clinics(id),
  patient_id UUID NOT NULL REFERENCES public.clinic_patients(id),
  visit_id UUID REFERENCES public.clinic_visits(id),
  appointment_id UUID REFERENCES public.clinic_appointments(id),
  kind TEXT NOT NULL DEFAULT 'follow_up'
    CHECK (kind IN ('appointment', 'follow_up', 'medication', 'lab_result', 'custom')),
  due_date DATE NOT NULL,
  message_encrypted TEXT,
  status TEXT NOT NULL DEFAULT 'scheduled'
    CHECK (status IN ('scheduled', 'sent', 'done', 'cancelled')),
  channel TEXT
    CHECK (channel IS NULL OR channel IN ('whatsapp', 'phone_call', 'in_person')),
  sent_at TIMESTAMPTZ,
  sent_by_user_id UUID REFERENCES public.users(id),
  created_by_user_id UUID REFERENCES public.users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  deleted_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_clinic_reminders_due
  ON public.clinic_reminders (clinic_id, due_date)
  WHERE deleted_at IS NULL AND status = 'scheduled';
CREATE INDEX IF NOT EXISTS idx_clinic_reminders_patient
  ON public.clinic_reminders (clinic_id, patient_id, due_date DESC)
  WHERE deleted_at IS NULL;
