-- Encryption Phase 2 identity-tax slice (spec 6.1 + 7, D-2441):
-- businesses.ein was plaintext despite the 034 comment claiming it was
-- encrypted at the app layer. New writes store the tax id only as a v2
-- envelope ciphertext (ein_encrypted, purpose "tax", AAD bound to the
-- business id), an HMAC blind index for dedupe/lookup (ein_blind_index),
-- and a display last-4 (ein_last4). The legacy ein column stays dual-read
-- until the plaintext sweeper converts and nulls every row; a later
-- checkpoint drops it after the zero-plaintext proof. This migration
-- backfills nothing: conversion needs the keyring and runs as a sweep,
-- never as schema DDL. Applied migrations are byte-immutable, so the
-- lying 034 comment is corrected here via COMMENT ON COLUMN instead.

ALTER TABLE public.businesses
  ADD COLUMN IF NOT EXISTS ein_encrypted TEXT,
  ADD COLUMN IF NOT EXISTS ein_blind_index TEXT,
  ADD COLUMN IF NOT EXISTS ein_last4 VARCHAR(4);

CREATE INDEX IF NOT EXISTS idx_businesses_ein_blind_index
  ON public.businesses (ein_blind_index)
  WHERE ein_blind_index IS NOT NULL;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conname = 'businesses_ein_blind_index_hex'
       AND conrelid = 'public.businesses'::regclass
  ) THEN
    ALTER TABLE public.businesses
      ADD CONSTRAINT businesses_ein_blind_index_hex
      CHECK (ein_blind_index IS NULL OR ein_blind_index ~ '^[0-9a-f]{64}$');
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conname = 'businesses_ein_last4_shape'
       AND conrelid = 'public.businesses'::regclass
  ) THEN
    ALTER TABLE public.businesses
      ADD CONSTRAINT businesses_ein_last4_shape
      CHECK (ein_last4 IS NULL OR ein_last4 ~ '^[A-Za-z0-9]{1,4}$');
  END IF;
END $$;

COMMENT ON COLUMN public.businesses.ein IS
  'Legacy plaintext tax id, dual-read only (D-2441). New writes use ein_encrypted + ein_blind_index + ein_last4; sweeper nulls this column, later checkpoint drops it.';
COMMENT ON COLUMN public.businesses.ein_encrypted IS
  'v2 envelope ciphertext of the business tax id (purpose tax, AAD bound to business id).';
COMMENT ON COLUMN public.businesses.ein_blind_index IS
  'HMAC blind index of the normalized tax id for dedupe/lookup without decryption.';
COMMENT ON COLUMN public.businesses.ein_last4 IS
  'Last 4 alphanumeric characters of the tax id, display only.';
