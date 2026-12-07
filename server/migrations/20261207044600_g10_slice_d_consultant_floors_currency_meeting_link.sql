-- Group 10 audit cycle, slice D (Dec 6, 2026): G10-8 residual (item 13),
-- G10-33/G10-C3 (item 20), G10-34 (item 21).
--
-- 1. consultant_contractor_profiles.default_meeting_link: the consultant's
--    own meeting-room URL (G10-34). Bookings use this link instead of a
--    client-supplied one, so the client is never asked to supply their own
--    session's link. NULL until the consultant sets it.
-- 2. consulting_payments.currency: the currency the payment was actually
--    made in (G10-33/G10-C3). Existing rows are USD: every consulting
--    payment intent is created with currency 'usd' and off-platform
--    invoice payments are recorded in USD, so the DEFAULT backfills
--    history correctly. The CHECK is guarded with a table-scoped
--    pg_constraint lookup (conrelid), per the repo migration rule.
ALTER TABLE consultant_contractor_profiles
  ADD COLUMN IF NOT EXISTS default_meeting_link VARCHAR(500);

ALTER TABLE consulting_payments
  ADD COLUMN IF NOT EXISTS currency CHAR(3) NOT NULL DEFAULT 'USD';

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conname = 'consulting_payments_currency_check'
       AND conrelid = 'consulting_payments'::regclass
  ) THEN
    ALTER TABLE consulting_payments
      ADD CONSTRAINT consulting_payments_currency_check
      CHECK (currency ~ '^[A-Z]{3}$');
  END IF;
END $$;
