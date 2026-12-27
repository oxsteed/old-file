-- Additive identity-encryption shadow only. Legacy license data and the
-- immutable admin audit history are retained byte-for-byte.
ALTER TABLE public.platform_feature_licenses
  ADD COLUMN IF NOT EXISTS license_number_encrypted TEXT;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.platform_feature_licenses'::regclass
      AND conname = 'platform_feature_license_number_v2'
  ) THEN
    ALTER TABLE public.platform_feature_licenses
      ADD CONSTRAINT platform_feature_license_number_v2
      CHECK (license_number_encrypted IS NULL OR license_number_encrypted LIKE 'v2.%');
  END IF;
END $$;
