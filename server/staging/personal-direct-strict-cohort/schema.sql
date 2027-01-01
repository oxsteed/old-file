-- Source-only disposable rehearsal. NOT a migration or role provisioning.
-- Requires separate owner enrollment, exact catalog/role, writer drain,
-- verified complete authenticated corpus and unsupported-surface review.
CREATE TABLE public.personal_direct_strict_cohorts (
 conversation_id uuid PRIMARY KEY REFERENCES public.conversations(id) ON DELETE RESTRICT,
 customer_id uuid NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
 helper_id uuid NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
 generation uuid NOT NULL UNIQUE,
 messaging_key_id text NOT NULL CHECK (messaging_key_id ~ '^messaging-[a-z0-9-]+$' AND messaging_key_id NOT LIKE '%bootstrap%'),
 enrolled_at timestamptz NOT NULL DEFAULT now(),
 CHECK (customer_id<>helper_id)
);
REVOKE ALL ON TABLE public.personal_direct_strict_cohorts FROM PUBLIC;
-- Restricted runtime receives SELECT only on this table; never ownership,
-- INSERT/UPDATE/DELETE/TRUNCATE or a grant/admin option. Fixture sets role.
CREATE FUNCTION public.personal_direct_lock_parent(cid uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
BEGIN
 -- Enrollment and every scoped write serialize on the same parent, even
 -- before membership exists. NOWAIT prevents old writer lock-order hangs.
 PERFORM id FROM public.conversations WHERE id=cid FOR NO KEY UPDATE NOWAIT;
END; $$;
REVOKE ALL ON FUNCTION public.personal_direct_lock_parent(uuid) FROM PUBLIC;

CREATE FUNCTION public.personal_direct_scope_immutable()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE parent public.conversations%ROWTYPE;
BEGIN
 IF TG_OP<>'INSERT' THEN RAISE EXCEPTION 'Strict cohort enrollment immutable' USING ERRCODE='23514'; END IF;
 PERFORM public.personal_direct_lock_parent(NEW.conversation_id);
 PERFORM id FROM public.users WHERE id IN(NEW.customer_id,NEW.helper_id) ORDER BY id FOR SHARE NOWAIT;
 SELECT * INTO parent FROM public.conversations WHERE id=NEW.conversation_id;
 IF NOT FOUND OR parent.customer_id IS DISTINCT FROM NEW.customer_id OR parent.helper_id IS DISTINCT FROM NEW.helper_id
 OR parent.job_id IS NOT NULL OR parent.business_id IS NOT NULL OR parent.status IS DISTINCT FROM 'active' OR parent.archived_at IS NOT NULL
 OR (SELECT count(*) FROM public.users WHERE id IN(NEW.customer_id,NEW.helper_id) AND is_active IS TRUE AND deleted_at IS NULL AND pseudonymized_at IS NULL AND deletion_finalized_at IS NULL)<>2
 OR EXISTS(SELECT 1 FROM public.business_conversations WHERE legacy_conversation_id=NEW.conversation_id)
 OR EXISTS(SELECT 1 FROM public.scheduled_messages WHERE conversation_id=NEW.conversation_id)
 OR EXISTS(SELECT 1 FROM public.msg_conversation_leaves WHERE conversation_id=NEW.conversation_id)
 OR EXISTS(SELECT 1 FROM public.message_notification_outbox WHERE conversation_id=NEW.conversation_id)
 OR EXISTS(SELECT 1 FROM public.messages m LEFT JOIN public.message_content_envelopes e ON e.message_id=m.id
   WHERE m.conversation_id=NEW.conversation_id AND (
     m.sender_id NOT IN(NEW.customer_id,NEW.helper_id) OR m.content IS NULL OR m.content='' OR m.content ~* '\[[a-z_]+:'
     OR m.content='[erased]' OR m.message_type IS DISTINCT FROM 'text' OR m.client_message_id IS NULL
     OR m.attachments IS DISTINCT FROM '[]'::jsonb OR m.metadata IS DISTINCT FROM '{}'::jsonb OR m.reply_to_message_id IS NOT NULL
     OR m.edited_at IS NOT NULL OR e.encryption_version IS DISTINCT FROM 2 OR e.content_encrypted IS NULL
     OR split_part(e.content_encrypted,'.',2)<>NEW.messaging_key_id
     OR e.content_encrypted !~ '^v2\.[a-z][a-z0-9-]{1,63}\.[A-Za-z0-9_-]{16}\.[A-Za-z0-9_-]*\.[A-Za-z0-9_-]{22}$'
   )) THEN RAISE EXCEPTION 'Strict direct cohort scope unavailable' USING ERRCODE='23514'; END IF;
 -- Owner separately authenticates every stored body and shadow under this
 -- lock; structural SQL cannot prove the AEAD key or plaintext congruence.
 RETURN NEW;
END; $$;
REVOKE ALL ON FUNCTION public.personal_direct_scope_immutable() FROM PUBLIC;
CREATE TRIGGER personal_direct_scope_immutable BEFORE INSERT OR UPDATE OR DELETE ON public.personal_direct_strict_cohorts
FOR EACH ROW EXECUTE FUNCTION public.personal_direct_scope_immutable();

CREATE FUNCTION public.personal_direct_parent_fence() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
BEGIN
 IF EXISTS(SELECT 1 FROM public.personal_direct_strict_cohorts WHERE conversation_id=OLD.id)
 AND (TG_OP='DELETE' OR NEW.id IS DISTINCT FROM OLD.id OR NEW.customer_id IS DISTINCT FROM OLD.customer_id
 OR NEW.helper_id IS DISTINCT FROM OLD.helper_id OR NEW.job_id IS NOT NULL OR NEW.business_id IS NOT NULL) THEN
  RAISE EXCEPTION 'Strict direct cohort cannot be reassigned' USING ERRCODE='23514';
 END IF;
 IF TG_OP='DELETE' THEN RETURN OLD; END IF; RETURN NEW;
END; $$;
REVOKE ALL ON FUNCTION public.personal_direct_parent_fence() FROM PUBLIC;
CREATE TRIGGER personal_direct_parent_fence BEFORE UPDATE OR DELETE ON public.conversations
FOR EACH ROW EXECUTE FUNCTION public.personal_direct_parent_fence();

CREATE FUNCTION public.personal_direct_message_fence() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE cid uuid; oldcid uuid; c public.personal_direct_strict_cohorts%ROWTYPE; erased boolean;
BEGIN
 IF TG_OP='DELETE' THEN cid:=OLD.conversation_id; ELSE cid:=NEW.conversation_id; END IF;
 IF TG_OP='UPDATE' THEN oldcid:=OLD.conversation_id; END IF;
 IF oldcid IS NOT NULL AND oldcid<>cid THEN
  PERFORM public.personal_direct_lock_parent(LEAST(oldcid,cid));PERFORM public.personal_direct_lock_parent(GREATEST(oldcid,cid));
  IF EXISTS(SELECT 1 FROM public.personal_direct_strict_cohorts WHERE conversation_id IN(oldcid,cid)) THEN RAISE EXCEPTION 'Strict direct message cannot move' USING ERRCODE='23514';END IF;
 ELSE PERFORM public.personal_direct_lock_parent(cid); END IF;
 SELECT * INTO c FROM public.personal_direct_strict_cohorts WHERE conversation_id=cid;
 IF NOT FOUND THEN IF TG_OP='DELETE' THEN RETURN OLD; END IF;RETURN NEW;END IF;
 IF TG_OP='DELETE' THEN RAISE EXCEPTION 'Strict direct hard-delete unavailable' USING ERRCODE='23514';END IF;
 IF TG_OP='UPDATE' THEN
  -- Existing legal erasure action remains safe even though normal edits and
  -- user delete (which otherwise logs body excerpts) are not yet certified.
  SELECT NEW.content='[erased]' AND NEW.deleted_at IS NOT NULL AND pseudonymized_at IS NOT NULL AND deleted_at IS NOT NULL INTO erased FROM public.users WHERE id=OLD.sender_id;
  IF erased IS TRUE AND (to_jsonb(NEW)-ARRAY['content','deleted_at'])=(to_jsonb(OLD)-ARRAY['content','deleted_at']) THEN RETURN NEW;END IF;
  IF (to_jsonb(NEW)-ARRAY['is_read','read_at','delivered_at'])=(to_jsonb(OLD)-ARRAY['is_read','read_at','delivered_at']) THEN RETURN NEW;END IF;
  RAISE EXCEPTION 'Strict direct body mutation unavailable' USING ERRCODE='23514';
 END IF;
 PERFORM id FROM public.users WHERE id IN(c.customer_id,c.helper_id) ORDER BY id FOR SHARE NOWAIT;
 IF NEW.sender_id NOT IN(c.customer_id,c.helper_id) OR NEW.content IS NULL OR NEW.content='' OR NEW.content='[erased]' OR NEW.content ~* '\[[a-z_]+:'
 OR NEW.message_type IS DISTINCT FROM 'text' OR NEW.client_message_id IS NULL OR NEW.attachments IS DISTINCT FROM '[]'::jsonb
 OR NEW.metadata IS DISTINCT FROM '{}'::jsonb OR NEW.reply_to_message_id IS NOT NULL OR NEW.deleted_at IS NOT NULL OR NEW.edited_at IS NOT NULL
 OR (SELECT count(*) FROM public.users WHERE id IN(c.customer_id,c.helper_id) AND is_active IS TRUE AND deleted_at IS NULL AND pseudonymized_at IS NULL AND deletion_finalized_at IS NULL)<>2
 THEN RAISE EXCEPTION 'Strict direct body unsupported' USING ERRCODE='23514';END IF;
 RETURN NEW;
END; $$;
REVOKE ALL ON FUNCTION public.personal_direct_message_fence() FROM PUBLIC;
CREATE TRIGGER personal_direct_message_fence BEFORE INSERT OR UPDATE OR DELETE ON public.messages
FOR EACH ROW EXECUTE FUNCTION public.personal_direct_message_fence();

CREATE FUNCTION public.personal_direct_shadow_fence() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE mid uuid; oldcid uuid; m public.messages%ROWTYPE; c public.personal_direct_strict_cohorts%ROWTYPE;
BEGIN
 IF TG_OP='DELETE' THEN mid:=OLD.message_id;ELSE mid:=NEW.message_id;END IF;
 SELECT * INTO m FROM public.messages WHERE id=mid;
 IF NOT FOUND THEN IF TG_OP='DELETE' THEN RETURN OLD;END IF;RETURN NEW;END IF;
 IF TG_OP='UPDATE' AND OLD.message_id IS DISTINCT FROM NEW.message_id THEN
  SELECT conversation_id INTO oldcid FROM public.messages WHERE id=OLD.message_id;
  IF oldcid IS NULL THEN RAISE EXCEPTION 'Strict direct shadow identity unavailable' USING ERRCODE='23514';END IF;
  PERFORM public.personal_direct_lock_parent(LEAST(oldcid,m.conversation_id));PERFORM public.personal_direct_lock_parent(GREATEST(oldcid,m.conversation_id));
  IF EXISTS(SELECT 1 FROM public.personal_direct_strict_cohorts WHERE conversation_id IN(oldcid,m.conversation_id)) THEN RAISE EXCEPTION 'Strict direct shadow cannot move' USING ERRCODE='23514';END IF;
 ELSE PERFORM public.personal_direct_lock_parent(m.conversation_id);END IF;
 SELECT * INTO c FROM public.personal_direct_strict_cohorts WHERE conversation_id=m.conversation_id;
 IF NOT FOUND THEN IF TG_OP='DELETE' THEN RETURN OLD;END IF;RETURN NEW;END IF;
 IF TG_OP='DELETE' AND m.content='[erased]' AND m.deleted_at IS NOT NULL AND EXISTS(SELECT 1 FROM public.users WHERE id=m.sender_id AND pseudonymized_at IS NOT NULL AND deleted_at IS NOT NULL) THEN RETURN OLD;END IF;
 IF TG_OP<>'INSERT' OR NEW.encryption_version IS DISTINCT FROM 2 OR split_part(NEW.content_encrypted,'.',2)<>c.messaging_key_id THEN
  RAISE EXCEPTION 'Strict direct shadow mutation unavailable' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END; $$;
REVOKE ALL ON FUNCTION public.personal_direct_shadow_fence() FROM PUBLIC;
CREATE TRIGGER personal_direct_shadow_fence BEFORE INSERT OR UPDATE OR DELETE ON public.message_content_envelopes
FOR EACH ROW EXECUTE FUNCTION public.personal_direct_shadow_fence();

CREATE FUNCTION public.personal_direct_shadow_commit() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE m public.messages%ROWTYPE; c public.personal_direct_strict_cohorts%ROWTYPE; e public.message_content_envelopes%ROWTYPE;
BEGIN
 SELECT * INTO m FROM public.messages WHERE id=NEW.id;
 IF NOT FOUND THEN RETURN NULL;END IF;
 SELECT * INTO c FROM public.personal_direct_strict_cohorts WHERE conversation_id=m.conversation_id;
 IF NOT FOUND THEN RETURN NULL;END IF;
 SELECT * INTO e FROM public.message_content_envelopes WHERE message_id=m.id;
 IF m.content='[erased]' AND m.deleted_at IS NOT NULL AND EXISTS(SELECT 1 FROM public.users WHERE id=m.sender_id AND pseudonymized_at IS NOT NULL AND deleted_at IS NOT NULL) THEN
  IF FOUND THEN RAISE EXCEPTION 'Strict direct erased shadow retained' USING ERRCODE='23514';END IF;
 ELSIF NOT FOUND OR e.encryption_version IS DISTINCT FROM 2 OR split_part(e.content_encrypted,'.',2)<>c.messaging_key_id
 OR octet_length(e.content_encrypted)>87896 OR e.content_encrypted !~ '^v2\.[a-z][a-z0-9-]{1,63}\.[A-Za-z0-9_-]{16}\.[A-Za-z0-9_-]*\.[A-Za-z0-9_-]{22}$' THEN
  RAISE EXCEPTION 'Strict direct shadow required' USING ERRCODE='23514';
 END IF;
 RETURN NULL;
END; $$;
REVOKE ALL ON FUNCTION public.personal_direct_shadow_commit() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER personal_direct_shadow_commit AFTER INSERT OR UPDATE ON public.messages
DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION public.personal_direct_shadow_commit();

CREATE FUNCTION public.personal_direct_no_extra_writer() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE cid uuid;
BEGIN
 IF TG_TABLE_NAME='scheduled_messages' THEN cid:=NEW.conversation_id; ELSE cid:=NEW.legacy_conversation_id; END IF;
 IF cid IS NOT NULL THEN
  PERFORM public.personal_direct_lock_parent(cid);
  IF EXISTS(SELECT 1 FROM public.personal_direct_strict_cohorts WHERE conversation_id=cid) THEN RAISE EXCEPTION 'Strict direct alternate writer unavailable' USING ERRCODE='23514';END IF;
 END IF;
 RETURN NEW;
END; $$;
REVOKE ALL ON FUNCTION public.personal_direct_no_extra_writer() FROM PUBLIC;
CREATE TRIGGER personal_direct_no_schedule BEFORE INSERT OR UPDATE ON public.scheduled_messages FOR EACH ROW EXECUTE FUNCTION public.personal_direct_no_extra_writer();
CREATE TRIGGER personal_direct_no_hub BEFORE INSERT OR UPDATE ON public.business_conversations FOR EACH ROW EXECUTE FUNCTION public.personal_direct_no_extra_writer();

CREATE FUNCTION public.personal_direct_outbox_fence() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE c public.personal_direct_strict_cohorts%ROWTYPE; m public.messages%ROWTYPE;
BEGIN
 IF TG_OP='UPDATE' AND NEW.conversation_id IS DISTINCT FROM OLD.conversation_id THEN
  PERFORM public.personal_direct_lock_parent(LEAST(NEW.conversation_id,OLD.conversation_id));PERFORM public.personal_direct_lock_parent(GREATEST(NEW.conversation_id,OLD.conversation_id));
  IF EXISTS(SELECT 1 FROM public.personal_direct_strict_cohorts WHERE conversation_id IN(NEW.conversation_id,OLD.conversation_id)) THEN RAISE EXCEPTION 'Strict direct notification cannot move' USING ERRCODE='23514';END IF;
 ELSE PERFORM public.personal_direct_lock_parent(NEW.conversation_id);END IF;
 SELECT * INTO c FROM public.personal_direct_strict_cohorts WHERE conversation_id=NEW.conversation_id;
 IF NOT FOUND THEN RETURN NEW;END IF;
 SELECT * INTO m FROM public.messages WHERE id=NEW.message_id AND conversation_id=NEW.conversation_id;
 IF NOT FOUND OR NEW.recipient_id IS DISTINCT FROM (CASE WHEN m.sender_id=c.customer_id THEN c.helper_id ELSE c.customer_id END)
 OR (TG_OP='UPDATE' AND (NEW.message_id IS DISTINCT FROM OLD.message_id OR NEW.conversation_id IS DISTINCT FROM OLD.conversation_id OR NEW.recipient_id IS DISTINCT FROM OLD.recipient_id)) THEN
  RAISE EXCEPTION 'Strict direct notification scope unavailable' USING ERRCODE='23514';END IF;
 -- Existing user erasure trigger removes the snapshot for either sender
 -- or recipient *before* canonical source-message redaction. Preserve that
 -- exact privacy/suppression path; never require an erased message first.
 IF TG_OP='UPDATE' AND NEW.payload=(OLD.payload-'body'-'senderName')
 AND NOT (NEW.payload ? 'body') AND NOT (NEW.payload ? 'senderName')
 AND EXISTS(SELECT 1 FROM public.users WHERE id IN(m.sender_id,NEW.recipient_id) AND pseudonymized_at IS NOT NULL AND deleted_at IS NOT NULL)
 THEN RETURN NEW;END IF;
 IF jsonb_typeof(NEW.payload) IS DISTINCT FROM 'object' OR NEW.payload-ARRAY['conversationId','messageId','senderName','body','actionUrl','digestDelayed']<>'{}'::jsonb
 OR NEW.payload->>'conversationId' IS DISTINCT FROM NEW.conversation_id::text OR NEW.payload->>'messageId' IS DISTINCT FROM NEW.message_id::text
 OR NEW.payload->>'actionUrl' IS DISTINCT FROM '/messages/'||NEW.conversation_id::text OR jsonb_typeof(NEW.payload->'digestDelayed') IS DISTINCT FROM 'boolean'
 OR NEW.payload->>'body' IS DISTINCT FROM 'New message' OR NEW.payload->>'senderName' IS DISTINCT FROM 'OxSteed' THEN RAISE EXCEPTION 'Strict direct notification preview unavailable' USING ERRCODE='23514';END IF;
 RETURN NEW;
END; $$;
REVOKE ALL ON FUNCTION public.personal_direct_outbox_fence() FROM PUBLIC;
CREATE TRIGGER personal_direct_outbox_fence BEFORE INSERT OR UPDATE ON public.message_notification_outbox FOR EACH ROW EXECUTE FUNCTION public.personal_direct_outbox_fence();

-- Team-only leave lifecycle cannot attach a departure to an immutable
-- personal scope. Lock pre-enrollment and both sides of reassignment.
CREATE FUNCTION public.personal_direct_no_team_leave() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
BEGIN
 IF TG_OP='UPDATE' AND OLD.conversation_id IS DISTINCT FROM NEW.conversation_id THEN
  PERFORM public.personal_direct_lock_parent(LEAST(OLD.conversation_id,NEW.conversation_id));
  PERFORM public.personal_direct_lock_parent(GREATEST(OLD.conversation_id,NEW.conversation_id));
 ELSE PERFORM public.personal_direct_lock_parent(NEW.conversation_id);END IF;
 IF EXISTS(SELECT 1 FROM public.personal_direct_strict_cohorts WHERE conversation_id=NEW.conversation_id)
 OR (TG_OP='UPDATE' AND EXISTS(SELECT 1 FROM public.personal_direct_strict_cohorts WHERE conversation_id=OLD.conversation_id)) THEN
  RAISE EXCEPTION 'Strict direct thread is not a team leave scope' USING ERRCODE='23514';END IF;
 RETURN NEW;
END; $$;
REVOKE ALL ON FUNCTION public.personal_direct_no_team_leave() FROM PUBLIC;
CREATE TRIGGER personal_direct_no_team_leave BEFORE INSERT OR UPDATE ON public.msg_conversation_leaves
FOR EACH ROW EXECUTE FUNCTION public.personal_direct_no_team_leave();
