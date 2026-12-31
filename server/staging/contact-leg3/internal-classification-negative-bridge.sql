-- STAGED ONLY: deliberately non-operational negative bridge. No production
-- canonical writer authority is established. It would block new accounts and
-- email changes, so it MUST NOT be installed as an application release.
LOCK TABLE public.users IN ACCESS EXCLUSIVE MODE;
DO $preflight$
BEGIN
  IF EXISTS(SELECT 1 FROM pg_catalog.pg_attribute WHERE attrelid='public.users'::regclass
      AND attname IN ('email','phone') AND attnum>0 AND NOT attisdropped) THEN
    RAISE EXCEPTION 'Contact retirement prerequisite missing' USING ERRCODE='55000';
  END IF;
  -- The old UPDATE OF email trigger is dependent on a removed column. A
  -- future controlled transaction must prove exact prior binding before
  -- removing that trigger. Do not silently replace an unexpected survivor.
  IF EXISTS(SELECT 1 FROM pg_catalog.pg_trigger WHERE tgrelid='public.users'::regclass
      AND tgname='trg_users_internal_system_classification') OR
      pg_catalog.to_regprocedure('public.derive_users_internal_system_classification()') IS NULL THEN
    RAISE EXCEPTION 'Contact classification predecessor scope unavailable' USING ERRCODE='55000';
  END IF;
  IF EXISTS (SELECT name FROM unnest(ARRAY['id','email_encrypted','email_blind_index','is_internal_contact_domain',
        'deleted_at','pseudonymized_at','deletion_finalized_at']) AS required(name)
      WHERE NOT EXISTS(SELECT 1 FROM pg_catalog.pg_attribute WHERE attrelid='public.users'::regclass
        AND attname=required.name AND attnum>0 AND NOT attisdropped AND attgenerated='')) THEN
    RAISE EXCEPTION 'Contact classification source unavailable' USING ERRCODE='55000';
  END IF;
END;
$preflight$;
CREATE OR REPLACE FUNCTION public.derive_users_internal_system_classification()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS $$
BEGIN
  IF TG_RELID <> 'public.users'::regclass OR TG_WHEN <> 'BEFORE' OR TG_LEVEL <> 'ROW'
    OR TG_OP NOT IN ('INSERT','UPDATE') THEN
    RAISE EXCEPTION 'Invalid classification trigger context';
  END IF;
  -- No trusted encrypted-only new account or email-change writer has been
  -- established. A flag, valid-looking ciphertext, or BI cannot prove the
  -- domain suffix. Even a same-BI re-encryption may be forged.
  IF TG_OP='INSERT' THEN
    RAISE EXCEPTION 'Canonical contact classification authority unavailable' USING ERRCODE='55000';
  END IF;
  IF NEW.id IS DISTINCT FROM OLD.id THEN
    RAISE EXCEPTION 'Canonical contact identity authority unavailable' USING ERRCODE='55000';
  END IF;
  IF (OLD.deleted_at IS NOT NULL OR OLD.pseudonymized_at IS NOT NULL OR OLD.deletion_finalized_at IS NOT NULL)
      AND NEW.deleted_at IS NULL AND NEW.pseudonymized_at IS NULL AND NEW.deletion_finalized_at IS NULL THEN
    RAISE EXCEPTION 'Canonical contact restoration authority unavailable' USING ERRCODE='55000';
  END IF;
  IF (NEW.email_encrypted::text COLLATE "C",NEW.email_blind_index::text COLLATE "C",
      NEW.is_internal_contact_domain) IS NOT DISTINCT FROM
     (OLD.email_encrypted::text COLLATE "C",OLD.email_blind_index::text COLLATE "C",
      OLD.is_internal_contact_domain) THEN
    RETURN NEW;
  END IF;
  -- Explicit source erasure may clear both email representations and
  -- classification together only for a tombstoned account. This does not
  -- authorize erasure or clear anything automatically; a NULL classification
  -- proves no domain. Strict readers already fail closed on NULL.
  IF NEW.email_encrypted IS NULL AND NEW.email_blind_index IS NULL
      AND NEW.is_internal_contact_domain IS NULL
      AND (NEW.deleted_at IS NOT NULL OR NEW.pseudonymized_at IS NOT NULL OR NEW.deletion_finalized_at IS NOT NULL) THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'Canonical contact classification authority unavailable' USING ERRCODE='55000';
END $$;
REVOKE ALL ON FUNCTION public.derive_users_internal_system_classification() FROM PUBLIC;
CREATE TRIGGER trg_users_internal_system_classification BEFORE INSERT OR UPDATE ON public.users
FOR EACH ROW EXECUTE FUNCTION public.derive_users_internal_system_classification();
