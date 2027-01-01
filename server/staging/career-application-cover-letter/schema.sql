-- STAGED ONLY. Not an active migration or runtime sidecar.
-- Existing canonical cover_letter stays unchanged. A future exact writer
-- must verify authorized source parity and current key before any strict
-- read or plaintext-retirement decision.
BEGIN;
CREATE TABLE public.career_application_cover_letter_private (
  application_id bigint PRIMARY KEY REFERENCES public.career_applications(id) ON DELETE CASCADE,
  cover_letter_encrypted text NOT NULL CHECK (cover_letter_encrypted LIKE 'v2.%' AND octet_length(cover_letter_encrypted) BETWEEN 45 AND 65536)
);
REVOKE ALL ON TABLE public.career_application_cover_letter_private FROM PUBLIC;
CREATE FUNCTION public.invalidate_career_application_cover_letter_private()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF NEW.id IS DISTINCT FROM OLD.id OR NEW.opening_id IS DISTINCT FROM OLD.opening_id
     OR NEW.cover_letter IS DISTINCT FROM OLD.cover_letter
     OR NEW.anonymized_at IS DISTINCT FROM OLD.anonymized_at THEN
    DELETE FROM public.career_application_cover_letter_private WHERE application_id=OLD.id;
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.invalidate_career_application_cover_letter_private() FROM PUBLIC;
CREATE TRIGGER trg_career_application_cover_letter_invalidate
BEFORE UPDATE OF id,opening_id,cover_letter,anonymized_at ON public.career_applications
FOR EACH ROW EXECUTE FUNCTION public.invalidate_career_application_cover_letter_private();
COMMIT;
