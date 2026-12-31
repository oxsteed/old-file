-- Rehearsal only; no runtime migration or app role grants.
CREATE TABLE public.business_message_body_private(
  message_id uuid PRIMARY KEY REFERENCES public.business_messages(id) ON DELETE CASCADE,
  content_encrypted text NOT NULL CHECK(content_encrypted LIKE 'v2.%')
);
REVOKE ALL ON TABLE public.business_message_body_private FROM PUBLIC;
CREATE FUNCTION public.invalidate_business_message_body_private()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
BEGIN
  IF OLD.content IS DISTINCT FROM NEW.content OR OLD.conversation_id IS DISTINCT FROM NEW.conversation_id
    OR OLD.sender_id IS DISTINCT FROM NEW.sender_id OR OLD.sender_type IS DISTINCT FROM NEW.sender_type
    OR OLD.message_type IS DISTINCT FROM NEW.message_type OR OLD.legacy_message_id IS DISTINCT FROM NEW.legacy_message_id
    OR OLD.client_message_id IS DISTINCT FROM NEW.client_message_id OR OLD.deleted_at IS DISTINCT FROM NEW.deleted_at
    OR OLD.id IS DISTINCT FROM NEW.id THEN
    DELETE FROM public.business_message_body_private WHERE message_id=OLD.id;
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.invalidate_business_message_body_private() FROM PUBLIC;
CREATE TRIGGER business_message_body_private_invalidate BEFORE UPDATE ON public.business_messages
FOR EACH ROW EXECUTE FUNCTION public.invalidate_business_message_body_private();
CREATE FUNCTION public.invalidate_business_message_parent_private()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
BEGIN
  IF OLD.business_id IS DISTINCT FROM NEW.business_id THEN
    DELETE FROM public.business_message_body_private p USING public.business_messages m
     WHERE p.message_id=m.id AND m.conversation_id=OLD.id;
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.invalidate_business_message_parent_private() FROM PUBLIC;
CREATE TRIGGER business_message_parent_private_invalidate BEFORE UPDATE ON public.business_conversations
FOR EACH ROW EXECUTE FUNCTION public.invalidate_business_message_parent_private();
