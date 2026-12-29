-- Clinic module: patient merge pointer (goal_9dcda01bcd86;
-- remaining scope, 2026-12-29).
--
-- A duplicate chart merged into a surviving chart is soft-deleted
-- and points at the chart that absorbed it, so an old patient code
-- can still be traced to where the history went.

ALTER TABLE public.clinic_patients
  ADD COLUMN IF NOT EXISTS merged_into_patient_id UUID
    REFERENCES public.clinic_patients(id);
