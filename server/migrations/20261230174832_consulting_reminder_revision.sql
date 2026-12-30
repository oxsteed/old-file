BEGIN;
ALTER TABLE consulting_sessions_scheduled
  ADD COLUMN IF NOT EXISTS reminder_24h_sent_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS reminder_1h_sent_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS reminder_schedule_revision INTEGER NOT NULL DEFAULT 0;

-- Historical worker sent at most once; record that delivery at its actual
-- lead time when the stamp still represents this schedule.
UPDATE consulting_sessions_scheduled
SET reminder_24h_sent_at = CASE
      WHEN reminder_sent_at >= updated_at AND
        (scheduled_date + scheduled_time) AT TIME ZONE COALESCE((SELECT name FROM pg_timezone_names WHERE name = timezone LIMIT 1), 'America/New_York')
           > reminder_sent_at AT TIME ZONE current_setting('TimeZone') + interval '2 hours'
      THEN reminder_sent_at AT TIME ZONE current_setting('TimeZone') END,
    reminder_1h_sent_at = CASE
      WHEN reminder_sent_at >= updated_at AND
        (scheduled_date + scheduled_time) AT TIME ZONE COALESCE((SELECT name FROM pg_timezone_names WHERE name = timezone LIMIT 1), 'America/New_York')
           <= reminder_sent_at AT TIME ZONE current_setting('TimeZone') + interval '2 hours'
      THEN reminder_sent_at AT TIME ZONE current_setting('TimeZone') END
WHERE reminder_sent_at IS NOT NULL;

CREATE OR REPLACE FUNCTION reset_consulting_reminders_on_move() RETURNS trigger AS $$
BEGIN
  IF (NEW.scheduled_date, NEW.scheduled_time, NEW.timezone)
      IS DISTINCT FROM (OLD.scheduled_date, OLD.scheduled_time, OLD.timezone) THEN
    NEW.reminder_schedule_revision := OLD.reminder_schedule_revision + 1;
    NEW.reminder_24h_sent_at := NULL;
    NEW.reminder_1h_sent_at := NULL;
    NEW.reminder_sent_at := NULL;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
DROP TRIGGER IF EXISTS consulting_reminder_schedule_move ON consulting_sessions_scheduled;
CREATE TRIGGER consulting_reminder_schedule_move BEFORE UPDATE ON consulting_sessions_scheduled
FOR EACH ROW EXECUTE FUNCTION reset_consulting_reminders_on_move();
COMMIT;
