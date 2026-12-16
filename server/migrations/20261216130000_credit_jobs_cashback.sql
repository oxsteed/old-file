-- Credit cashback jobs vertical (slice B, 2026-12-15). Additive only.
-- Bonus tender columns on jobs for the tender slice (slice D): the
-- portion of a job price paid with Bonus Credit and the spend
-- reference that funded it. The jobs earn hook subtracts
-- bonus_paid_minor from the eligible base (bonus never earns bonus)
-- and refund clawback restores spent bonus by the cumulative refund
-- fraction against reference job/<id>. Nullable: NULL means no bonus
-- tender was used, which every existing row honestly is.
ALTER TABLE jobs
  ADD COLUMN IF NOT EXISTS bonus_paid_minor BIGINT
    CHECK (bonus_paid_minor IS NULL OR bonus_paid_minor >= 0),
  ADD COLUMN IF NOT EXISTS bonus_spend_reference VARCHAR(200);

-- Jobs earn reconciliation sweep: completed jobs without an earn
-- event, newest window first. Partial index keeps the sweep scan
-- bounded as the jobs table grows.
CREATE INDEX IF NOT EXISTS idx_jobs_completed_cashback_sweep
  ON jobs (completed_at)
  WHERE status IN ('completed', 'closed') AND completed_at IS NOT NULL;
