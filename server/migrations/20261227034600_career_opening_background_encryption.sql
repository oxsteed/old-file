-- Additive private sidecar: no public DTO changes, no automatic population.
CREATE TABLE IF NOT EXISTS public.career_opening_background_private (
  opening_id BIGINT PRIMARY KEY REFERENCES public.career_openings(id) ON DELETE CASCADE,
  background_check_package_encrypted TEXT NOT NULL,
  background_check_reason_encrypted TEXT NOT NULL
);
-- Legacy writers must not leave stale derived copies. A staged writer
-- recreates both authenticated values in the same transaction. Do not touch
-- any canonical value, status, timestamp, or provider workflow.
CREATE OR REPLACE FUNCTION public.invalidate_career_opening_background_private()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.id IS DISTINCT FROM OLD.id THEN
    RAISE EXCEPTION 'Career opening identity is immutable';
  END IF;
  IF NEW.background_check_package IS DISTINCT FROM OLD.background_check_package
     OR NEW.background_check_reason IS DISTINCT FROM OLD.background_check_reason THEN
    DELETE FROM public.career_opening_background_private WHERE opening_id=OLD.id;
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS career_opening_background_private_invalidate ON public.career_openings;
CREATE TRIGGER career_opening_background_private_invalidate
AFTER UPDATE OF id,background_check_package,background_check_reason ON public.career_openings
FOR EACH ROW EXECUTE FUNCTION public.invalidate_career_opening_background_private();
