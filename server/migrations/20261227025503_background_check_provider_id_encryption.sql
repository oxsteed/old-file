-- Phase2 background-check provider identifiers. Additive, no sweep or drop.
ALTER TABLE public.background_checks
  ADD COLUMN IF NOT EXISTS checkr_candidate_id_encrypted TEXT,
  ADD COLUMN IF NOT EXISTS checkr_candidate_id_blind_index TEXT,
  ADD COLUMN IF NOT EXISTS checkr_candidate_id_present BOOLEAN,
  ADD COLUMN IF NOT EXISTS checkr_invitation_id_encrypted TEXT,
  ADD COLUMN IF NOT EXISTS checkr_invitation_id_present BOOLEAN,
  ADD COLUMN IF NOT EXISTS checkr_report_id_encrypted TEXT,
  ADD COLUMN IF NOT EXISTS checkr_report_id_present BOOLEAN;
CREATE UNIQUE INDEX IF NOT EXISTS idx_bg_checks_checkr_blind
  ON public.background_checks(checkr_candidate_id_blind_index);
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public.background_checks'::regclass AND conname='bg_candidate_encryption_presence') THEN
    ALTER TABLE public.background_checks ADD CONSTRAINT bg_candidate_encryption_presence CHECK (
      checkr_candidate_id_present IS NULL OR
      (checkr_candidate_id_present = (checkr_candidate_id_encrypted IS NOT NULL) AND
       checkr_candidate_id_present = (checkr_candidate_id_blind_index IS NOT NULL)));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public.background_checks'::regclass AND conname='bg_invitation_encryption_presence') THEN
    ALTER TABLE public.background_checks ADD CONSTRAINT bg_invitation_encryption_presence
      CHECK (checkr_invitation_id_present IS NULL OR checkr_invitation_id_present = (checkr_invitation_id_encrypted IS NOT NULL));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public.background_checks'::regclass AND conname='bg_report_encryption_presence') THEN
    ALTER TABLE public.background_checks ADD CONSTRAINT bg_report_encryption_presence
      CHECK (checkr_report_id_present IS NULL OR checkr_report_id_present = (checkr_report_id_encrypted IS NOT NULL));
  END IF;
END $$;
