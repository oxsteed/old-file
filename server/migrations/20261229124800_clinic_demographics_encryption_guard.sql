-- Additive guard only: no historical clinical/demographic data is
-- rewritten, cleared or dropped. The migration must refuse all legacy
-- nonempty values, including soft-deleted and merged source charts.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM public.clinic_patients
     WHERE sex IS DISTINCT FROM 'unknown' OR date_of_birth IS NOT NULL
        OR age_years IS NOT NULL OR blood_type IS NOT NULL
  ) THEN
    RAISE EXCEPTION 'Clinic demographics require authenticated migration before encrypted-only storage';
  END IF;
END $$;

-- The validated constraints independently recheck the data under ALTER
-- locking and prevent old writers from storing nonempty plaintext.
ALTER TABLE public.clinic_patients
  ADD CONSTRAINT clinic_patient_sex_empty_only CHECK (sex='unknown'),
  ADD CONSTRAINT clinic_patient_dob_empty_only CHECK (date_of_birth IS NULL),
  ADD CONSTRAINT clinic_patient_age_empty_only CHECK (age_years IS NULL),
  ADD CONSTRAINT clinic_patient_blood_empty_only CHECK (blood_type IS NULL);
