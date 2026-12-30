BEGIN;
ALTER TABLE quote_requests ADD COLUMN IF NOT EXISTS calendar_schedule_revision INTEGER NOT NULL DEFAULT 0;
ALTER TABLE direct_calendar_reminder_deliveries ADD COLUMN IF NOT EXISTS schedule_revision INTEGER NOT NULL DEFAULT 0;
-- Old deliveries from a different schedule must not block the current visit.
UPDATE direct_calendar_reminder_deliveries d
SET schedule_revision = -1
FROM quote_requests q
WHERE q.id = d.request_id AND (
 q.scheduled_start_at IS NULL OR
 (d.reminder_type = '24_hour' AND (q.scheduled_start_at < d.created_at + interval '23 hours' OR q.scheduled_start_at >= d.created_at + interval '25 hours'))
 OR (d.reminder_type = '2_hour' AND (q.scheduled_start_at < d.created_at + interval '1 hour' OR q.scheduled_start_at >= d.created_at + interval '3 hours'))
);

DO $$
DECLARE old_constraint TEXT;
BEGIN
  SELECT conname INTO old_constraint FROM pg_constraint
   WHERE conrelid = 'direct_calendar_reminder_deliveries'::regclass AND contype = 'u'
     AND pg_get_constraintdef(oid) = 'UNIQUE (request_id, reminder_type, recipient_email)';
  IF old_constraint IS NOT NULL THEN
    EXECUTE format('ALTER TABLE direct_calendar_reminder_deliveries DROP CONSTRAINT %I', old_constraint);
  END IF;
END $$;
CREATE UNIQUE INDEX IF NOT EXISTS direct_calendar_reminder_revision_uidx
  ON direct_calendar_reminder_deliveries (request_id, reminder_type, recipient_email, schedule_revision);
CREATE OR REPLACE FUNCTION direct_visit_schedule_revision() RETURNS trigger AS $$
BEGIN
  IF (NEW.scheduled_start_at, NEW.scheduled_end_at) IS DISTINCT FROM (OLD.scheduled_start_at, OLD.scheduled_end_at) THEN
    NEW.calendar_schedule_revision := OLD.calendar_schedule_revision + 1;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
DROP TRIGGER IF EXISTS direct_visit_schedule_move ON quote_requests;
CREATE TRIGGER direct_visit_schedule_move BEFORE UPDATE ON quote_requests
FOR EACH ROW EXECUTE FUNCTION direct_visit_schedule_revision();
COMMIT;
