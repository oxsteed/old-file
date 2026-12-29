-- Additive private street fields only; ZIP, geography and grouping unchanged.
CREATE TABLE IF NOT EXISTS public.user_profile_street_private (
  user_id UUID PRIMARY KEY REFERENCES public.users(id) ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED,
  address_line1_encrypted TEXT NOT NULL,
  address_line2_encrypted TEXT NOT NULL
);
REVOKE ALL ON TABLE public.user_profile_street_private FROM PUBLIC;
CREATE OR REPLACE FUNCTION public.guard_user_profile_street_private()
RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN
  IF TG_RELID <> 'public.user_profile_street_private'::regclass OR TG_WHEN <> 'BEFORE' OR TG_LEVEL <> 'ROW' THEN
    RAISE EXCEPTION 'Invalid profile street guard context';
  END IF;
  PERFORM 1 FROM public.users u WHERE u.id=NEW.user_id AND u.deleted_at IS NULL AND u.pseudonymized_at IS NULL
    AND u.is_active IS TRUE AND u.deletion_scheduled_at IS NULL FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Profile street source unavailable' USING ERRCODE='23514'; END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS trg_user_profile_street_guard ON public.user_profile_street_private;
CREATE TRIGGER trg_user_profile_street_guard BEFORE INSERT OR UPDATE ON public.user_profile_street_private
FOR EACH ROW EXECUTE FUNCTION public.guard_user_profile_street_private();
CREATE OR REPLACE FUNCTION public.invalidate_user_profile_street_private()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
  IF TG_RELID <> 'public.users'::regclass OR TG_OP <> 'UPDATE' OR TG_WHEN <> 'AFTER' OR TG_LEVEL <> 'ROW' THEN
    RAISE EXCEPTION 'Invalid profile street invalidation context';
  END IF;
  IF NEW.id IS DISTINCT FROM OLD.id
    OR NEW.address_line1 IS DISTINCT FROM OLD.address_line1
    OR NEW.address_line2 IS DISTINCT FROM OLD.address_line2
    OR NEW.deleted_at IS DISTINCT FROM OLD.deleted_at
    OR NEW.pseudonymized_at IS DISTINCT FROM OLD.pseudonymized_at
    OR NEW.is_active IS DISTINCT FROM OLD.is_active
    OR NEW.deletion_scheduled_at IS DISTINCT FROM OLD.deletion_scheduled_at THEN
    DELETE FROM public.user_profile_street_private WHERE user_id=OLD.id OR user_id=NEW.id;
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS trg_user_profile_street_invalidate ON public.users;
CREATE TRIGGER trg_user_profile_street_invalidate AFTER UPDATE ON public.users
FOR EACH ROW EXECUTE FUNCTION public.invalidate_user_profile_street_private();
REVOKE ALL ON FUNCTION public.invalidate_user_profile_street_private() FROM PUBLIC;
COMMENT ON TABLE public.user_profile_street_private IS 'Source-disabled exact typed street sidecar; no ZIP, geography, reader or erasure policy change.';
