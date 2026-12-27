-- Additive payroll-rate sidecar. No automatic sweep, read activation or
-- plaintext removal. Canonical wage arithmetic and history are unchanged.
CREATE TABLE IF NOT EXISTS public.business_member_wage_private (
  membership_id BIGINT PRIMARY KEY REFERENCES public.business_members(id) ON DELETE CASCADE,
  hourly_wage_cents_encrypted TEXT NOT NULL,
  pay_rate_cents_encrypted TEXT NOT NULL
);
CREATE OR REPLACE FUNCTION public.invalidate_business_member_wage_private()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.id IS DISTINCT FROM OLD.id OR NEW.business_id IS DISTINCT FROM OLD.business_id THEN
    RAISE EXCEPTION 'Business membership wage binding is immutable';
  END IF;
  IF NEW.hourly_wage_cents IS DISTINCT FROM OLD.hourly_wage_cents
     OR NEW.pay_rate_cents IS DISTINCT FROM OLD.pay_rate_cents THEN
    DELETE FROM public.business_member_wage_private WHERE membership_id=OLD.id;
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS business_member_wage_private_invalidate ON public.business_members;
CREATE TRIGGER business_member_wage_private_invalidate
AFTER UPDATE OF id,business_id,hourly_wage_cents,pay_rate_cents ON public.business_members
FOR EACH ROW EXECUTE FUNCTION public.invalidate_business_member_wage_private();
