-- Identity/tax Phase 2: additive compatible vendor license ciphertext.
-- Legacy license_number remains dual-written/read until operator proof and
-- separately reviewed read-cutover/drop. No backfill or value rewrite here.
ALTER TABLE public.property_vendors
  ADD COLUMN IF NOT EXISTS license_number_encrypted TEXT;
