-- Additive address-family ciphertext, retained legacy fields. No sweep/drop.
ALTER TABLE public.customer_saved_locations
  ADD COLUMN IF NOT EXISTS label_encrypted TEXT,
  ADD COLUMN IF NOT EXISTS address_encrypted TEXT,
  ADD COLUMN IF NOT EXISTS entry_instructions_encrypted TEXT,
  ADD COLUMN IF NOT EXISTS private_notes_encrypted TEXT,
  ADD COLUMN IF NOT EXISTS entry_instructions_present BOOLEAN,
  ADD COLUMN IF NOT EXISTS private_notes_present BOOLEAN,
  ADD COLUMN IF NOT EXISTS location_encryption_version SMALLINT;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint
     WHERE conrelid='public.customer_saved_locations'::regclass
       AND conname='saved_location_envelope_consistent') THEN
    ALTER TABLE public.customer_saved_locations ADD CONSTRAINT saved_location_envelope_consistent CHECK (
      (location_encryption_version IS NULL AND label_encrypted IS NULL AND address_encrypted IS NULL
       AND entry_instructions_encrypted IS NULL AND private_notes_encrypted IS NULL
       AND entry_instructions_present IS NULL AND private_notes_present IS NULL)
      OR (location_encryption_version IS NOT DISTINCT FROM 2
        AND label_encrypted IS NOT NULL AND address_encrypted IS NOT NULL
        AND entry_instructions_present IS NOT NULL AND private_notes_present IS NOT NULL
        AND entry_instructions_encrypted IS NOT NULL AND private_notes_encrypted IS NOT NULL
        AND entry_instructions_present = (entry_instructions IS NOT NULL)
        AND private_notes_present = (private_notes IS NOT NULL))
    );
  END IF;
END $$;
