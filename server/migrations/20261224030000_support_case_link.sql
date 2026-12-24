-- Support case seam: a platform support case can live as both a
-- support_conversations row (agent workspace) and a support_tickets row
-- (admin tickets + SLA sweeper) with no shared key, so handling the case
-- in one system left the other open and the SLA job kept breaching on a
-- handled case (ticket #1001, 2026-12-24). This adds the durable link.
-- Backfill uses client_request_id, which both tables carry for the
-- idempotent creation paths, so existing twins link deterministically.
ALTER TABLE support_conversations
  ADD COLUMN IF NOT EXISTS support_ticket_id UUID REFERENCES support_tickets(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_support_conversations_ticket
  ON support_conversations (support_ticket_id)
  WHERE support_ticket_id IS NOT NULL;

UPDATE support_conversations sc
   SET support_ticket_id = st.id
  FROM support_tickets st
 WHERE sc.support_ticket_id IS NULL
   AND sc.client_request_id IS NOT NULL
   AND st.client_request_id = sc.client_request_id;
