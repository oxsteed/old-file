-- Additive guard: historical nonempty vitals must be authenticated,
-- backed up and migrated by an approved clinical data migration first.
-- Never silently clear or rewrite medical records here.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.clinic_visits WHERE vitals IS DISTINCT FROM '{}'::jsonb) THEN
    RAISE EXCEPTION 'Clinic vital migration required before enforcing encrypted-only storage';
  END IF;
END $$;

-- PostgreSQL validates again under the ALTER lock, so a racing old writer
-- cannot insert nonempty JSON between preflight and constraint activation.
ALTER TABLE public.clinic_visits
  ADD CONSTRAINT clinic_visits_vitals_empty_only CHECK (vitals = '{}'::jsonb);
