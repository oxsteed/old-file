-- Identity/tax Phase 2: additive compatible vendor license ciphertext.
-- Legacy license_number remains dual-written/read until operator proof and
-- separately reviewed read-cutover/drop. No backfill or value rewrite here.
ALTER TABLE public.property_vendors
  ADD COLUMN IF NOT EXISTS license_number_encrypted TEXT,
  ADD COLUMN IF NOT EXISTS license_number_present BOOLEAN;
-- NULL means not yet classified, even for an old NULL license; no defaults.
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public.property_vendors'::regclass AND conname='property_vendor_license_presence_check') THEN
    ALTER TABLE public.property_vendors ADD CONSTRAINT property_vendor_license_presence_check
      CHECK (license_number_present IS NULL OR (
        license_number_present = (license_number IS NOT NULL)
        AND license_number_encrypted IS NOT NULL
        AND license_number_encrypted LIKE 'v2.%'
      ));
  END IF;
END $$;
