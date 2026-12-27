-- Additive source-disabled standalone appointment address sidecar, no access/scheduling/payment policy changes.
CREATE TABLE IF NOT EXISTS public.appointment_address_private (
  appointment_id BIGINT PRIMARY KEY REFERENCES public.appointments(id) ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED,
  location_address_encrypted TEXT NOT NULL,
  address_unit_encrypted TEXT NOT NULL
);
REVOKE ALL ON TABLE public.appointment_address_private FROM PUBLIC;
CREATE OR REPLACE FUNCTION public.guard_appointment_address_private()
RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN
  IF TG_RELID <> 'public.appointment_address_private'::regclass OR TG_WHEN <> 'BEFORE' OR TG_LEVEL <> 'ROW' THEN
    RAISE EXCEPTION 'Invalid appointment address guard context';
  END IF;
  PERFORM 1 FROM public.appointments a WHERE a.id=NEW.appointment_id
    AND a.source='user' AND a.created_by_user_id=a.customer_id AND a.job_id IS NULL AND a.business_id IS NULL
    AND a.ai_thread_id IS NULL AND a.guest_name IS NULL AND a.guest_email IS NULL AND a.guest_phone IS NULL
    AND a.customer_id NOT IN ('00000000-0000-4000-8000-000000000001'::uuid,'00000000-0000-0000-0000-000000000001'::uuid)
    AND a.helper_id NOT IN ('00000000-0000-4000-8000-000000000001'::uuid,'00000000-0000-0000-0000-000000000001'::uuid)
    AND a.helper_id<>a.customer_id
    AND EXISTS (SELECT 1 FROM public.users u WHERE u.id=a.customer_id AND u.is_active IS TRUE AND u.deleted_at IS NULL AND u.pseudonymized_at IS NULL AND u.deletion_scheduled_at IS NULL)
    AND EXISTS (SELECT 1 FROM public.users u WHERE u.id=a.helper_id AND u.is_active IS TRUE AND u.deleted_at IS NULL AND u.pseudonymized_at IS NULL AND u.deletion_scheduled_at IS NULL)
    FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Appointment address scope unavailable' USING ERRCODE='23514'; END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS trg_appointment_address_guard ON public.appointment_address_private;
CREATE TRIGGER trg_appointment_address_guard BEFORE INSERT OR UPDATE ON public.appointment_address_private
FOR EACH ROW EXECUTE FUNCTION public.guard_appointment_address_private();
CREATE OR REPLACE FUNCTION public.invalidate_appointment_address_private()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
  IF TG_RELID <> 'public.appointments'::regclass OR TG_OP <> 'UPDATE' OR TG_WHEN <> 'AFTER' OR TG_LEVEL <> 'ROW' THEN
    RAISE EXCEPTION 'Invalid appointment address invalidation context';
  END IF;
  IF NEW.id IS DISTINCT FROM OLD.id OR NEW.customer_id IS DISTINCT FROM OLD.customer_id OR NEW.helper_id IS DISTINCT FROM OLD.helper_id
    OR NEW.created_by_user_id IS DISTINCT FROM OLD.created_by_user_id OR NEW.job_id IS DISTINCT FROM OLD.job_id OR NEW.business_id IS DISTINCT FROM OLD.business_id
    OR NEW.source IS DISTINCT FROM OLD.source OR NEW.ai_thread_id IS DISTINCT FROM OLD.ai_thread_id
    OR NEW.guest_name IS DISTINCT FROM OLD.guest_name OR NEW.guest_email IS DISTINCT FROM OLD.guest_email OR NEW.guest_phone IS DISTINCT FROM OLD.guest_phone
    OR NEW.location_address IS DISTINCT FROM OLD.location_address OR NEW.address_unit IS DISTINCT FROM OLD.address_unit
    OR NEW.location_lat IS DISTINCT FROM OLD.location_lat OR NEW.location_lng IS DISTINCT FROM OLD.location_lng THEN
    DELETE FROM public.appointment_address_private WHERE appointment_id=OLD.id OR appointment_id=NEW.id;
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS trg_appointment_address_invalidate ON public.appointments;
CREATE TRIGGER trg_appointment_address_invalidate AFTER UPDATE ON public.appointments
FOR EACH ROW EXECUTE FUNCTION public.invalidate_appointment_address_private();
REVOKE ALL ON FUNCTION public.invalidate_appointment_address_private() FROM PUBLIC;
COMMENT ON TABLE public.appointment_address_private IS 'Source-disabled exact typed standalone personal appointment address and unit; linked/guest/business scopes pending.';
