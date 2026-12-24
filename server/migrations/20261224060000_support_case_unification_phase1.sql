-- Migration 20261224060000: Support One Door, One Case, Phase 1.
-- support_conversations becomes the single support record (the Case).
-- Adds the case columns, relaxes the business/customer requirements so
-- platform and guest cases fit, and folds every support_tickets row and
-- every restaurant_support_cases row into a case with its messages.
-- Tables are NOT dropped here; Phase 4 deletes them once no reader
-- remains. Spec: ~/workspace/oxsteed-support-one-case-spec.md

-- 1. Case columns on support_conversations.
ALTER TABLE support_conversations
  ADD COLUMN IF NOT EXISTS case_number INTEGER,
  ADD COLUMN IF NOT EXISTS area TEXT,
  ADD COLUMN IF NOT EXISTS sla_due_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS sla_escalated_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS linked_type TEXT,
  ADD COLUMN IF NOT EXISTS linked_id TEXT,
  ADD COLUMN IF NOT EXISTS access_token_hash TEXT,
  ADD COLUMN IF NOT EXISTS reopened_at TIMESTAMPTZ;

-- Reporter identity for guests reuses the existing guest_name /
-- guest_email columns (one home for identity, no duplicate columns).

-- Case numbers continue the ticket sequence so numbering never restarts.
UPDATE support_conversations
   SET case_number = nextval('support_ticket_number_seq')
 WHERE case_number IS NULL;

ALTER TABLE support_conversations
  ALTER COLUMN case_number SET DEFAULT nextval('support_ticket_number_seq'),
  ALTER COLUMN case_number SET NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS uq_support_conversations_case_number
  ON support_conversations (case_number);

CREATE INDEX IF NOT EXISTS idx_support_conversations_area
  ON support_conversations (area);

-- The SLA sweeper's working set once it reads cases (Phase 3).
CREATE INDEX IF NOT EXISTS idx_support_conversations_sla_due
  ON support_conversations (sla_due_at)
  WHERE sla_due_at IS NOT NULL AND sla_escalated_at IS NULL
    AND status = 'open' AND agent_id IS NULL;

-- Platform cases have no business; guest cases may have no account.
ALTER TABLE support_conversations
  ALTER COLUMN business_id DROP NOT NULL,
  ALTER COLUMN customer_id DROP NOT NULL;

-- 2. Guest and system messages need a sender home on the one message
-- store: a name/email snapshot, and sender_id becomes optional.
ALTER TABLE support_conversation_messages
  ADD COLUMN IF NOT EXISTS sender_name VARCHAR(255),
  ADD COLUMN IF NOT EXISTS sender_email VARCHAR(255),
  ALTER COLUMN sender_id DROP NOT NULL;

-- 3. Merge pass 1: tickets linked by PR #1390's support_ticket_id give
-- their conversation the ticket facts (number, SLA clock, area).
UPDATE support_conversations c
   SET case_number = t.ticket_number,
       sla_due_at = t.sla_due_at,
       sla_escalated_at = t.escalated_at,
       area = COALESCE(c.area, CASE
         WHEN t.category IN ('money_credit','jobs_bookings','food_restaurant',
                             'business','account_verification',
                             'logistics_stations','technical','safety','other')
           THEN t.category
         WHEN t.category = 'billing' THEN 'money_credit'
         ELSE 'other' END)
  FROM support_tickets t
 WHERE t.id = c.support_ticket_id
   AND t.ticket_number IS NOT NULL;

-- Merge pass 2: pairs that share a client_request_id but were never
-- linked get the same treatment.
UPDATE support_conversations c
   SET case_number = t.ticket_number,
       sla_due_at = t.sla_due_at,
       sla_escalated_at = t.escalated_at,
       support_ticket_id = t.id,
       area = COALESCE(c.area, CASE
         WHEN t.category IN ('money_credit','jobs_bookings','food_restaurant',
                             'business','account_verification',
                             'logistics_stations','technical','safety','other')
           THEN t.category
         WHEN t.category = 'billing' THEN 'money_credit'
         ELSE 'other' END)
  FROM support_tickets t
 WHERE c.support_ticket_id IS NULL
   AND c.client_request_id IS NOT NULL
   AND t.client_request_id = c.client_request_id
   AND t.ticket_number IS NOT NULL;

-- Copy ticket messages into the one message store for merged pairs,
-- skipping any message the conversation already holds (same content at
-- the same timestamp).
INSERT INTO support_conversation_messages
  (conversation_id, sender_id, sender_name, sender_email, content,
   is_agent, message_type, created_at, updated_at)
SELECT c.id, m.sender_id, m.sender_name, m.sender_email, m.content,
       m.is_from_admin, CASE WHEN m.is_internal THEN 'system' ELSE 'text' END,
       m.created_at, m.created_at
  FROM support_conversations c
  JOIN support_messages m ON m.ticket_id = c.support_ticket_id
 WHERE NOT EXISTS (
   SELECT 1 FROM support_conversation_messages cm
    WHERE cm.conversation_id = c.id
      AND cm.content = m.content
      AND cm.created_at = m.created_at);

