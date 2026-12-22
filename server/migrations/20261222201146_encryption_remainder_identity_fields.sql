-- Encryption remainder Phase 2 identity-tax slice (spec 6.1/6.4 + 7,
-- D-2501): vehicle plate, drawn signatures, and Verify birth year move
-- to v2 envelope ciphertext. New writes populate only the *_encrypted
-- columns (plus plate blind index + last-4); legacy plaintext columns
-- stay dual-read until the plaintext sweeper converts and nulls every
-- row, and a later checkpoint drops them after the zero-plaintext
-- proof. This migration backfills nothing: conversion needs the keyring
-- and runs as a sweep, never as schema DDL. NOT NULL / length checks on
-- the legacy signature columns are relaxed so new rows can store NULL
-- plaintext beside ciphertext; the application still validates the
-- drawn signature before encrypting it.

ALTER TABLE public.delivery_vehicles
  ADD COLUMN IF NOT EXISTS plate_encrypted TEXT,
  ADD COLUMN IF NOT EXISTS plate_blind_index TEXT,
  ADD COLUMN IF NOT EXISTS plate_last4 VARCHAR(4);

CREATE INDEX IF NOT EXISTS idx_delivery_vehicles_plate_blind_index
  ON public.delivery_vehicles (plate_blind_index)
  WHERE plate_blind_index IS NOT NULL;

ALTER TABLE public.w9_records
  ADD COLUMN IF NOT EXISTS signature_data_encrypted TEXT;
ALTER TABLE public.w9_records
  ALTER COLUMN signature_data DROP NOT NULL;

ALTER TABLE public.work_agreement_signatures
  ADD COLUMN IF NOT EXISTS signature_data_encrypted TEXT;
ALTER TABLE public.work_agreement_signatures
  ALTER COLUMN signature_data DROP NOT NULL;

ALTER TABLE public.work_agreement_change_orders
  ADD COLUMN IF NOT EXISTS proposer_signature_data_encrypted TEXT,
  ADD COLUMN IF NOT EXISTS decider_signature_data_encrypted TEXT;

ALTER TABLE public.verify_identities
  ADD COLUMN IF NOT EXISTS birth_year_encrypted TEXT;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conname = 'delivery_vehicles_plate_blind_index_hex'
       AND conrelid = 'public.delivery_vehicles'::regclass
  ) THEN
    ALTER TABLE public.delivery_vehicles
      ADD CONSTRAINT delivery_vehicles_plate_blind_index_hex
      CHECK (plate_blind_index IS NULL OR plate_blind_index ~ '^[0-9a-f]{64}$');
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conname = 'delivery_vehicles_plate_last4_shape'
       AND conrelid = 'public.delivery_vehicles'::regclass
  ) THEN
    ALTER TABLE public.delivery_vehicles
      ADD CONSTRAINT delivery_vehicles_plate_last4_shape
      CHECK (plate_last4 IS NULL OR plate_last4 ~ '^[A-Za-z0-9]{1,4}$');
  END IF;
END $$;

COMMENT ON COLUMN public.delivery_vehicles.plate IS
  'Legacy plaintext plate, dual-read only (D-2501). New writes use plate_encrypted + plate_blind_index + plate_last4; sweeper nulls this column, later checkpoint drops it.';
COMMENT ON COLUMN public.delivery_vehicles.plate_encrypted IS
  'v2 envelope ciphertext of the vehicle plate (purpose background, AAD bound to owner_user_id).';
COMMENT ON COLUMN public.delivery_vehicles.plate_blind_index IS
  'HMAC blind index of the normalized plate for lookup/dedupe without decryption.';
COMMENT ON COLUMN public.w9_records.signature_data IS
  'Legacy plaintext drawn signature, dual-read only (D-2501). New writes use signature_data_encrypted; sweeper nulls this column.';
COMMENT ON COLUMN public.work_agreement_signatures.signature_data IS
  'Legacy plaintext drawn signature, dual-read only (D-2501). New writes use signature_data_encrypted; sweeper nulls this column.';
COMMENT ON COLUMN public.verify_identities.birth_year IS
  'Legacy plaintext birth year, dual-read only (D-2501). New writes use birth_year_encrypted; sweeper nulls this column.';
