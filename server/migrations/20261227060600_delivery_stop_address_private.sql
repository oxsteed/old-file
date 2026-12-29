-- Source-disabled typed stored stop address; parent/virtual/quote mirrors unchanged.
CREATE TABLE IF NOT EXISTS public.delivery_stop_address_private (
  stop_id BIGINT PRIMARY KEY REFERENCES public.delivery_job_stops(id) ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED,
  address_encrypted TEXT NOT NULL
);
REVOKE ALL ON TABLE public.delivery_stop_address_private FROM PUBLIC;
CREATE OR REPLACE FUNCTION public.guard_delivery_stop_address_private()
RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN
  IF TG_RELID <> 'public.delivery_stop_address_private'::regclass OR TG_WHEN <> 'BEFORE' OR TG_LEVEL <> 'ROW' THEN
    RAISE EXCEPTION 'Invalid stop address guard context';
  END IF;
  PERFORM 1 FROM public.delivery_jobs j JOIN public.delivery_job_stops s ON s.delivery_job_id=j.id
   WHERE s.id=NEW.stop_id
     AND EXISTS (SELECT 1 FROM public.users u WHERE u.id=j.customer_user_id AND u.deleted_at IS NULL
      AND u.pseudonymized_at IS NULL AND u.is_active IS TRUE AND u.deletion_scheduled_at IS NULL)
     AND (NOT s.is_core OR s.address IS NOT DISTINCT FROM CASE WHEN s.stop_type='pickup' THEN j.origin_address ELSE j.destination_address END)
   FOR SHARE OF j,s;
  IF NOT FOUND THEN RAISE EXCEPTION 'Stop address scope unavailable' USING ERRCODE='23514'; END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS trg_delivery_stop_address_guard ON public.delivery_stop_address_private;
CREATE TRIGGER trg_delivery_stop_address_guard BEFORE INSERT OR UPDATE ON public.delivery_stop_address_private
FOR EACH ROW EXECUTE FUNCTION public.guard_delivery_stop_address_private();
CREATE OR REPLACE FUNCTION public.invalidate_delivery_stop_address_private()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
  IF TG_RELID <> 'public.delivery_job_stops'::regclass OR TG_OP <> 'UPDATE' OR TG_WHEN <> 'AFTER' OR TG_LEVEL <> 'ROW' THEN
    RAISE EXCEPTION 'Invalid stop address invalidation context';
  END IF;
  IF NEW.id IS DISTINCT FROM OLD.id OR NEW.delivery_job_id IS DISTINCT FROM OLD.delivery_job_id
    OR NEW.address IS DISTINCT FROM OLD.address OR NEW.stop_type IS DISTINCT FROM OLD.stop_type OR NEW.is_core IS DISTINCT FROM OLD.is_core
    OR NEW.city IS DISTINCT FROM OLD.city OR NEW.state IS DISTINCT FROM OLD.state OR NEW.country IS DISTINCT FROM OLD.country
    OR NEW.lat IS DISTINCT FROM OLD.lat OR NEW.lng IS DISTINCT FROM OLD.lng THEN
    DELETE FROM public.delivery_stop_address_private WHERE stop_id=OLD.id OR stop_id=NEW.id;
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS trg_delivery_stop_address_invalidate ON public.delivery_job_stops;
CREATE TRIGGER trg_delivery_stop_address_invalidate AFTER UPDATE ON public.delivery_job_stops
FOR EACH ROW EXECUTE FUNCTION public.invalidate_delivery_stop_address_private();
REVOKE ALL ON FUNCTION public.invalidate_delivery_stop_address_private() FROM PUBLIC;
CREATE OR REPLACE FUNCTION public.invalidate_delivery_parent_stop_addresses()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
  IF TG_RELID <> 'public.delivery_jobs'::regclass OR TG_OP <> 'UPDATE' OR TG_WHEN <> 'AFTER' OR TG_LEVEL <> 'ROW' THEN
    RAISE EXCEPTION 'Invalid delivery parent address invalidation context';
  END IF;
  IF NEW.id IS DISTINCT FROM OLD.id OR NEW.customer_user_id IS DISTINCT FROM OLD.customer_user_id
    OR NEW.origin_address IS DISTINCT FROM OLD.origin_address OR NEW.destination_address IS DISTINCT FROM OLD.destination_address THEN
    DELETE FROM public.delivery_stop_address_private p USING public.delivery_job_stops s
     WHERE p.stop_id=s.id AND (s.delivery_job_id=OLD.id OR s.delivery_job_id=NEW.id);
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS trg_delivery_parent_stop_addresses_invalidate ON public.delivery_jobs;
CREATE TRIGGER trg_delivery_parent_stop_addresses_invalidate AFTER UPDATE ON public.delivery_jobs
FOR EACH ROW EXECUTE FUNCTION public.invalidate_delivery_parent_stop_addresses();
REVOKE ALL ON FUNCTION public.invalidate_delivery_parent_stop_addresses() FROM PUBLIC;
COMMENT ON TABLE public.delivery_stop_address_private IS 'Source-disabled exact stored stop address sidecar; parent and virtual source mirrors remain.';
