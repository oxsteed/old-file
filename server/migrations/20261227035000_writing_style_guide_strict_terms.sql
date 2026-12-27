-- Additive strict JSONB envelope. No sweep/read switch or legacy deletion.
ALTER TABLE public.writing_style_guides ADD COLUMN IF NOT EXISTS terms_strict_encrypted JSONB;
CREATE OR REPLACE FUNCTION public.invalidate_writing_style_guide_strict_terms()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  -- Business guides may change their last editor; their tenant is stable.
  IF NEW.id IS DISTINCT FROM OLD.id OR NEW.business_id IS DISTINCT FROM OLD.business_id
     OR (OLD.business_id IS NULL AND NEW.user_id IS DISTINCT FROM OLD.user_id) THEN
    RAISE EXCEPTION 'Writing style guide binding is immutable';
  END IF;
  IF NEW.terms IS DISTINCT FROM OLD.terms THEN
    NEW.terms_strict_encrypted := NULL;
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS writing_style_guide_strict_terms_invalidate ON public.writing_style_guides;
CREATE TRIGGER writing_style_guide_strict_terms_invalidate
BEFORE UPDATE OF id,user_id,business_id,terms ON public.writing_style_guides
FOR EACH ROW EXECUTE FUNCTION public.invalidate_writing_style_guide_strict_terms();
