-- Additive stage only: no sweep, source activation or legal retention change.
CREATE TABLE IF NOT EXISTS public.credit_sanctions_custom_birth_dates_private (
  entry_id UUID PRIMARY KEY REFERENCES public.credit_sanctions_custom_entries(id) ON DELETE CASCADE,
  birth_dates_encrypted TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS public.credit_sanctions_list_birth_dates_private (
  entry_id BIGINT PRIMARY KEY REFERENCES public.credit_sanctions_list_entries(id) ON DELETE CASCADE,
  birth_dates_encrypted TEXT NOT NULL
);
CREATE OR REPLACE FUNCTION public.invalidate_sanctions_custom_birth_dates_shadow()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.birth_dates IS DISTINCT FROM NEW.birth_dates THEN
    DELETE FROM public.credit_sanctions_custom_birth_dates_private WHERE entry_id=OLD.id;
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS sanctions_custom_birth_dates_shadow_invalidate ON public.credit_sanctions_custom_entries;
CREATE TRIGGER sanctions_custom_birth_dates_shadow_invalidate
AFTER UPDATE OF birth_dates ON public.credit_sanctions_custom_entries
FOR EACH ROW EXECUTE FUNCTION public.invalidate_sanctions_custom_birth_dates_shadow();

CREATE OR REPLACE FUNCTION public.invalidate_sanctions_list_birth_dates_shadow()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.birth_dates IS DISTINCT FROM NEW.birth_dates OR OLD.source_id IS DISTINCT FROM NEW.source_id
      OR OLD.version_id IS DISTINCT FROM NEW.version_id THEN
    DELETE FROM public.credit_sanctions_list_birth_dates_private WHERE entry_id=OLD.id;
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS sanctions_list_birth_dates_shadow_invalidate ON public.credit_sanctions_list_entries;
CREATE TRIGGER sanctions_list_birth_dates_shadow_invalidate
AFTER UPDATE OF birth_dates, source_id, version_id ON public.credit_sanctions_list_entries
FOR EACH ROW EXECUTE FUNCTION public.invalidate_sanctions_list_birth_dates_shadow();
