-- ADMIN-B4 (2026-12-11 admin audit): one Stripe transfer could be reused
-- as the payment reference for several same-amount driver payouts, and
-- the transfer destination was never recorded or matched. A non-empty
-- payment_reference is now unique across delivery_driver_payouts (the
-- application pre-checks and maps a violation to 409
-- driver_payout_reference_reused; this index is the race-proof backstop),
-- and the payout row snapshots the Stripe destination account the
-- transfer actually paid. Additive and idempotent. Note: if production
-- already holds duplicate non-empty references, creating the unique
-- index fails and the duplicates must be resolved first; that failure
-- is the guard working, not a migration defect.
ALTER TABLE delivery_driver_payouts
  ADD COLUMN IF NOT EXISTS stripe_destination_account_id VARCHAR(255);

CREATE UNIQUE INDEX IF NOT EXISTS idx_delivery_driver_payouts_payment_reference_unique
  ON delivery_driver_payouts (payment_reference)
  WHERE payment_reference IS NOT NULL AND btrim(payment_reference) <> '';
