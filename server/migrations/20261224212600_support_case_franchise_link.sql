-- One Door, One Case, Phase 4 (P3-D1): cases gain the franchise
-- attachment the franchise subsystem built on support_tickets
-- (Group 12 Slice 3f, D-327/D-329), so the territory queue (629),
-- the exception summary (628), and the policy-question flow can read
-- cases before support_tickets is dropped. Two nullable columns: the
-- territory (franchise application) a case belongs to, and the
-- location inside it (NULL = territory-wide). ON DELETE SET NULL so
-- deleting an application or a location unlinks its cases instead of
-- dropping support history.
-- Backfill: Phase 1 folded every ticket into a case and kept the
-- origin ticket id on support_conversations.support_ticket_id, so
-- the franchise attachment carries over from the linked ticket.
-- Additive only; safe to run twice.

ALTER TABLE support_conversations
  ADD COLUMN IF NOT EXISTS franchise_application_id UUID REFERENCES franchise_applications(id) ON DELETE SET NULL;
ALTER TABLE support_conversations
  ADD COLUMN IF NOT EXISTS franchise_location_id UUID REFERENCES franchise_locations(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_support_conversations_franchise_application
  ON support_conversations(franchise_application_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_support_conversations_franchise_location
  ON support_conversations(franchise_location_id, created_at DESC);

UPDATE support_conversations c
   SET franchise_application_id = t.franchise_application_id,
       franchise_location_id = t.franchise_location_id
  FROM support_tickets t
 WHERE t.id = c.support_ticket_id
   AND c.franchise_application_id IS NULL
   AND (t.franchise_application_id IS NOT NULL OR t.franchise_location_id IS NOT NULL);
