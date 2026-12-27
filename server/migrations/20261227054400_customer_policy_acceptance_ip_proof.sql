-- Proof-only sidecar for dormant historical business policy acceptances.
-- No new acceptance producer, policy/version mapping or retention change.
CREATE TABLE IF NOT EXISTS public.customer_policy_ip_private (
  acceptance_id UUID PRIMARY KEY REFERENCES public.customer_policy_acceptance(id) ON DELETE CASCADE,
  ip_address_encrypted TEXT NOT NULL
);
REVOKE ALL ON TABLE public.customer_policy_ip_private FROM PUBLIC;
CREATE OR REPLACE FUNCTION public.invalidate_customer_policy_ip_private()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  IF TG_RELID <> 'public.customer_policy_acceptance'::regclass OR TG_OP <> 'UPDATE' THEN
    RAISE EXCEPTION 'invalid customer policy IP context';
  END IF;
  IF NEW.id IS DISTINCT FROM OLD.id OR NEW.customer_id IS DISTINCT FROM OLD.customer_id
    OR NEW.policy_id IS DISTINCT FROM OLD.policy_id
    OR NEW.accepted_at IS DISTINCT FROM OLD.accepted_at OR NEW.created_at IS DISTINCT FROM OLD.created_at
    OR NEW.user_agent::text COLLATE "C" IS DISTINCT FROM OLD.user_agent::text COLLATE "C"
    OR NEW.ip_address::text COLLATE "C" IS DISTINCT FROM OLD.ip_address::text COLLATE "C" THEN
    DELETE FROM public.customer_policy_ip_private WHERE acceptance_id=OLD.id;
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.invalidate_customer_policy_ip_private() FROM PUBLIC;
DROP TRIGGER IF EXISTS trg_customer_policy_ip_private_invalidate ON public.customer_policy_acceptance;
DO $$
BEGIN
  IF (SELECT COUNT(*) FROM pg_attribute WHERE attrelid='public.customer_policy_acceptance'::regclass
    AND NOT attisdropped AND (
      (attname IN ('id','customer_id','policy_id') AND atttypid='uuid'::regtype)
      OR (attname IN ('accepted_at','created_at') AND atttypid='timestamp with time zone'::regtype)
      OR (attname IN ('ip_address','user_agent') AND atttypid IN ('text'::regtype,'character varying'::regtype))
    ))=7 THEN
    CREATE TRIGGER trg_customer_policy_ip_private_invalidate AFTER UPDATE ON public.customer_policy_acceptance
    FOR EACH ROW EXECUTE FUNCTION public.invalidate_customer_policy_ip_private();
  END IF;
END $$;
