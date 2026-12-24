-- One Door, One Case, Phase 4 (final): the ticket tables are dropped.
-- Every writer and reader moved to support_conversations in Phases
-- 1-4; what remains is repointing the last schema references, moving
-- two ticket-era database behaviors onto cases, and the drops.
--
-- Repoints (values backfilled through the Phase 1 ticket->case link
-- before the link column goes):
--   * main_app_payment_disputes.support_ticket_uuid: FK moves from
--     support_tickets to support_conversations; rows still holding a
--     ticket id are rewritten to the folded case's id.
--   * delivery_jobs.support_case_id: same repoint and backfill.
-- (Columns named support_ticket_id on other tables keep their names
-- in this migration; they already hold case ids/numbers since the
-- Phase 3/4 writer repoints.)
--
-- Behaviors moved onto cases:
--   * The payment-dispute sync trigger: resolving or closing the
--     case now resolves the linked open dispute, exactly as the
--     ticket trigger did.
--   * The terminal-integrity guard: closed cases may only stay
--     closed or reopen to open; resolved cases may only stay
--     resolved, close, or reopen; resolved/closed require their
--     timestamps. Same rules the ticket guard enforced.
--
-- Dropped: support_messages, support_ticket_events, support_tickets,
-- support_conversations.support_ticket_id, the ticket sync trigger
-- and function, and the ticket terminal-integrity function. The
-- support_ticket_number_seq sequence stays: case_number draws from
-- it, so case numbers continue the ticket numbering without reuse.

-- 1. Backfill the two FK columns through the fold link.
UPDATE main_app_payment_disputes d
   SET support_ticket_uuid = c.id
  FROM support_conversations c
 WHERE c.support_ticket_id = d.support_ticket_uuid
   AND d.support_ticket_uuid IS NOT NULL;

UPDATE delivery_jobs j
   SET support_case_id = c.id
  FROM support_conversations c
 WHERE c.support_ticket_id = j.support_case_id
   AND j.support_case_id IS NOT NULL;

-- 2. Repoint the FKs at cases.
ALTER TABLE main_app_payment_disputes
  DROP CONSTRAINT IF EXISTS main_app_payment_disputes_support_ticket_uuid_fkey;
ALTER TABLE main_app_payment_disputes
  ADD CONSTRAINT main_app_payment_disputes_support_case_uuid_fkey
  FOREIGN KEY (support_ticket_uuid) REFERENCES support_conversations(id) ON DELETE SET NULL;

ALTER TABLE delivery_jobs
  DROP CONSTRAINT IF EXISTS delivery_jobs_support_case_id_fkey;
ALTER TABLE delivery_jobs
  ADD CONSTRAINT delivery_jobs_support_case_id_fkey
  FOREIGN KEY (support_case_id) REFERENCES support_conversations(id) ON DELETE SET NULL;

-- 3. The dispute sync moves to cases.
DROP TRIGGER IF EXISTS trg_main_app_payment_dispute_sync_ticket ON support_tickets;
DROP FUNCTION IF EXISTS main_app_payment_dispute_sync_ticket();

CREATE OR REPLACE FUNCTION main_app_payment_dispute_sync_case()
RETURNS trigger
LANGUAGE plpgsql
AS $function$
BEGIN
  IF NEW.status IN ('resolved', 'closed') AND OLD.status IS DISTINCT FROM NEW.status THEN
    UPDATE main_app_payment_disputes
       SET status = 'resolved',
           resolved_at = COALESCE(resolved_at, NOW()),
           metadata = metadata || jsonb_build_object('resolved_via', 'support_case', 'case_status', NEW.status),
           updated_at = NOW()
     WHERE support_ticket_uuid = NEW.id
       AND status IN ('open', 'under_review');
  END IF;
  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS trg_main_app_payment_dispute_sync_case ON support_conversations;
CREATE TRIGGER trg_main_app_payment_dispute_sync_case
  AFTER UPDATE OF status ON support_conversations
  FOR EACH ROW EXECUTE FUNCTION main_app_payment_dispute_sync_case();

-- 4. The terminal-integrity guard moves to cases.
CREATE OR REPLACE FUNCTION enforce_support_case_terminal_integrity()
RETURNS trigger
LANGUAGE plpgsql
AS $function$
BEGIN
  IF OLD.status = 'closed' AND NEW.status NOT IN ('closed', 'open') THEN
    RAISE EXCEPTION 'Closed support cases may only remain closed or be reopened to open'
      USING ERRCODE = '23514';
  END IF;

  IF OLD.status = 'resolved' AND NEW.status NOT IN ('resolved', 'closed', 'open') THEN
    RAISE EXCEPTION 'Resolved support cases may only remain resolved, close, or reopen to open'
      USING ERRCODE = '23514';
  END IF;

  IF NEW.status = 'resolved' AND NEW.resolved_at IS NULL THEN
    RAISE EXCEPTION 'Resolved support cases require a resolution timestamp'
      USING ERRCODE = '23514';
  END IF;

  IF NEW.status = 'closed' AND NEW.closed_at IS NULL THEN
    RAISE EXCEPTION 'Closed support cases require a closure timestamp'
      USING ERRCODE = '23514';
  END IF;

  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS support_case_terminal_integrity_guard ON support_conversations;
CREATE TRIGGER support_case_terminal_integrity_guard
  BEFORE UPDATE OF status ON support_conversations
  FOR EACH ROW EXECUTE FUNCTION enforce_support_case_terminal_integrity();

-- 5. The drops.
ALTER TABLE support_conversations DROP COLUMN IF EXISTS support_ticket_id;
DROP TABLE IF EXISTS support_messages;
DROP TABLE IF EXISTS support_ticket_events;
DROP TABLE IF EXISTS support_tickets;
DROP FUNCTION IF EXISTS enforce_support_ticket_terminal_integrity();
