-- Stripe Connect transfer ids for lender outbound payouts.

ALTER TABLE lender_payout_releases
  ADD COLUMN IF NOT EXISTS stripe_transfer_id VARCHAR(255);

ALTER TABLE lender_withdrawal_requests
  ADD COLUMN IF NOT EXISTS stripe_transfer_id VARCHAR(255);

CREATE INDEX IF NOT EXISTS idx_lender_payout_releases_stripe_transfer
  ON lender_payout_releases (stripe_transfer_id)
  WHERE stripe_transfer_id IS NOT NULL;