-- A manual funding proof is a private object owned by one immutable submission.
-- Historical proof_url values lack a durable submitting actor; no unsafe URL
-- backfill or re-mint is performed. Reviewers can request the original again.
ALTER TABLE restaurant_credit_funding_submissions
  ADD COLUMN IF NOT EXISTS proof_storage_key TEXT,
  ADD COLUMN IF NOT EXISTS proof_submitted_by UUID,
  ADD COLUMN IF NOT EXISTS proof_content_hash CHAR(64);
CREATE UNIQUE INDEX IF NOT EXISTS credit_funding_proof_one_submission
  ON restaurant_credit_funding_submissions(proof_storage_key)
  WHERE proof_storage_key IS NOT NULL;
