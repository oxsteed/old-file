-- Source-disabled identity name shadow; no provider, receipt or eligibility change.
CREATE TABLE public.identity_verified_name_private (
  verification_id INTEGER PRIMARY KEY REFERENCES public.identity_verifications(id) ON DELETE CASCADE,
  verified_name_encrypted TEXT NOT NULL
);
REVOKE ALL ON TABLE public.identity_verified_name_private FROM PUBLIC;
CREATE FUNCTION public.invalidate_identity_verified_name_private() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $function$
BEGIN
  IF TG_RELID <> 'public.identity_verifications'::regclass OR TG_OP <> 'UPDATE' THEN
    RAISE EXCEPTION 'invalid identity name shadow trigger context';
  END IF;
  IF ROW(NEW.id, NEW.user_id, NEW.provider COLLATE "C",
      NEW.stripe_verification_session_id::text COLLATE "C", NEW.didit_session_id::text COLLATE "C",
      NEW.provider_session_id COLLATE "C", NEW.person_public_id COLLATE "C", NEW.provider_identity_hash COLLATE "C",
      NEW.status::text COLLATE "C", NEW.document_type::text COLLATE "C", NEW.last_event_created_at,
      NEW.verified_name::text COLLATE "C")
    IS DISTINCT FROM
    ROW(OLD.id, OLD.user_id, OLD.provider COLLATE "C",
      OLD.stripe_verification_session_id::text COLLATE "C", OLD.didit_session_id::text COLLATE "C",
      OLD.provider_session_id COLLATE "C", OLD.person_public_id COLLATE "C", OLD.provider_identity_hash COLLATE "C",
      OLD.status::text COLLATE "C", OLD.document_type::text COLLATE "C", OLD.last_event_created_at,
      OLD.verified_name::text COLLATE "C") THEN
    DELETE FROM public.identity_verified_name_private WHERE verification_id=OLD.id;
  END IF;
  RETURN NEW;
END;
$function$;
REVOKE ALL ON FUNCTION public.invalidate_identity_verified_name_private() FROM PUBLIC;
CREATE TRIGGER trg_identity_verified_name_private_invalidate
 AFTER UPDATE ON public.identity_verifications
 FOR EACH ROW EXECUTE FUNCTION public.invalidate_identity_verified_name_private();
