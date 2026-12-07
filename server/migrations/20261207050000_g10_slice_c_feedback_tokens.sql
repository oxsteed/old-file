BEGIN;

-- Group 10 Slice C (Dec 6 audit cycle): feedback-token follow-up repair (G10-26).
--
-- The 18:00 post-session cron only ever saw scheduler-created sessions:
-- it joined consulting_sessions_scheduled and required status='completed'
-- AND DATE(updated_at)=CURRENT_DATE, so admin-created sessions (which
-- never get a scheduled row) never got a feedback token, and any session
-- completed while workers were down was never retried. The token itself
-- had only one home (the scheduled row), and consulting_session_followups
-- keys every row to a scheduled row, so a token or a sent follow-up for
-- an admin-created session had nowhere to be recorded at all.
--
-- 1. Mirror migration 387's token columns onto consulting_sessions, so
--    an admin-created session can hold a feedback token of its own.
-- 2. Give consulting_session_followups a session key alongside the
--    scheduled key; exactly one of the two must be set.
-- 3. The token feedback endpoint inserts followup_type 'feedback', but
--    the migration 106 CHECK only allows post_session/reminder/no_show/
--    custom, so every token submission failed the CHECK in a real
--    database. Extend the set (dropping whatever CHECK currently guards
--    followup_type first, scoped to this table, so the old predicate
--    cannot survive under another name).
--
-- All additions; no existing row is changed and no value is invented:
-- token columns start NULL and are minted on first send.

ALTER TABLE consulting_sessions
  ADD COLUMN IF NOT EXISTS feedback_token_hash CHAR(64),
  ADD COLUMN IF NOT EXISTS feedback_token_expires_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS feedback_token_used_at TIMESTAMPTZ;

CREATE UNIQUE INDEX IF NOT EXISTS idx_consulting_sessions_feedback_token_hash
  ON consulting_sessions (feedback_token_hash)
  WHERE feedback_token_hash IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_consulting_sessions_feedback_token_expiry
  ON consulting_sessions (feedback_token_expires_at)
  WHERE feedback_token_expires_at IS NOT NULL;

ALTER TABLE consulting_session_followups
  ADD COLUMN IF NOT EXISTS session_id BIGINT REFERENCES consulting_sessions(id) ON DELETE CASCADE;

ALTER TABLE consulting_session_followups
  ALTER COLUMN session_scheduled_id DROP NOT NULL;

CREATE INDEX IF NOT EXISTS idx_consulting_session_followups_session
  ON consulting_session_followups (session_id)
  WHERE session_id IS NOT NULL;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'consulting_session_followups'::regclass
      AND conname = 'consulting_session_followups_one_key_check'
  ) THEN
    ALTER TABLE consulting_session_followups
      ADD CONSTRAINT consulting_session_followups_one_key_check
      CHECK ((session_scheduled_id IS NULL) <> (session_id IS NULL));
  END IF;
END $$;

DO $$
DECLARE
  r RECORD;
BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_name = 'consulting_session_followups') THEN
    FOR r IN
      SELECT conname FROM pg_constraint
      WHERE conrelid = 'consulting_session_followups'::regclass
        AND contype = 'c'
        AND pg_get_constraintdef(oid) ILIKE '%followup_type%'
    LOOP
      EXECUTE format('ALTER TABLE consulting_session_followups DROP CONSTRAINT %I', r.conname);
    END LOOP;
    ALTER TABLE consulting_session_followups
      ADD CONSTRAINT consulting_session_followups_followup_type_check
      CHECK (followup_type IN ('post_session', 'reminder', 'no_show', 'custom', 'feedback'));
  END IF;
END $$;

COMMIT;
