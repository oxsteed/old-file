ALTER TABLE jobs ADD COLUMN IF NOT EXISTS planned_expiry_notice_pending BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE jobs ADD COLUMN IF NOT EXISTS planned_expiry_notice_need_id UUID;
CREATE INDEX IF NOT EXISTS jobs_planned_expiry_notice_pending_idx ON jobs(id) WHERE planned_expiry_notice_pending;
ALTER TABLE consulting_sessions_scheduled ADD COLUMN IF NOT EXISTS reminder_attempt_revision INTEGER;
ALTER TABLE consulting_sessions_scheduled ADD COLUMN IF NOT EXISTS reminder_attempt_lead TEXT;
ALTER TABLE consulting_sessions_scheduled ADD COLUMN IF NOT EXISTS reminder_retry_after TIMESTAMPTZ;
