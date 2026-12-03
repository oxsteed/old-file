-- Track who queued a payout release so approvers cannot approve their own request.
ALTER TABLE IF EXISTS lender_payout_releases
  ADD COLUMN IF NOT EXISTS requested_by UUID REFERENCES users(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_lender_payout_releases_requested_by
  ON lender_payout_releases (requested_by);