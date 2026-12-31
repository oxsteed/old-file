ALTER TABLE career_messages ADD COLUMN IF NOT EXISTS notice_pending boolean NOT NULL DEFAULT FALSE;
ALTER TABLE career_messages ADD COLUMN IF NOT EXISTS notice_claimed_at timestamptz;
CREATE INDEX IF NOT EXISTS career_messages_notice_pending ON career_messages(id) WHERE notice_pending;
