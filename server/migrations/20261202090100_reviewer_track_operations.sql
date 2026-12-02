-- Group 17 slice 10 (Track operations; D-1074..D-1078).
--
-- D-1078 (900): decision quality sampling. A sample is a recorded run,
-- not a live random draw: creating a run draws approve/decline decisions
-- from the chosen period and stores the sampled decision ids here, so
-- re-reading the run returns the same sample. Reviewing a sample records
-- an outcome (confirmed or concern) plus an optional note on the sample
-- row only; the original decision and its immutable history row are never
-- mutated. The other four reports (896-899) read live data and need no
-- table: the queue age report reads the scoped queue, the volume report
-- reads the immutable history tables, the pending-information summary
-- reads access_information_requests, and the provisioning delay report
-- reads signup_provisioning_requests.
--
-- request_id is TEXT because the two halves have different id types
-- (access requests are BIGINT, provisioning requests are UUID); the
-- source column says which table the decision lives in.
CREATE TABLE IF NOT EXISTS access_decision_quality_samples (
  id              BIGSERIAL    PRIMARY KEY,
  run_id          UUID         NOT NULL,
  source          TEXT         NOT NULL CHECK (source IN ('access', 'provisioning')),
  decision_id     BIGINT       NOT NULL,
  request_id      TEXT         NOT NULL,
  capability      TEXT         NOT NULL,
  period_start    DATE         NOT NULL,
  period_end      DATE         NOT NULL,
  sampled_by      UUID         REFERENCES users(id) ON DELETE SET NULL,
  sampled_at      TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
  review_outcome  TEXT         NOT NULL DEFAULT 'pending'
                CHECK (review_outcome IN ('pending', 'confirmed', 'concern')),
  review_note     TEXT,
  reviewed_by     UUID         REFERENCES users(id) ON DELETE SET NULL,
  reviewed_at     TIMESTAMPTZ,
  created_at      TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
  updated_at      TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
  CONSTRAINT access_decision_quality_samples_one_per_run UNIQUE (run_id, source, decision_id),
  CONSTRAINT access_decision_quality_samples_review_shape CHECK (
    (review_outcome = 'pending' AND reviewed_by IS NULL AND reviewed_at IS NULL)
    OR (review_outcome <> 'pending' AND reviewed_by IS NOT NULL AND reviewed_at IS NOT NULL)
  )
);

CREATE INDEX IF NOT EXISTS access_decision_quality_samples_run_idx
  ON access_decision_quality_samples (run_id, sampled_at);
CREATE INDEX IF NOT EXISTS access_decision_quality_samples_capability_idx
  ON access_decision_quality_samples (capability, period_start, sampled_at);
