-- Code-only address sidecar for retained W9 tax records. No original
-- legal evidence, timestamps, signature, TIN, or completion flags changed.
CREATE TABLE IF NOT EXISTS public.w9_address_private (
  w9_record_id INTEGER PRIMARY KEY REFERENCES public.w9_records(id) ON DELETE CASCADE,
  address_encrypted TEXT NOT NULL
);

-- An old/external change to canonical address or owner invalidates only
-- the derived copy; the original W9 edit and its evidence stay intact.
CREATE OR REPLACE FUNCTION public.invalidate_w9_address_private()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.address IS DISTINCT FROM OLD.address OR NEW.user_id IS DISTINCT FROM OLD.user_id THEN
    DELETE FROM public.w9_address_private WHERE w9_record_id = OLD.id;
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS trg_w9_address_private_invalidate ON public.w9_records;
CREATE TRIGGER trg_w9_address_private_invalidate
AFTER UPDATE OF address, user_id ON public.w9_records
FOR EACH ROW EXECUTE FUNCTION public.invalidate_w9_address_private();
