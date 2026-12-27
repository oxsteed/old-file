-- Additive typed private address and postal mirrors; no coordinate or legacy mutation.
CREATE TABLE IF NOT EXISTS public.user_home_address_private (
  home_id BIGINT PRIMARY KEY REFERENCES public.user_homes(id) ON DELETE CASCADE,
  address_encrypted TEXT NOT NULL,
  zip_encrypted TEXT NOT NULL
);
CREATE OR REPLACE FUNCTION public.invalidate_user_home_address_private()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.user_id IS DISTINCT FROM OLD.user_id
     OR NEW.address IS DISTINCT FROM OLD.address
     OR NEW.zip IS DISTINCT FROM OLD.zip THEN
    DELETE FROM public.user_home_address_private WHERE home_id=OLD.id;
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS trg_user_home_address_private_invalidate ON public.user_homes;
CREATE TRIGGER trg_user_home_address_private_invalidate
AFTER UPDATE OF user_id,address,zip ON public.user_homes
FOR EACH ROW EXECUTE FUNCTION public.invalidate_user_home_address_private();
