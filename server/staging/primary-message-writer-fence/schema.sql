-- Rehearsal only. NOT a production migration, configuration, grant or gate.
-- Apply only to a disposable fixture AFTER the actual existing envelope
-- migration. Requires separate activation approval, complete census and
-- role/write drain. This checks structural completeness, not actual AEAD.
CREATE FUNCTION public.require_primary_message_shadow_at_commit()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,public AS $$
DECLARE
  ids uuid[];
  message_id_to_check uuid;
  proven_erasure boolean;
  sender_pseudonymized boolean;
  envelope text;
  envelope_version smallint;
BEGIN
  IF TG_TABLE_NAME='messages' THEN
    IF TG_OP='INSERT' THEN
      ids:=ARRAY[NEW.id];
    ELSE
      ids:=ARRAY[OLD.id,NEW.id];
    END IF;
  ELSE
    IF TG_OP='DELETE' THEN
      ids:=ARRAY[OLD.message_id];
    ELSIF TG_OP='INSERT' THEN
      ids:=ARRAY[NEW.message_id];
    ELSE
      ids:=ARRAY[OLD.message_id,NEW.message_id];
    END IF;
  END IF;
  FOREACH message_id_to_check IN ARRAY ids LOOP
    -- Read current transaction's final authoritative row and sidecar; do
    -- not trust historical NEW or caller booleans. Never return body data.
    SELECT (m.content='[erased]' AND m.deleted_at IS NOT NULL
      AND u.pseudonymized_at IS NOT NULL AND u.deleted_at IS NOT NULL),
      u.pseudonymized_at IS NOT NULL,e.content_encrypted,e.encryption_version
    INTO proven_erasure,sender_pseudonymized,envelope,envelope_version
    FROM public.messages m JOIN public.users u ON u.id=m.sender_id
    LEFT JOIN public.message_content_envelopes e ON e.message_id=m.id
    WHERE m.id=message_id_to_check FOR SHARE OF u NOWAIT;
    -- Hard delete/canonical FK cascade is allowed. A missing sender is not
    -- possible in the canonical FK contract; verify actual FK before rollout.
    IF NOT FOUND THEN
      IF EXISTS(SELECT 1 FROM public.messages WHERE id=message_id_to_check) THEN
        RAISE EXCEPTION 'Primary message shadow completeness check failed' USING ERRCODE='23514';
      END IF;
      CONTINUE;
    END IF;
    IF proven_erasure IS TRUE THEN
      -- An intentional canonical erased marker must not preserve old bytes.
      IF envelope IS NOT NULL THEN
        RAISE EXCEPTION 'Primary message erased shadow must be absent' USING ERRCODE='23514';
      END IF;
    ELSE
      -- A touched pseudonymized sender must not recreate a body even if
      -- the submitted sidecar has syntactically valid v2 shape.
      IF sender_pseudonymized IS TRUE THEN
        RAISE EXCEPTION 'Primary message pseudonymized sender is not retained' USING ERRCODE='23514';
      END IF;
      IF envelope IS NULL OR envelope_version IS DISTINCT FROM 2
        OR octet_length(envelope)>87896
        OR envelope !~ '^v2\.[a-z][a-z0-9-]{1,63}\.[A-Za-z0-9_-]{16}\.[A-Za-z0-9_-]*\.[A-Za-z0-9_-]{22}$' THEN
        RAISE EXCEPTION 'Primary message shadow completeness check failed' USING ERRCODE='23514';
      END IF;
    END IF;
  END LOOP;
  RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION public.require_primary_message_shadow_at_commit() FROM PUBLIC;
-- Original deployed content trigger already deletes even same-value body
-- updates inside the canonical writer transaction. Extend the same property
-- to all exact AAD identity fields, not metadata/read receipts.
CREATE FUNCTION public.invalidate_primary_message_shadow_identity()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,public AS $$
BEGIN
  DELETE FROM public.message_content_envelopes WHERE message_id IN(OLD.id,NEW.id);
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.invalidate_primary_message_shadow_identity() FROM PUBLIC;
CREATE TRIGGER primary_message_shadow_identity_invalidate
AFTER UPDATE OF id,conversation_id,sender_id,message_type,client_message_id ON public.messages
FOR EACH ROW EXECUTE FUNCTION public.invalidate_primary_message_shadow_identity();
CREATE CONSTRAINT TRIGGER primary_message_shadow_new_at_commit
AFTER INSERT ON public.messages DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW EXECUTE FUNCTION public.require_primary_message_shadow_at_commit();
CREATE CONSTRAINT TRIGGER primary_message_shadow_body_at_commit
AFTER UPDATE OF id,content,conversation_id,sender_id,message_type,client_message_id ON public.messages
DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION public.require_primary_message_shadow_at_commit();
-- Ordinary soft deletion may remain possible even on a historic incomplete
-- row; it is not an erasure or permission to revive it without a shadow.
CREATE CONSTRAINT TRIGGER primary_message_shadow_revival_at_commit
AFTER UPDATE OF deleted_at ON public.messages DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW WHEN (OLD.deleted_at IS NOT NULL AND NEW.deleted_at IS NULL)
EXECUTE FUNCTION public.require_primary_message_shadow_at_commit();
CREATE CONSTRAINT TRIGGER primary_message_shadow_sidecar_at_commit
AFTER INSERT OR UPDATE OR DELETE ON public.message_content_envelopes
DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION public.require_primary_message_shadow_at_commit();
