-- Lender schema hygiene (audit P3-6).

CREATE UNIQUE INDEX IF NOT EXISTS idx_lender_one_principal_per_commitment
  ON lender_scheduled_payouts (commitment_id)
  WHERE kind = 'principal';

CREATE UNIQUE INDEX IF NOT EXISTS idx_lender_commitments_stripe_pi_unique
  ON lender_commitments (stripe_payment_intent_id)
  WHERE stripe_payment_intent_id IS NOT NULL;