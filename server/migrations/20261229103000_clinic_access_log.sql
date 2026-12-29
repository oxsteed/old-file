-- Clinic module access audit (Haiti clinic management system,
-- goal_9dcda01bcd86; review findings 13 and 14, 2026-12-29).
--
-- Every chart open is recorded: which staff member, with which
-- clinic role, opened which patient's chart, and when. The log is
-- how a clinic answers "who has been looking at this record" after
-- the fact; it is append-only from the API (no update or delete
-- path exists) and readable only by the clinic owner and admins.
--
-- Read scoping lands with it: the full chart (clinical profile and
-- encounter) opens for clinical and front-desk roles only. Lookup
-- by phone or code stays available to every member because every
-- workflow starts by finding the patient, but lookup returns the
-- identity summary without the clinical profile; the chart is the
-- one place clinical content is revealed, and it is the read this
-- log records.

CREATE TABLE IF NOT EXISTS public.clinic_access_log (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  clinic_id UUID NOT NULL REFERENCES public.clinics(id),
  patient_id UUID NOT NULL REFERENCES public.clinic_patients(id),
  actor_user_id UUID NOT NULL REFERENCES public.users(id),
  actor_role TEXT NOT NULL,
  action TEXT NOT NULL DEFAULT 'chart_open',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_clinic_access_log_patient
  ON public.clinic_access_log (clinic_id, patient_id, created_at DESC);
