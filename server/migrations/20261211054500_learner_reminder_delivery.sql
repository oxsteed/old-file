-- G16-A2 (D-1938): learning-reminder delivery markers.
--
-- Apply-later reminders record when the worker delivered them, so a
-- re-run never re-sends; the reminder itself stays pending until the
-- learner marks it done or dismisses it.
ALTER TABLE learner_opportunity_reminders
  ADD COLUMN IF NOT EXISTS notified_at TIMESTAMPTZ;
CREATE INDEX IF NOT EXISTS idx_learner_opportunity_reminders_due
  ON learner_opportunity_reminders (remind_at, notified_at)
  WHERE status = 'pending';

-- One row per (learner, kind, period): the worker's idempotency log
-- for generated nudges. Kind 'continue' uses the cadence period
-- (YYYY-MM-DD daily, YYYY-Www weekly) as the key; kind 'milestone'
-- uses the milestone key, so each achievement is reminded once.
CREATE TABLE IF NOT EXISTS learner_reminder_deliveries (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('continue', 'milestone')),
  period_key TEXT NOT NULL,
  sent_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT learner_reminder_deliveries_one_per_period UNIQUE (user_id, kind, period_key)
);
CREATE INDEX IF NOT EXISTS idx_learner_reminder_deliveries_user
  ON learner_reminder_deliveries (user_id, sent_at DESC);
