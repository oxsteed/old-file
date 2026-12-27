-- Additive store-assignment pay rate shadow. No rate, period, currency,
-- scope, payroll calculation or historical snapshot is rewritten.
CREATE TABLE IF NOT EXISTS public.restaurant_location_rate_private (
  assignment_id BIGINT PRIMARY KEY REFERENCES public.restaurant_location_memberships(id) ON DELETE CASCADE,
  pay_rate_cents_encrypted TEXT NOT NULL
);
REVOKE ALL ON TABLE public.restaurant_location_rate_private FROM PUBLIC;
CREATE OR REPLACE FUNCTION public.invalidate_restaurant_location_rate_private()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  IF TG_RELID <> 'public.restaurant_location_memberships'::regclass OR TG_OP <> 'UPDATE' THEN
    RAISE EXCEPTION 'invalid location rate shadow context';
  END IF;
  IF NEW.id IS DISTINCT FROM OLD.id OR NEW.restaurant_id IS DISTINCT FROM OLD.restaurant_id
    OR NEW.location_id IS DISTINCT FROM OLD.location_id OR NEW.membership_id IS DISTINCT FROM OLD.membership_id
    OR NEW.pay_rate_cents IS DISTINCT FROM OLD.pay_rate_cents
    OR NEW.pay_rate_period::text COLLATE "C" IS DISTINCT FROM OLD.pay_rate_period::text COLLATE "C" THEN
    DELETE FROM public.restaurant_location_rate_private WHERE assignment_id=OLD.id;
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.invalidate_restaurant_location_rate_private() FROM PUBLIC;
DROP TRIGGER IF EXISTS trg_restaurant_location_rate_private_invalidate ON public.restaurant_location_memberships;
DO $$
BEGIN
  IF (SELECT COUNT(*) FROM pg_attribute WHERE attrelid='public.restaurant_location_memberships'::regclass AND NOT attisdropped AND (
      (attname IN ('id','restaurant_id','location_id','membership_id') AND atttypid='bigint'::regtype)
      OR (attname='pay_rate_cents' AND atttypid='integer'::regtype)
      OR (attname='pay_rate_period' AND atttypid IN ('text'::regtype,'character varying'::regtype))
  ))=6 THEN
    CREATE TRIGGER trg_restaurant_location_rate_private_invalidate AFTER UPDATE ON public.restaurant_location_memberships
    FOR EACH ROW EXECUTE FUNCTION public.invalidate_restaurant_location_rate_private();
  END IF;
END $$;
