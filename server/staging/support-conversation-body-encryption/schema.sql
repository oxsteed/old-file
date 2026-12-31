-- STAGED ONLY; not a server/migrations file, no runtime role grants.
-- This rehearsal sidecar is separate from msg_support_transcripts.
CREATE TABLE public.support_conversation_body_envelopes (
  message_id uuid PRIMARY KEY REFERENCES public.support_conversation_messages(id) ON DELETE CASCADE,
  content_encrypted text NOT NULL CHECK (content_encrypted LIKE 'v2.%'),
  original_content_encrypted text,
  original_present boolean NOT NULL,
  encryption_version integer NOT NULL CHECK (encryption_version = 2),
  CHECK ((original_present AND original_content_encrypted IS NOT NULL AND original_content_encrypted LIKE 'v2.%')
      OR (NOT original_present AND original_content_encrypted IS NULL))
);
REVOKE ALL ON public.support_conversation_body_envelopes FROM PUBLIC;

-- The source row must still exist and be within DB-clock retention even
-- for an attempted direct insert. Never create a sidecar for a redacted
-- row or forge whether an original exists. Keep this insert-only; future
-- key rotation must use a reviewed parent-first writer.
CREATE FUNCTION public.guard_support_conversation_body_shadow_insert()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog AS $$
DECLARE source_original_present boolean;
BEGIN
  SELECT (m.original_content IS NOT NULL) INTO source_original_present
    FROM public.support_conversation_messages m
   WHERE m.id=NEW.message_id AND m.redacted_at IS NULL
     AND m.expires_at > clock_timestamp() FOR SHARE OF m;
  IF NOT FOUND OR source_original_present IS DISTINCT FROM NEW.original_present THEN
    RAISE EXCEPTION 'support conversation body scope unavailable' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END; $$;
REVOKE ALL ON FUNCTION public.guard_support_conversation_body_shadow_insert() FROM PUBLIC;
CREATE TRIGGER support_conversation_body_insert_guard
BEFORE INSERT ON public.support_conversation_body_envelopes
FOR EACH ROW EXECUTE FUNCTION public.guard_support_conversation_body_shadow_insert();


-- Old and new canonical body mutations must invalidate any prior shadow,
-- not preserve an old original after a redaction/erase or revision change.
-- Function can only delete the exact OLD message sidecar; no dynamic SQL.
-- Deployment owner/ACL and historical retention policy require separate review.
CREATE FUNCTION public.invalidate_support_conversation_body_shadow()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog AS $$
BEGIN
  IF NEW.redacted_at IS NOT NULL
      OR NEW.id IS DISTINCT FROM OLD.id
      OR NEW.conversation_id IS DISTINCT FROM OLD.conversation_id
      OR NEW.sender_id IS DISTINCT FROM OLD.sender_id
      OR NEW.message_type IS DISTINCT FROM OLD.message_type
      OR NEW.channel IS DISTINCT FROM OLD.channel
      OR NEW.is_agent IS DISTINCT FROM OLD.is_agent
      OR NEW.is_ai IS DISTINCT FROM OLD.is_ai
      OR NEW.created_at IS DISTINCT FROM OLD.created_at
      OR NEW.expires_at IS DISTINCT FROM OLD.expires_at
      OR NEW.edit_count IS DISTINCT FROM OLD.edit_count
      OR NEW.edited_at IS DISTINCT FROM OLD.edited_at
      OR NEW.content IS DISTINCT FROM OLD.content
      OR NEW.original_content IS DISTINCT FROM OLD.original_content THEN
    DELETE FROM public.support_conversation_body_envelopes WHERE message_id=OLD.id;
  END IF;
  RETURN NEW;
END; $$;
REVOKE ALL ON FUNCTION public.invalidate_support_conversation_body_shadow() FROM PUBLIC;
CREATE TRIGGER support_conversation_body_invalidate
AFTER UPDATE ON public.support_conversation_messages
FOR EACH ROW EXECUTE FUNCTION public.invalidate_support_conversation_body_shadow();
