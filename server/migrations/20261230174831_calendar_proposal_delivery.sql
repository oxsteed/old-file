BEGIN;

-- Retain the newest live proposal; historical races may have left duplicates.
WITH ranked AS (
  SELECT id, row_number() OVER (PARTITION BY appointment_id ORDER BY created_at DESC, id DESC) AS position
  FROM appointment_reschedule_requests WHERE status = 'pending'
)
UPDATE appointment_reschedule_requests r SET status = 'expired'
FROM ranked WHERE r.id = ranked.id AND ranked.position > 1;

CREATE UNIQUE INDEX IF NOT EXISTS idx_arr_one_pending
  ON appointment_reschedule_requests(appointment_id) WHERE status = 'pending';

UPDATE appointment_reschedule_requests r SET status = 'cancelled'
FROM appointments a WHERE a.id = r.appointment_id AND r.status = 'pending'
  AND a.status IN ('cancelled','completed');

ALTER TABLE calendar_notifications DROP CONSTRAINT IF EXISTS calendar_notifications_notification_type_check;
ALTER TABLE calendar_notifications ADD CONSTRAINT calendar_notifications_notification_type_check
CHECK (notification_type IN (
  'appointment_requested','appointment_confirmed','appointment_cancelled',
  'appointment_rescheduled','reschedule_proposed','reschedule_declined',
  'reminder_24h','reminder_2h','reminder_same_day','appointment_completed'
));

ALTER TABLE calendar_notifications ADD COLUMN IF NOT EXISTS delivered_channels TEXT[] NOT NULL DEFAULT '{}';
-- Previous quiet-hours deferrals could exhaust the budget while still pending.
UPDATE calendar_notifications SET attempts = 0 WHERE status = 'pending' AND attempts >= 5;
COMMIT;
