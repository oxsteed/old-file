-- Additive derived evidence only. No backfill, activation, or source removal.
CREATE TABLE IF NOT EXISTS public.credit_sanctions_match_birth_dates_private (
  match_id BIGINT PRIMARY KEY REFERENCES public.credit_sanctions_screening_matches(id) ON DELETE CASCADE,
  birth_dates_encrypted TEXT NOT NULL
);

-- The canonical evidence is immutable in application code. A historical/manual
-- source correction must invalidate its derived shadow, not modify evidence.
CREATE OR REPLACE FUNCTION public.invalidate_sanctions_match_birth_dates_shadow()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.birth_dates IS DISTINCT FROM NEW.birth_dates OR OLD.screening_id IS DISTINCT FROM NEW.screening_id THEN
    DELETE FROM public.credit_sanctions_match_birth_dates_private WHERE match_id = OLD.id;
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS sanctions_match_birth_dates_shadow_invalidate ON public.credit_sanctions_screening_matches;
CREATE TRIGGER sanctions_match_birth_dates_shadow_invalidate
AFTER UPDATE OF birth_dates, screening_id ON public.credit_sanctions_screening_matches
FOR EACH ROW EXECUTE FUNCTION public.invalidate_sanctions_match_birth_dates_shadow();
