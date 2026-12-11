-- ADMIN-B1 (2026-12-11 admin audit, sweep#9 item 21 repeat): a step-up
-- challenge bound actor + action + amount only, never the record being
-- acted on, so a challenge minted for one approval/payout could authorize
-- a different same-amount record. Challenges now optionally carry the
-- subject (type + id) they were issued for; verify fails closed when a
-- caller expects a subject the challenge was not issued for (including
-- legacy rows where the subject is NULL). Additive and idempotent;
-- existing rows keep NULL subjects and stay usable only on flows that do
-- not expect a subject.
ALTER TABLE oxsteed_credit_stepup_challenges
  ADD COLUMN IF NOT EXISTS subject_type VARCHAR(64),
  ADD COLUMN IF NOT EXISTS subject_id VARCHAR(128);

CREATE INDEX IF NOT EXISTS idx_credit_stepup_challenges_subject
  ON oxsteed_credit_stepup_challenges (subject_type, subject_id)
  WHERE subject_type IS NOT NULL AND subject_id IS NOT NULL;
