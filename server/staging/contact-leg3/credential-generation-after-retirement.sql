-- STAGED ONLY successor to the landed 20261231003910 trigger.
-- Not a migration; no DROP COLUMN, UPDATE, backfill, or credential sweep.
-- Run only *inside* a future independently authorized atomic retirement
-- transaction after the legacy columns are already gone and writers fenced.
LOCK TABLE public.users IN ACCESS EXCLUSIVE MODE;
DO $preflight$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_catalog.pg_attribute WHERE attrelid='public.users'::regclass
      AND attname IN ('email','phone') AND attnum>0 AND NOT attisdropped) THEN
    RAISE EXCEPTION 'Contact retirement prerequisite missing' USING ERRCODE='55000';
  END IF;
  -- The generated phone bridge cannot be read from BEFORE triggers.
  -- Its expression must first have been removed in a separate verified step.
  IF (SELECT count(*) FROM pg_catalog.pg_attribute WHERE attrelid='public.users'::regclass
      AND attname IN ('is_internal_contact_domain','contact_phone_us_shape')
      AND attnum>0 AND NOT attisdropped AND attgenerated='') <> 2 THEN
    RAISE EXCEPTION 'Contact metadata successor unavailable' USING ERRCODE='55000';
  END IF;
  IF EXISTS (
    SELECT name FROM unnest(ARRAY['id','email_encrypted','phone_encrypted','email_blind_index','phone_blind_index',
      'phone_number','phone_e164','phone_verified','phone_verified_at','is_active','deleted_at','pseudonymized_at',
      'deletion_finalized_at','email_verified','contact_credential_generation','otp_code','otp_expires_at',
      'reset_token','reset_token_expires','otp_attempts','otp_locked_until','otp_last_sent_at']) AS required(name)
    WHERE NOT EXISTS (SELECT 1 FROM pg_catalog.pg_attribute
      WHERE attrelid='public.users'::regclass AND attname=required.name AND attnum>0 AND NOT attisdropped)
  ) THEN
    RAISE EXCEPTION 'Contact credential source scope unavailable' USING ERRCODE='55000';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_trigger WHERE tgrelid='public.users'::regclass
      AND tgname='users_invalidate_contact_credentials' AND NOT tgisinternal
      AND tgenabled='O' AND tgtype=23
      AND tgfoid='public.users_invalidate_contact_credentials()'::regprocedure) THEN
    RAISE EXCEPTION 'Contact generation trigger prerequisite missing' USING ERRCODE='55000';
  END IF;
END;
$preflight$;

CREATE OR REPLACE FUNCTION public.users_invalidate_contact_credentials() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,pg_temp AS $function$
BEGIN
  IF TG_RELID <> 'public.users'::regclass OR TG_WHEN <> 'BEFORE' OR TG_LEVEL <> 'ROW'
    OR TG_OP NOT IN ('INSERT','UPDATE') THEN
    RAISE EXCEPTION 'Invalid contact generation trigger context';
  END IF;
  IF TG_OP='INSERT' THEN
    NEW.contact_credential_generation := 0;
    RETURN NEW;
  END IF;
  -- Exact stored values, never an inferred match of ciphertext or BI.
  -- Conservative invalidation includes same-contact re-encryption, owner
  -- identity, derived route metadata and both retained verified-phone aliases.
  -- The aliases are not claimed encrypted; their retirement is independent.
  IF ROW(NEW.id, NEW.email_encrypted::text COLLATE "C",NEW.phone_encrypted::text COLLATE "C",
         NEW.email_blind_index::text COLLATE "C",NEW.phone_blind_index::text COLLATE "C",
         NEW.phone_number::text COLLATE "C",NEW.phone_e164::text COLLATE "C",
         NEW.phone_verified,NEW.phone_verified_at,NEW.is_internal_contact_domain,NEW.contact_phone_us_shape,
         NEW.is_active,NEW.deleted_at,NEW.pseudonymized_at,NEW.deletion_finalized_at)
     IS DISTINCT FROM
     ROW(OLD.id, OLD.email_encrypted::text COLLATE "C",OLD.phone_encrypted::text COLLATE "C",
         OLD.email_blind_index::text COLLATE "C",OLD.phone_blind_index::text COLLATE "C",
         OLD.phone_number::text COLLATE "C",OLD.phone_e164::text COLLATE "C",
         OLD.phone_verified,OLD.phone_verified_at,OLD.is_internal_contact_domain,OLD.contact_phone_us_shape,
         OLD.is_active,OLD.deleted_at,OLD.pseudonymized_at,OLD.deletion_finalized_at)
     OR (OLD.email_verified IS TRUE AND NEW.email_verified IS NOT TRUE) THEN
    NEW.contact_credential_generation := OLD.contact_credential_generation + 1;
    NEW.otp_code := NULL;
    NEW.otp_expires_at := NULL;
    NEW.reset_token := NULL;
    NEW.reset_token_expires := NULL;
    NEW.otp_attempts := OLD.otp_attempts;
    NEW.otp_locked_until := OLD.otp_locked_until;
    NEW.otp_last_sent_at := OLD.otp_last_sent_at;
  ELSE
    NEW.contact_credential_generation := OLD.contact_credential_generation;
  END IF;
  RETURN NEW;
END;
$function$;
REVOKE ALL ON FUNCTION public.users_invalidate_contact_credentials() FROM PUBLIC;
