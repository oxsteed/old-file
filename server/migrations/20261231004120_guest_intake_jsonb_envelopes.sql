-- Additive source-off private fields/responses snapshots. Legacy columns and
-- marker messages are untouched; the only trigger action invalidates a stale
-- derived ciphertext, including parent/provider binding changes.
CREATE TABLE public.guest_intake_jsonb_envelopes (
  intake_id UUID PRIMARY KEY REFERENCES public.guest_profile_chat_intakes(id) ON DELETE CASCADE,
  fields_encrypted TEXT NOT NULL CHECK (fields_encrypted LIKE 'v2.%' AND octet_length(fields_encrypted) BETWEEN 45 AND 1500000),
  responses_encrypted TEXT NOT NULL CHECK (responses_encrypted LIKE 'v2.%' AND octet_length(responses_encrypted) BETWEEN 45 AND 1500000)
);
REVOKE ALL ON TABLE public.guest_intake_jsonb_envelopes FROM PUBLIC;
CREATE FUNCTION public.invalidate_guest_intake_jsonb_envelope()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF NEW.id IS DISTINCT FROM OLD.id OR NEW.session_id IS DISTINCT FROM OLD.session_id
     OR NEW.helper_id IS DISTINCT FROM OLD.helper_id OR NEW.business_id IS DISTINCT FROM OLD.business_id
     OR convert_to(NEW.fields::text,'UTF8') IS DISTINCT FROM convert_to(OLD.fields::text,'UTF8')
     OR convert_to(NEW.responses::text,'UTF8') IS DISTINCT FROM convert_to(OLD.responses::text,'UTF8') THEN
    DELETE FROM public.guest_intake_jsonb_envelopes WHERE intake_id=OLD.id;
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.invalidate_guest_intake_jsonb_envelope() FROM PUBLIC;
CREATE TRIGGER trg_guest_intake_jsonb_invalidate
BEFORE UPDATE OF id,session_id,helper_id,business_id,fields,responses ON public.guest_profile_chat_intakes
FOR EACH ROW EXECUTE FUNCTION public.invalidate_guest_intake_jsonb_envelope();

-- If the parent/provider scope changes without rewriting an intake, a
-- previously derived copy is no longer current. No provider data is copied.
CREATE FUNCTION public.invalidate_guest_intake_jsonb_parent_scope()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF NEW.helper_id IS DISTINCT FROM OLD.helper_id OR NEW.business_id IS DISTINCT FROM OLD.business_id THEN
    DELETE FROM public.guest_intake_jsonb_envelopes e
      USING public.guest_profile_chat_intakes i
      WHERE e.intake_id=i.id AND i.session_id=OLD.id;
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.invalidate_guest_intake_jsonb_parent_scope() FROM PUBLIC;
CREATE TRIGGER trg_guest_intake_jsonb_parent_invalidate
BEFORE UPDATE OF helper_id,business_id ON public.guest_profile_chat_inbound
FOR EACH ROW EXECUTE FUNCTION public.invalidate_guest_intake_jsonb_parent_scope();
