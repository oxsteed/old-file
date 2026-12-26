-- One Door, One Case, Phase 1 follow-up: the records that used to point
-- at a support ticket now point at the Case that replaced it.
--
-- disputes, delivery_issues, delivery_driver_disputes and
-- food_restaurant_reports each carry support_ticket_id, written from
-- the createLinkedSupportTicket result. That creation path now writes
-- Cases (support_conversations), so the foreign keys move to the case
-- record. The column name stays for this phase; Phase 4 renames it
-- when support_tickets is dropped.
--
-- Cases also gain the structured metadata tickets carried (statement
-- context, dispute links, delivery references), so no consumer loses
-- the context it stored at creation.

ALTER TABLE support_conversations
  ADD COLUMN IF NOT EXISTS metadata JSONB NOT NULL DEFAULT '{}'::jsonb;

ALTER TABLE disputes
  DROP CONSTRAINT IF EXISTS disputes_support_ticket_id_fkey;
ALTER TABLE disputes
  ADD CONSTRAINT disputes_support_ticket_id_fkey
  FOREIGN KEY (support_ticket_id) REFERENCES support_conversations(id);

ALTER TABLE delivery_issues
  DROP CONSTRAINT IF EXISTS delivery_issues_support_ticket_id_fkey;
ALTER TABLE delivery_issues
  ADD CONSTRAINT delivery_issues_support_ticket_id_fkey
  FOREIGN KEY (support_ticket_id) REFERENCES support_conversations(id);

ALTER TABLE delivery_driver_disputes
  DROP CONSTRAINT IF EXISTS delivery_driver_disputes_support_ticket_id_fkey;
ALTER TABLE delivery_driver_disputes
  ADD CONSTRAINT delivery_driver_disputes_support_ticket_id_fkey
  FOREIGN KEY (support_ticket_id) REFERENCES support_conversations(id);

ALTER TABLE food_restaurant_reports
  DROP CONSTRAINT IF EXISTS food_restaurant_reports_support_ticket_id_fkey;
ALTER TABLE food_restaurant_reports
  ADD CONSTRAINT food_restaurant_reports_support_ticket_id_fkey
  FOREIGN KEY (support_ticket_id) REFERENCES support_conversations(id);
