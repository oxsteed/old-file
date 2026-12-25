-- One Door, One Case, Phase 4 (P3-D1): the franchise subsystem's
-- ticket references become case references. Each franchise table's
-- ticket_id was an FK to support_tickets; Phase 1 folded every ticket
-- into a case and kept the origin ticket id on
-- support_conversations.support_ticket_id, so existing rows repoint
-- to their case first, then the FK target changes to
-- support_conversations. ticket_id keeps its name (it is the id of
-- the territory's case; the API has always called it ticket_id).
-- Rows whose ticket never folded into a case cannot exist after the
-- Phase 1 fold; the UPDATE simply leaves any such orphan untouched
-- and the FK swap would fail loudly rather than drop history.

UPDATE franchise_ticket_escalations e
   SET ticket_id = c.id
  FROM support_conversations c
 WHERE c.support_ticket_id = e.ticket_id;

UPDATE franchise_remediations r
   SET ticket_id = c.id
  FROM support_conversations c
 WHERE c.support_ticket_id = r.ticket_id;

UPDATE franchise_corrective_actions a
   SET ticket_id = c.id
  FROM support_conversations c
 WHERE c.support_ticket_id = a.ticket_id;

UPDATE franchise_action_evidence v
   SET ticket_id = c.id
  FROM support_conversations c
 WHERE c.support_ticket_id = v.ticket_id;

UPDATE franchise_handoff_transfers h
   SET ticket_id = c.id
  FROM support_conversations c
 WHERE c.support_ticket_id = h.ticket_id;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_constraint
              WHERE conname = 'franchise_ticket_escalations_ticket_id_fkey'
                AND conrelid = 'franchise_ticket_escalations'::regclass) THEN
    ALTER TABLE franchise_ticket_escalations DROP CONSTRAINT franchise_ticket_escalations_ticket_id_fkey;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint
                  WHERE conname = 'franchise_ticket_escalations_case_id_fkey'
                    AND conrelid = 'franchise_ticket_escalations'::regclass) THEN
    ALTER TABLE franchise_ticket_escalations
      ADD CONSTRAINT franchise_ticket_escalations_case_id_fkey
      FOREIGN KEY (ticket_id) REFERENCES support_conversations(id);
  END IF;

  IF EXISTS (SELECT 1 FROM pg_constraint
              WHERE conname = 'franchise_remediations_ticket_id_fkey'
                AND conrelid = 'franchise_remediations'::regclass) THEN
    ALTER TABLE franchise_remediations DROP CONSTRAINT franchise_remediations_ticket_id_fkey;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint
                  WHERE conname = 'franchise_remediations_case_id_fkey'
                    AND conrelid = 'franchise_remediations'::regclass) THEN
    ALTER TABLE franchise_remediations
      ADD CONSTRAINT franchise_remediations_case_id_fkey
      FOREIGN KEY (ticket_id) REFERENCES support_conversations(id);
  END IF;

  IF EXISTS (SELECT 1 FROM pg_constraint
              WHERE conname = 'franchise_corrective_actions_ticket_id_fkey'
                AND conrelid = 'franchise_corrective_actions'::regclass) THEN
    ALTER TABLE franchise_corrective_actions DROP CONSTRAINT franchise_corrective_actions_ticket_id_fkey;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint
                  WHERE conname = 'franchise_corrective_actions_case_id_fkey'
                    AND conrelid = 'franchise_corrective_actions'::regclass) THEN
    ALTER TABLE franchise_corrective_actions
      ADD CONSTRAINT franchise_corrective_actions_case_id_fkey
      FOREIGN KEY (ticket_id) REFERENCES support_conversations(id);
  END IF;

  IF EXISTS (SELECT 1 FROM pg_constraint
              WHERE conname = 'franchise_action_evidence_ticket_id_fkey'
                AND conrelid = 'franchise_action_evidence'::regclass) THEN
    ALTER TABLE franchise_action_evidence DROP CONSTRAINT franchise_action_evidence_ticket_id_fkey;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint
                  WHERE conname = 'franchise_action_evidence_case_id_fkey'
                    AND conrelid = 'franchise_action_evidence'::regclass) THEN
    ALTER TABLE franchise_action_evidence
      ADD CONSTRAINT franchise_action_evidence_case_id_fkey
      FOREIGN KEY (ticket_id) REFERENCES support_conversations(id);
  END IF;

  IF EXISTS (SELECT 1 FROM pg_constraint
              WHERE conname = 'franchise_handoff_transfers_ticket_id_fkey'
                AND conrelid = 'franchise_handoff_transfers'::regclass) THEN
    ALTER TABLE franchise_handoff_transfers DROP CONSTRAINT franchise_handoff_transfers_ticket_id_fkey;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint
                  WHERE conname = 'franchise_handoff_transfers_case_id_fkey'
                    AND conrelid = 'franchise_handoff_transfers'::regclass) THEN
    ALTER TABLE franchise_handoff_transfers
      ADD CONSTRAINT franchise_handoff_transfers_case_id_fkey
      FOREIGN KEY (ticket_id) REFERENCES support_conversations(id);
  END IF;
END $$;