-- 4. Every remaining ticket becomes its own case.
INSERT INTO support_conversations
  (business_id, customer_id, guest_name, guest_email, subject, category,
   priority, status, agent_id, assigned_at, first_response_at, resolved_at,
   closed_at, case_number, area, sla_due_at, sla_escalated_at,
   client_request_id, support_ticket_id, internal_notes,
   created_at, updated_at, last_message_at)
SELECT NULL, t.user_id, t.name, t.email, t.subject, t.category,
       t.priority,
       CASE t.status
         WHEN 'assigned' THEN 'in_progress'
         WHEN 'waiting_user' THEN 'waiting_for_customer'
         ELSE t.status END,
       (SELECT a.id FROM support_agents a WHERE a.user_id = t.assigned_to LIMIT 1),
       t.assigned_at, t.first_response_at, t.resolved_at, t.closed_at,
       t.ticket_number,
       CASE
         WHEN t.category IN ('money_credit','jobs_bookings','food_restaurant',
                             'business','account_verification',
                             'logistics_stations','technical','safety','other')
           THEN t.category
         WHEN t.category = 'billing' THEN 'money_credit'
         ELSE 'other' END,
       t.sla_due_at, t.escalated_at,
       t.client_request_id, t.id,
       NULLIF(t.metadata->>'internal_notes', ''),
       t.created_at, t.updated_at, t.updated_at
  FROM support_tickets t
 WHERE NOT EXISTS (
   SELECT 1 FROM support_conversations c WHERE c.support_ticket_id = t.id);

-- Copy the messages of the newly created cases.
INSERT INTO support_conversation_messages
  (conversation_id, sender_id, sender_name, sender_email, content,
   is_agent, message_type, created_at, updated_at)
SELECT c.id, m.sender_id, m.sender_name, m.sender_email, m.content,
       m.is_from_admin, CASE WHEN m.is_internal THEN 'system' ELSE 'text' END,
       m.created_at, m.created_at
  FROM support_conversations c
  JOIN support_messages m ON m.ticket_id = c.support_ticket_id
 WHERE NOT EXISTS (
   SELECT 1 FROM support_conversation_messages cm
    WHERE cm.conversation_id = c.id
      AND cm.content = m.content
      AND cm.created_at = m.created_at);

-- Refresh message counts on every case that gained messages.
UPDATE support_conversations c
   SET message_count = counts.total,
       customer_message_count = counts.customer_total,
       agent_message_count = counts.agent_total
  FROM (SELECT conversation_id,
               COUNT(*) AS total,
               COUNT(*) FILTER (WHERE NOT is_agent) AS customer_total,
               COUNT(*) FILTER (WHERE is_agent) AS agent_total
          FROM support_conversation_messages
         GROUP BY conversation_id) counts
 WHERE counts.conversation_id = c.id
   AND c.support_ticket_id IS NOT NULL;

-- 5. Restaurant support cases become cases with business scope carried
-- as a link; the original public number is preserved in the notes so
-- Phase 4 can reconcile the restaurant surfaces before deletion.
INSERT INTO support_conversations
  (business_id, customer_id, subject, description, priority, status,
   resolved_at, closed_at, area, linked_type, linked_id, internal_notes,
   reopened_at, created_at, updated_at, last_message_at)
SELECT NULL, r.customer_user_id, r.title, r.description, r.priority,
       CASE r.status
         WHEN 'new' THEN 'open'
         WHEN 'awaiting_customer' THEN 'waiting_for_customer'
         WHEN 'awaiting_restaurant' THEN 'in_progress'
         WHEN 'awaiting_oxsteed' THEN 'in_progress'
         WHEN 'awaiting_runner' THEN 'in_progress'
         WHEN 'investigating' THEN 'in_progress'
         WHEN 'resolution_offered' THEN 'waiting_for_customer'
         WHEN 'resolved' THEN 'resolved'
         WHEN 'closed' THEN 'closed'
         WHEN 'reopened' THEN 'open'
         WHEN 'escalated' THEN 'escalated'
         WHEN 'canceled' THEN 'closed'
         ELSE 'open' END,
       r.resolved_at, r.closed_at,
       'food_restaurant', 'restaurant_support_case', r.id::text,
       'Migrated from restaurant_support_cases ' || r.public_case_number,
       CASE WHEN r.status = 'reopened' THEN r.updated_at END,
       r.created_at, r.updated_at, r.updated_at
  FROM restaurant_support_cases r
 WHERE NOT EXISTS (
   SELECT 1 FROM support_conversations c
    WHERE c.linked_type = 'restaurant_support_case'
      AND c.linked_id = r.id::text);

-- The restaurant case description becomes the first message of the case.
INSERT INTO support_conversation_messages
  (conversation_id, sender_id, sender_name, content, is_agent,
   message_type, created_at, updated_at)
SELECT c.id, r.customer_user_id, NULL, r.description, false,
       'text', r.created_at, r.created_at
  FROM support_conversations c
  JOIN restaurant_support_cases r
    ON c.linked_type = 'restaurant_support_case' AND c.linked_id = r.id::text
 WHERE NOT EXISTS (
   SELECT 1 FROM support_conversation_messages cm
    WHERE cm.conversation_id = c.id);
