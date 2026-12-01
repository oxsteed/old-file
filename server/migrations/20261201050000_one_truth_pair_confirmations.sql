-- Email-audit batch B7 (D-1014): One Truth pair verdicts need two distinct
-- admins. Each confirm / dismiss vote is a row here; the pair's review row
-- only flips to 'confirmed' (or a confirmed pair only flips to
-- 'dismissed') once two different admins have voted the same way.
-- A single admin's first vote leaves the review row at its prior verdict
-- ('reviewed' for a first confirm) and is recorded with their notes.
CREATE TABLE IF NOT EXISTS one_truth_pair_confirmations (
  id SERIAL PRIMARY KEY,
  pair_key TEXT NOT NULL REFERENCES one_truth_pair_reviews(pair_key) ON DELETE CASCADE,
  admin_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  action TEXT NOT NULL CHECK (action IN ('confirm', 'dismiss')),
  notes TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (pair_key, admin_id, action)
);
CREATE INDEX IF NOT EXISTS idx_one_truth_pair_confirmations_pair
  ON one_truth_pair_confirmations (pair_key, action);
