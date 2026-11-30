-- 468 (approved-decisions batch, D-927): per-piece condition acknowledgments.
-- The pickup confirmation used to carry one acknowledgment for the whole
-- job because the item-photo model had no per-item condition record. A
-- driver could sign off on a damaged piece they never saw. Each collected
-- piece now gets its own row: who acknowledged it, when, and an optional
-- note (where damage is recorded). The job-level
-- pickup_condition_acknowledged flag stays as the summary. Additive,
-- idempotent: safe to run twice.
CREATE TABLE IF NOT EXISTS delivery_job_piece_conditions (
  id BIGSERIAL PRIMARY KEY,
  delivery_job_id BIGINT NOT NULL REFERENCES delivery_jobs(id) ON DELETE CASCADE,
  piece_index INT NOT NULL CHECK (piece_index >= 1),
  acknowledged BOOLEAN NOT NULL DEFAULT TRUE,
  note TEXT,
  acknowledged_by_user_id UUID NOT NULL REFERENCES users(id),
  acknowledged_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (delivery_job_id, piece_index)
);
CREATE INDEX IF NOT EXISTS idx_delivery_job_piece_conditions_job
  ON delivery_job_piece_conditions(delivery_job_id, piece_index);
