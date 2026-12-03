-- Stripe Financial Connections bank linkage + payout destination refs.

ALTER TABLE lender_profiles
  ADD COLUMN IF NOT EXISTS stripe_customer_id VARCHAR(255),
  ADD COLUMN IF NOT EXISTS stripe_fc_account_id VARCHAR(255),
  ADD COLUMN IF NOT EXISTS stripe_bank_payment_method_id VARCHAR(255);

ALTER TABLE lender_payout_releases
  ADD COLUMN IF NOT EXISTS payout_destination_ref VARCHAR(255),
  ADD COLUMN IF NOT EXISTS stripe_outbound_ref VARCHAR(255);

ALTER TABLE lender_withdrawal_requests
  ADD COLUMN IF NOT EXISTS scheduled_payout_id UUID REFERENCES lender_scheduled_payouts(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_lender_profiles_stripe_customer
  ON lender_profiles (stripe_customer_id)
  WHERE stripe_customer_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_lender_commitments_stripe_pi
  ON lender_commitments (stripe_payment_intent_id)
  WHERE stripe_payment_intent_id IS NOT NULL;