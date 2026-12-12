-- Sweep #9 item 3 (D-1987): the recurring job scheduler spawned duplicate
-- chains because successor detection was a same-title live-job heuristic
-- and the parent_job_id link its header claimed never existed. A completed
-- parent respawned after its successor completed, so each cycle added a
-- duplicate live posting helpers could accept (duplicate jobs, duplicate
-- payments). The scheduler now records the parent link on every spawn and
-- this partial unique index makes one successor per parent a database
-- fact, not a heuristic: a second spawn for the same parent conflicts and
-- is a no-op. Additive and idempotent. Existing rows keep parent_job_id
-- NULL; the scheduler's legacy same-title guard covers chains spawned
-- before this link existed.
ALTER TABLE jobs
  ADD COLUMN IF NOT EXISTS parent_job_id UUID REFERENCES jobs(id) ON DELETE SET NULL;

CREATE UNIQUE INDEX IF NOT EXISTS idx_jobs_parent_job_id_unique
  ON jobs (parent_job_id)
  WHERE parent_job_id IS NOT NULL;
