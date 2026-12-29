-- Clinic module: catalog dedupe enforced by the database
-- (goal_9dcda01bcd86; second review finding 14, 2026-12-29).
--
-- Medication and lab test creation deduped in code with a
-- check-then-insert, which two concurrent creates could both pass,
-- fragmenting the catalog the dedupe exists to prevent. These
-- partial unique indexes are the backstop, over the same identity
-- the services check (name, strength, and form for medications;
-- name for lab tests) and the same live-row predicate.

CREATE UNIQUE INDEX IF NOT EXISTS uq_clinic_medications_catalog
  ON public.clinic_medications
    (clinic_id, lower(name), lower(coalesce(strength, '')), form)
  WHERE deleted_at IS NULL AND is_active = TRUE;

CREATE UNIQUE INDEX IF NOT EXISTS uq_clinic_lab_tests_name
  ON public.clinic_lab_tests (clinic_id, lower(name))
  WHERE deleted_at IS NULL AND is_active = TRUE;
