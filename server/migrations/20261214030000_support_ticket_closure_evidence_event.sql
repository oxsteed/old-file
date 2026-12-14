-- ADMIN-NEW-2: a gap-filling closure-evidence stamp on an already
-- resolved or closed support ticket now writes a ticket event (plus an
-- admin audit row) instead of silently overwriting metadata on replay.
-- Widen the event_type CHECK to admit that event. Additive only: no
-- existing row changes meaning, and the old values stay valid.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conname = 'support_ticket_events_event_type_check'
       AND conrelid = 'support_ticket_events'::regclass
  ) THEN
    ALTER TABLE support_ticket_events
      DROP CONSTRAINT support_ticket_events_event_type_check;
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conname = 'support_ticket_events_event_type_check'
       AND conrelid = 'support_ticket_events'::regclass
  ) THEN
    ALTER TABLE support_ticket_events
      ADD CONSTRAINT support_ticket_events_event_type_check
      CHECK (event_type IN ('reopened', 'status_changed', 'closure_evidence_stamped'));
  END IF;
END $$;
