-- Additive private copy of retained login-agreement IP evidence. No change
-- to signer, timestamps, consent records, auth decisions, or retention.
CREATE TABLE IF NOT EXISTS public.login_agreement_ip_private (
  agreement_id BIGINT PRIMARY KEY REFERENCES public.login_agreements(id) ON DELETE CASCADE,
  ip_address_encrypted TEXT NOT NULL
);
REVOKE ALL ON TABLE public.login_agreement_ip_private FROM PUBLIC;
CREATE OR REPLACE FUNCTION public.invalidate_login_agreement_ip_private()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  IF TG_RELID <> 'public.login_agreements'::regclass OR TG_OP <> 'UPDATE' THEN
    RAISE EXCEPTION 'invalid login agreement shadow context';
  END IF;
  IF NEW.id IS DISTINCT FROM OLD.id OR NEW.user_id IS DISTINCT FROM OLD.user_id
     OR NEW.agreed_at IS DISTINCT FROM OLD.agreed_at
     OR NEW.full_name::text COLLATE "C" IS DISTINCT FROM OLD.full_name::text COLLATE "C"
     OR NEW.user_agent COLLATE "C" IS DISTINCT FROM OLD.user_agent COLLATE "C"
     OR NEW.ip_address::text COLLATE "C" IS DISTINCT FROM OLD.ip_address::text COLLATE "C" THEN
    DELETE FROM public.login_agreement_ip_private WHERE agreement_id=OLD.id;
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.invalidate_login_agreement_ip_private() FROM PUBLIC;
DROP TRIGGER IF EXISTS trg_login_agreement_ip_private_invalidate ON public.login_agreements;
CREATE TRIGGER trg_login_agreement_ip_private_invalidate
AFTER UPDATE ON public.login_agreements FOR EACH ROW
EXECUTE FUNCTION public.invalidate_login_agreement_ip_private();
