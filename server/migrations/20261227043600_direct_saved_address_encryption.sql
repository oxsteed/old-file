-- Private Direct saved-location address mirrors; leave geography,
-- default selection, royalty and all original address fields unchanged.
CREATE TABLE IF NOT EXISTS public.direct_location_address_private (
  location_id BIGINT PRIMARY KEY REFERENCES public.direct_customer_locations(id) ON DELETE CASCADE,
  address_line1_encrypted TEXT NOT NULL,
  address_line2_encrypted TEXT NOT NULL,
  postal_code_encrypted TEXT NOT NULL
);
CREATE OR REPLACE FUNCTION public.invalidate_direct_location_address_private()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.user_id IS DISTINCT FROM OLD.user_id
     OR NEW.address_line1 IS DISTINCT FROM OLD.address_line1
     OR NEW.address_line2 IS DISTINCT FROM OLD.address_line2
     OR NEW.postal_code IS DISTINCT FROM OLD.postal_code THEN
    DELETE FROM public.direct_location_address_private WHERE location_id=OLD.id;
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS trg_direct_location_address_private_invalidate ON public.direct_customer_locations;
CREATE TRIGGER trg_direct_location_address_private_invalidate
AFTER UPDATE OF user_id,address_line1,address_line2,postal_code ON public.direct_customer_locations
FOR EACH ROW EXECUTE FUNCTION public.invalidate_direct_location_address_private();
