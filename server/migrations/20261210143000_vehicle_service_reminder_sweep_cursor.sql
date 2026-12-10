-- G1-D5 (D-1889): persisted sweep cursor for the vehicle service reminder
-- job. The weekly sweep scanned `ORDER BY id ASC LIMIT 500` with no
-- cursor, so the same first 500 vehicles were scanned every tick and any
-- vehicle past them was never reminded. This table holds one keyset
-- cursor per job (job_name PK, last scanned id), so the sweep rotates
-- its window each tick and wraps to the start when it reaches the end.
-- Generic on purpose: other capped sweeps can adopt the same table by
-- job name without a new table. Additive only; no money tables touched.
CREATE TABLE IF NOT EXISTS job_sweep_cursors (
  job_name TEXT PRIMARY KEY,
  last_id BIGINT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
