-- Phase2 dormant legacy user provider identifiers. Additive only: this
-- sidecar avoids growing wildcard users DTOs. No automatic copy or drop.
CREATE TABLE IF NOT EXISTS public.user_legacy_background_identity (
  user_id UUID PRIMARY KEY REFERENCES public.users(id) ON DELETE CASCADE,
  background_check_id_encrypted TEXT NOT NULL,
  background_check_report_id_encrypted TEXT NOT NULL,
  archived_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (background_check_id_encrypted LIKE 'v2.%'),
  CHECK (background_check_report_id_encrypted LIKE 'v2.%')
);

-- Match explicit retained-admin recovery semantics (165 and finalization
-- migration). An active row with inconsistent self/finalized/scheduled
-- deletion evidence is NOT assumed eligible.
CREATE OR REPLACE FUNCTION public.user_legacy_background_archive_eligible(
  p_deleted_at TIMESTAMPTZ,p_deletion_type TEXT,p_deletion_scheduled_at TIMESTAMPTZ,
  p_deletion_finalized_at TIMESTAMPTZ,p_original_email_hash TEXT,p_as_of TIMESTAMPTZ)
RETURNS BOOLEAN LANGUAGE SQL IMMUTABLE AS $$
  SELECT COALESCE(
    p_deletion_finalized_at IS NULL AND (
      (p_deleted_at IS NULL AND p_deletion_scheduled_at IS NULL AND p_deletion_type IS DISTINCT FROM 'self')
      OR (p_deleted_at IS NOT NULL AND p_deletion_type='admin'
          AND p_deletion_scheduled_at>p_as_of AND p_original_email_hash ~* '^[0-9a-f]{64}$')
    ),FALSE)
$$;

-- Derived-copy invalidation only, no user/background/provider write.
-- Erasure and hard-delete remain key-independent. Expiry without an update
-- is reported by the owner verifier; it never silently certifies coverage.
CREATE OR REPLACE FUNCTION public.invalidate_user_legacy_background_archive()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.background_check_id IS DISTINCT FROM OLD.background_check_id
     OR NEW.background_check_report_id IS DISTINCT FROM OLD.background_check_report_id
     OR NOT public.user_legacy_background_archive_eligible(
        NEW.deleted_at,NEW.deletion_type,NEW.deletion_scheduled_at,NEW.deletion_finalized_at,
        NEW.original_email_hash,clock_timestamp()) THEN
    DELETE FROM public.user_legacy_background_identity WHERE user_id=NEW.id;
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS trg_invalidate_user_legacy_background_archive ON public.users;
CREATE TRIGGER trg_invalidate_user_legacy_background_archive
  AFTER UPDATE OF background_check_id,background_check_report_id,deleted_at,deletion_type,
    deletion_scheduled_at,deletion_finalized_at,original_email_hash ON public.users
  FOR EACH ROW EXECUTE FUNCTION public.invalidate_user_legacy_background_archive();
