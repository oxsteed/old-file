-- STAGED ONLY: replacement for 20261227051400 AFTER invalidation function.
-- Never run as a migration, never drops fields, never writes identities.
-- The existing sidecar guard and parent-first writer lock remain unchanged.
LOCK TABLE public.users IN ACCESS EXCLUSIVE MODE;
DO $preflight$
BEGIN
  IF EXISTS(SELECT 1 FROM pg_catalog.pg_attribute WHERE attrelid='public.users'::regclass
      AND attname IN ('email','phone') AND attnum>0 AND NOT attisdropped) THEN
    RAISE EXCEPTION 'Contact retirement prerequisite missing' USING ERRCODE='55000';
  END IF;
  IF NOT EXISTS(SELECT 1 FROM pg_catalog.pg_trigger WHERE tgrelid='public.users'::regclass
      AND tgname='trg_users_contact_successor_invalidate' AND NOT tgisinternal AND tgenabled='O'
      AND tgtype=17 AND tgfoid='public.invalidate_users_contact_successor()'::regprocedure) THEN
    RAISE EXCEPTION 'Contact successor trigger prerequisite missing' USING ERRCODE='55000';
  END IF;
  IF EXISTS(SELECT name FROM unnest(ARRAY['id','email_encrypted','phone_encrypted','email_blind_index','phone_blind_index',
      'deleted_at','pseudonymized_at','deletion_finalized_at','original_email_hash','is_internal_contact_domain'])
      AS required(name)
    WHERE NOT EXISTS(SELECT 1 FROM pg_catalog.pg_attribute WHERE attrelid='public.users'::regclass
      AND attname=required.name AND attnum>0 AND NOT attisdropped)) THEN
    RAISE EXCEPTION 'Contact successor source unavailable' USING ERRCODE='55000';
  END IF;
END;
$preflight$;
CREATE OR REPLACE FUNCTION public.invalidate_users_contact_successor()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
BEGIN
  IF TG_RELID <> 'public.users'::regclass OR TG_OP <> 'UPDATE' OR TG_WHEN <> 'AFTER' OR TG_LEVEL <> 'ROW' THEN
    RAISE EXCEPTION 'Invalid contact successor invalidation context';
  END IF;
  -- Compare the exact final stored source tuple after all BEFORE triggers.
  -- Ciphertext rotation, BI change, domain metadata, key erasure and owner
  -- change conservatively revoke; no inferred equivalence/no shadow rebuild.
  IF NEW.id IS DISTINCT FROM OLD.id
     OR NEW.email_encrypted::text COLLATE "C" IS DISTINCT FROM OLD.email_encrypted::text COLLATE "C"
     OR NEW.phone_encrypted::text COLLATE "C" IS DISTINCT FROM OLD.phone_encrypted::text COLLATE "C"
     OR NEW.email_blind_index::text COLLATE "C" IS DISTINCT FROM OLD.email_blind_index::text COLLATE "C"
     OR NEW.phone_blind_index::text COLLATE "C" IS DISTINCT FROM OLD.phone_blind_index::text COLLATE "C"
     OR NEW.deleted_at IS DISTINCT FROM OLD.deleted_at
     OR NEW.pseudonymized_at IS DISTINCT FROM OLD.pseudonymized_at
     OR NEW.deletion_finalized_at IS DISTINCT FROM OLD.deletion_finalized_at
     OR NEW.original_email_hash::text COLLATE "C" IS DISTINCT FROM OLD.original_email_hash::text COLLATE "C"
     OR NEW.is_internal_contact_domain IS DISTINCT FROM OLD.is_internal_contact_domain THEN
    DELETE FROM public.user_contact_successor_indexes WHERE user_id=OLD.id OR user_id=NEW.id;
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.invalidate_users_contact_successor() FROM PUBLIC;
