-- One Door, One Case, Phase 4: the customer-360 event capture moves
-- from tickets to cases. customer_event_capture() gains a
-- support_conversations branch with the same event shape the ticket
-- branch produced ('support' source, 'support_ticket.<status>' type,
-- 'support_ticket' entity), reading the case's customer_id; the
-- capture trigger moves from support_tickets to support_conversations
-- so case inserts and status changes feed the customer timeline
-- exactly as ticket writes did. The ticket branch stays in the
-- function until the table is dropped (it can no longer fire once
-- its trigger is gone).

CREATE OR REPLACE FUNCTION customer_event_capture()
RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  v_uuid_re CONSTANT TEXT := '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$';
BEGIN
  -- Transition keys carry the transaction id and a microsecond clock so a
  -- status that is re-entered later (open -> pending -> open) is recorded
  -- again, while a retried drain still collapses on the same key.
  IF TG_TABLE_NAME = 'admin_audit_log' THEN
    IF NEW.target_type = 'user' AND NEW.target_id ~ v_uuid_re THEN
      INSERT INTO customer_event_inbox (customer_id, occurred_at, source, event_type, actor_type, actor_id,
        entity_type, entity_id, changes, dedupe_key)
      VALUES (NEW.target_id::uuid, NEW.created_at, 'admin_audit', 'admin.' || left(NEW.action, 110),
        CASE WHEN NEW.admin_id IS NULL THEN 'system' ELSE 'admin' END, NEW.admin_id,
        'admin_action', NEW.id::text, customer_event_redact_diff(NEW.before_state, NEW.after_state),
        'admin_audit:' || NEW.id);
    END IF;
  ELSIF TG_TABLE_NAME = 'user_login_history' THEN
    IF NEW.user_id IS NOT NULL THEN
      INSERT INTO customer_event_inbox (customer_id, occurred_at, source, event_type, actor_type, actor_id,
        entity_type, entity_id, changes, dedupe_key)
      VALUES (NEW.user_id, COALESCE(NEW.login_at, NEW.created_at, NOW()), 'login',
        CASE WHEN NEW.success THEN 'login.succeeded' ELSE 'login.failed' END, 'customer', NEW.user_id,
        'login', NEW.id::text, jsonb_strip_nulls(jsonb_build_object('country', NEW.country_code)),
        'login:' || NEW.id);
    END IF;
  ELSIF TG_TABLE_NAME = 'payments' THEN
    IF TG_OP = 'INSERT' OR NEW.status IS DISTINCT FROM OLD.status THEN
      INSERT INTO customer_event_inbox (customer_id, occurred_at, source, event_type, actor_type, actor_id,
        entity_type, entity_id, changes, dedupe_key)
      SELECT p.uid, COALESCE(NEW.updated_at, NOW()), 'payment', 'payment.' || COALESCE(NEW.status, 'unknown'),
        'system', NULL, 'payment', NEW.id::text,
        jsonb_build_object('status', jsonb_build_object('from', CASE WHEN TG_OP = 'UPDATE' THEN to_jsonb(OLD.status) END, 'to', to_jsonb(NEW.status)),
                           'role', p.role),
        'payment:' || NEW.id || ':' || COALESCE(NEW.status, '') || ':' || p.uid || ':' || txid_current() || '.' || (extract(epoch FROM clock_timestamp()) * 1000000)::bigint
      FROM (VALUES (NEW.payer_id, 'payer'), (NEW.payee_id, 'payee')) AS p(uid, role)
      WHERE p.uid IS NOT NULL;
    END IF;
  ELSIF TG_TABLE_NAME = 'support_tickets' THEN
    IF NEW.user_id IS NOT NULL AND (TG_OP = 'INSERT' OR NEW.status IS DISTINCT FROM OLD.status) THEN
      INSERT INTO customer_event_inbox (customer_id, occurred_at, source, event_type, actor_type, actor_id,
        entity_type, entity_id, changes, dedupe_key)
      VALUES (NEW.user_id, COALESCE(NEW.updated_at, NOW()), 'support', 'support_ticket.' || COALESCE(NEW.status, 'unknown'),
        CASE WHEN TG_OP = 'INSERT' THEN 'customer' ELSE 'system' END, CASE WHEN TG_OP = 'INSERT' THEN NEW.user_id END,
        'support_ticket', NEW.id::text,
        jsonb_build_object('status', jsonb_build_object('from', CASE WHEN TG_OP = 'UPDATE' THEN to_jsonb(OLD.status) END, 'to', to_jsonb(NEW.status))),
        'support_ticket:' || NEW.id || ':' || COALESCE(NEW.status, '') || ':' || txid_current() || '.' || (extract(epoch FROM clock_timestamp()) * 1000000)::bigint);
    END IF;
  ELSIF TG_TABLE_NAME = 'support_conversations' THEN
    IF NEW.customer_id IS NOT NULL AND (TG_OP = 'INSERT' OR NEW.status IS DISTINCT FROM OLD.status) THEN
      INSERT INTO customer_event_inbox (customer_id, occurred_at, source, event_type, actor_type, actor_id,
        entity_type, entity_id, changes, dedupe_key)
      VALUES (NEW.customer_id, COALESCE(NEW.updated_at, NOW()), 'support', 'support_ticket.' || COALESCE(NEW.status, 'unknown'),
        CASE WHEN TG_OP = 'INSERT' THEN 'customer' ELSE 'system' END, CASE WHEN TG_OP = 'INSERT' THEN NEW.customer_id END,
        'support_ticket', NEW.id::text,
        jsonb_build_object('status', jsonb_build_object('from', CASE WHEN TG_OP = 'UPDATE' THEN to_jsonb(OLD.status) END, 'to', to_jsonb(NEW.status))),
        'support_ticket:' || NEW.id || ':' || COALESCE(NEW.status, '') || ':' || txid_current() || '.' || (extract(epoch FROM clock_timestamp()) * 1000000)::bigint);
    END IF;
  ELSIF TG_TABLE_NAME = 'food_orders' THEN
    IF NEW.customer_id IS NOT NULL AND (TG_OP = 'INSERT' OR NEW.status IS DISTINCT FROM OLD.status
        OR NEW.payment_status IS DISTINCT FROM OLD.payment_status) THEN
      INSERT INTO customer_event_inbox (customer_id, occurred_at, source, event_type, actor_type, actor_id,
        entity_type, entity_id, changes, dedupe_key)
      VALUES (NEW.customer_id, COALESCE(NEW.updated_at, NOW()), 'food_order', 'food_order.' || COALESCE(NEW.status, 'unknown'),
        'system', NULL, 'food_order', NEW.id::text,
        jsonb_build_object(
          'status', jsonb_build_object('from', CASE WHEN TG_OP = 'UPDATE' THEN to_jsonb(OLD.status) END, 'to', to_jsonb(NEW.status)),
          'payment_status', jsonb_build_object('from', CASE WHEN TG_OP = 'UPDATE' THEN to_jsonb(OLD.payment_status) END, 'to', to_jsonb(NEW.payment_status))),
        'food_order:' || NEW.id || ':' || COALESCE(NEW.status, '') || ':' || COALESCE(NEW.payment_status, '') || ':' || txid_current() || '.' || (extract(epoch FROM clock_timestamp()) * 1000000)::bigint);
    END IF;
  END IF;
  RETURN NULL;
EXCEPTION WHEN OTHERS THEN
  -- The event log must never break the source write. A missed capture is
  -- repaired by the backfill walk; log it for operators.
  RAISE WARNING 'customer_event_capture skipped for %: %', TG_TABLE_NAME, SQLERRM;
  RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS support_tickets_customer_event ON support_tickets;
DROP TRIGGER IF EXISTS support_conversations_customer_event ON support_conversations;
CREATE TRIGGER support_conversations_customer_event
  AFTER INSERT OR UPDATE OF status ON support_conversations
  FOR EACH ROW EXECUTE FUNCTION customer_event_capture();
