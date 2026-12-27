-- Additive per-draft UUID private address; expiry/delete cascades, no source mutation.
CREATE TABLE IF NOT EXISTS public.pending_registration_address_private (
  registration_id UUID PRIMARY KEY REFERENCES public.pending_registrations(id) ON DELETE CASCADE,
  address_line1_encrypted TEXT NOT NULL,
  zip_code_encrypted TEXT NOT NULL
);
CREATE OR REPLACE FUNCTION public.invalidate_pending_registration_address_private()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.address_line1 IS DISTINCT FROM OLD.address_line1 OR NEW.zip_code IS DISTINCT FROM OLD.zip_code THEN
    DELETE FROM public.pending_registration_address_private WHERE registration_id=OLD.id;
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS trg_pending_registration_address_private_invalidate ON public.pending_registrations;
CREATE TRIGGER trg_pending_registration_address_private_invalidate
AFTER UPDATE OF address_line1,zip_code ON public.pending_registrations
FOR EACH ROW EXECUTE FUNCTION public.invalidate_pending_registration_address_private();
