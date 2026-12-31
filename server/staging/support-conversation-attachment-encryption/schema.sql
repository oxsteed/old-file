-- STAGED ONLY. No runtime grants, no migration, no existing URL rewrite.
-- Object bytes remain in the future private encrypted shadow namespace.
CREATE TABLE public.support_conversation_attachment_envelopes (
  message_id uuid PRIMARY KEY REFERENCES public.support_conversation_messages(id) ON DELETE CASCADE,
  source_key text NOT NULL UNIQUE CHECK (source_key ~ '^support-conversations/[a-f0-9]{32}(\.[a-z0-9]{1,12})?$'),
  shadow_key text NOT NULL UNIQUE CHECK (shadow_key ~ '^private/encrypted-support-conversation-attachments/[a-f0-9]{64}\.enc$'),
  source_url_sha256 text NOT NULL CHECK (source_url_sha256 ~ '^[a-f0-9]{64}$'),
  source_sha256 text NOT NULL CHECK (source_sha256 ~ '^[a-f0-9]{64}$'),
  size_bytes integer NOT NULL CHECK (size_bytes BETWEEN 1 AND 10485760),
  mime text NOT NULL CHECK (length(mime) BETWEEN 3 AND 120),
  encryption_version integer NOT NULL CHECK (encryption_version=2),
  format text NOT NULL CHECK (format='support-conversation-attachment-v2')
);
REVOKE ALL ON public.support_conversation_attachment_envelopes FROM PUBLIC;

-- Active canonical source only. URL ownership/digest/readback is verified by
-- the future trusted fresh-upload adapter; this trigger is not URL authority.
CREATE FUNCTION public.guard_support_conversation_attachment_shadow_insert()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog AS $$
BEGIN
  PERFORM 1 FROM public.support_conversation_messages m
    WHERE m.id=NEW.message_id AND m.redacted_at IS NULL
      AND m.expires_at>clock_timestamp() AND m.attachment_url IS NOT NULL
      AND m.attachment_url<>'' FOR SHARE OF m;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'support attachment source unavailable' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END; $$;
REVOKE ALL ON FUNCTION public.guard_support_conversation_attachment_shadow_insert() FROM PUBLIC;
CREATE TRIGGER support_conversation_attachment_insert_guard
BEFORE INSERT ON public.support_conversation_attachment_envelopes
FOR EACH ROW EXECUTE FUNCTION public.guard_support_conversation_attachment_shadow_insert();

-- Invalidation must preserve durable cleanup authority for a ciphertext
-- object, not merely delete its metadata. Only enqueue this exact unique
-- shadow key. Source attachment retention/holds remain separate.
CREATE FUNCTION public.invalidate_support_conversation_attachment_shadow()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog AS $$
DECLARE old_shadow text;
BEGIN
  IF TG_OP='DELETE' OR NEW.redacted_at IS NOT NULL
     OR NEW.id IS DISTINCT FROM OLD.id
     OR NEW.conversation_id IS DISTINCT FROM OLD.conversation_id
     OR NEW.sender_id IS DISTINCT FROM OLD.sender_id
     OR NEW.message_type IS DISTINCT FROM OLD.message_type
     OR NEW.channel IS DISTINCT FROM OLD.channel
     OR NEW.is_agent IS DISTINCT FROM OLD.is_agent
     OR NEW.is_ai IS DISTINCT FROM OLD.is_ai
     OR NEW.created_at IS DISTINCT FROM OLD.created_at
     OR NEW.expires_at IS DISTINCT FROM OLD.expires_at
     OR NEW.attachment_url IS DISTINCT FROM OLD.attachment_url
     OR NEW.attachment_name IS DISTINCT FROM OLD.attachment_name THEN
    SELECT e.shadow_key INTO old_shadow FROM public.support_conversation_attachment_envelopes e
      WHERE e.message_id=OLD.id FOR UPDATE;
    IF FOUND THEN
      -- Do not replace an unrelated retention/legal-hold queue reason.
      INSERT INTO public.storage_deletion_queue(storage_key,reason,not_before)
      VALUES(old_shadow,'support-conversation-attachment-shadow-invalidated',clock_timestamp()+INTERVAL '24 hours')
      ON CONFLICT(storage_key) DO UPDATE
        SET reason=EXCLUDED.reason,
            not_before=GREATEST(public.storage_deletion_queue.not_before,EXCLUDED.not_before),
            deleted_at=NULL,attempts=0,last_error=NULL
        WHERE public.storage_deletion_queue.reason IN
           ('support-conversation-attachment-shadow-staged','support-conversation-attachment-shadow-invalidated')
          AND public.storage_deletion_queue.deleted_at IS NULL;
      IF NOT FOUND THEN
        RAISE EXCEPTION 'support attachment shadow cleanup unavailable' USING ERRCODE='23514';
      END IF;
      DELETE FROM public.support_conversation_attachment_envelopes WHERE message_id=OLD.id;
    END IF;
  END IF;
  IF TG_OP='DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END; $$;
REVOKE ALL ON FUNCTION public.invalidate_support_conversation_attachment_shadow() FROM PUBLIC;
CREATE TRIGGER support_conversation_attachment_invalidate
BEFORE UPDATE OR DELETE ON public.support_conversation_messages
FOR EACH ROW EXECUTE FUNCTION public.invalidate_support_conversation_attachment_shadow();
