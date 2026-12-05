-- BO-A8/BO-A9 (D-1284): one-shot due notice marker for business team
-- tasks and reminders.
--
-- The shared team-task due sweeper (server/jobs/businessTeamTaskDueNotices.js)
-- notifies the assignee once when a task or reminder comes due. The stamp is
-- the once-only guard: a row with due_notified_at set is never notified
-- again, so a stalled or retried sweep cannot nag. Completed rows are never
-- notified; the partial index keeps the sweep to open, unnotified rows.
ALTER TABLE business_team_tasks
  ADD COLUMN IF NOT EXISTS due_notified_at TIMESTAMPTZ;

COMMENT ON COLUMN business_team_tasks.due_notified_at IS
  'Set by the team-task due sweeper when the one-shot due notice is sent; NULL means no due notice has been sent yet.';

CREATE INDEX IF NOT EXISTS business_team_tasks_due_notice_idx
  ON business_team_tasks (due_at)
  WHERE status = 'open' AND due_notified_at IS NULL;
