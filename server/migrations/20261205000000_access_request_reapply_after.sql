-- My applications inbox: optional date after which a declined applicant may
-- apply again. Additive and idempotent. No backfill: NULL means no waiting
-- period, and the UI hides the "Apply again after" line.

ALTER TABLE IF EXISTS access_requests
  ADD COLUMN IF NOT EXISTS reapply_after TIMESTAMPTZ;

CREATE INDEX IF NOT EXISTS access_requests_reapply_after_idx
  ON access_requests (applicant_id, reapply_after)
  WHERE reapply_after IS NOT NULL;
