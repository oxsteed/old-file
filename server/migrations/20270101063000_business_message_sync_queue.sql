-- Metadata-only reconciliation intent for newly committed messages in an
-- explicitly business-scoped canonical conversation. No content or personal
-- thread history is copied by this migration.
CREATE TABLE business_message_sync_queue(
 primary_message_id uuid PRIMARY KEY REFERENCES messages(id) ON DELETE CASCADE,
 conversation_id uuid NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
 business_id integer NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
 queued_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX business_message_sync_queue_scope ON business_message_sync_queue(business_id,queued_at,primary_message_id);
-- Queue intent may never be reassigned to another business or conversation.
CREATE FUNCTION business_message_sync_queue_guard() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 IF TG_OP='UPDATE' THEN RAISE EXCEPTION 'Immutable message sync scope' USING ERRCODE='23514'; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.messages m JOIN public.conversations c ON c.id=m.conversation_id
 WHERE m.id=NEW.primary_message_id AND c.id=NEW.conversation_id AND c.business_id=NEW.business_id AND m.deleted_at IS NULL) THEN
 RAISE EXCEPTION 'Invalid business message sync scope' USING ERRCODE='23514';END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER business_message_sync_queue_guard BEFORE INSERT OR UPDATE ON business_message_sync_queue
 FOR EACH ROW EXECUTE FUNCTION business_message_sync_queue_guard();
