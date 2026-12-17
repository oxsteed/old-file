-- Encryption Phase 1: audit trail for keyring rotation sweeps.
-- One row per non-dry-run sweep: who ran it, how many blobs converted,
-- concurrent-write skips, undecryptable-blob errors, and the full
-- before/after generation counts (the zero-v1 proof artifact).
-- Additive only; no existing table is touched.

CREATE TABLE IF NOT EXISTS encryption_rotation_runs (
  id BIGSERIAL PRIMARY KEY,
  mode VARCHAR(20) NOT NULL DEFAULT 'sweep',
  actor_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  converted INTEGER NOT NULL DEFAULT 0,
  skipped_concurrent INTEGER NOT NULL DEFAULT 0,
  errors INTEGER NOT NULL DEFAULT 0,
  report JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_encryption_rotation_runs_created
  ON encryption_rotation_runs (created_at DESC);
