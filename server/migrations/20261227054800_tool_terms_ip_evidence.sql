-- Additive retained tool-terms IP shadow. Null renter booking evidence
-- stays null; explicit terms hash remains exact. No consent/invoice change.
CREATE TABLE IF NOT EXISTS public.tool_terms_ip_private (
  acceptance_id BIGINT PRIMARY KEY REFERENCES public.tool_rental_terms_acceptance(id) ON DELETE CASCADE,
  ip_address_encrypted TEXT NOT NULL
);
REVOKE ALL ON TABLE public.tool_terms_ip_private FROM PUBLIC;
CREATE OR REPLACE FUNCTION public.invalidate_tool_terms_ip_private()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  IF TG_RELID <> 'public.tool_rental_terms_acceptance'::regclass OR TG_OP <> 'UPDATE' THEN
    RAISE EXCEPTION 'invalid tool terms IP context';
  END IF;
  IF NEW.id IS DISTINCT FROM OLD.id OR NEW.user_id IS DISTINCT FROM OLD.user_id
     OR NEW.booking_id IS DISTINCT FROM OLD.booking_id OR NEW.accepted_at IS DISTINCT FROM OLD.accepted_at
     OR NEW.user_role::text COLLATE "C" IS DISTINCT FROM OLD.user_role::text COLLATE "C"
     OR NEW.terms_version::text COLLATE "C" IS DISTINCT FROM OLD.terms_version::text COLLATE "C"
     OR NEW.user_agent::text COLLATE "C" IS DISTINCT FROM OLD.user_agent::text COLLATE "C"
     OR NEW.ip_address::text COLLATE "C" IS DISTINCT FROM OLD.ip_address::text COLLATE "C" THEN
    DELETE FROM public.tool_terms_ip_private WHERE acceptance_id=OLD.id;
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.invalidate_tool_terms_ip_private() FROM PUBLIC;
DROP TRIGGER IF EXISTS trg_tool_terms_ip_private_invalidate ON public.tool_rental_terms_acceptance;
DO $$
BEGIN
  IF (SELECT COUNT(*) FROM pg_attribute WHERE attrelid='public.tool_rental_terms_acceptance'::regclass
    AND NOT attisdropped AND (
      (attname IN ('id','booking_id') AND atttypid='bigint'::regtype)
      OR (attname='user_id' AND atttypid='uuid'::regtype)
      OR (attname='accepted_at' AND atttypid IN ('timestamp with time zone'::regtype,'timestamp without time zone'::regtype))
      OR (attname IN ('user_role','terms_version','user_agent','ip_address') AND atttypid IN ('text'::regtype,'character varying'::regtype))
    ))=8 THEN
    CREATE TRIGGER trg_tool_terms_ip_private_invalidate AFTER UPDATE ON public.tool_rental_terms_acceptance
    FOR EACH ROW EXECUTE FUNCTION public.invalidate_tool_terms_ip_private();
  END IF;
END $$;
