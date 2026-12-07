-- Consulting multi-currency charging (Emile's call 2026-12-07, D-1450..D-1453).
--
-- 1. consulting_package_prices: an admin-set price for a package in a
--    specific currency, in that currency's ISO 4217 minor units (JPY has 0
--    decimals, KWD 3). A session whose consultant's home currency has a price
--    row is charged in that currency; otherwise it falls back to the package's
--    USD base_price with an explicit fallback reason. Nothing is ever
--    FX-converted.
-- 2. consulting_payments.access_blocked_at / access_blocked_reason: set when a
--    payment succeeded at Stripe but the paying-access gate refused to
--    complete it, so the admin payments view can show it for review (D-1403:
--    no auto-refund).
-- 3. consulting_payments.charge_currency_fallback: why a payment fell back to
--    USD (NULL when charged in the requested currency).
-- 4. consulting_invoices.currency: the currency an invoice is priced in.
--    Existing invoices are USD (every invoice so far was priced in USD).

CREATE TABLE IF NOT EXISTS consulting_package_prices (
  package_id BIGINT NOT NULL REFERENCES consulting_packages(id) ON DELETE CASCADE,
  currency CHAR(3) NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  amount_minor BIGINT NOT NULL CHECK (amount_minor > 0),
  updated_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (package_id, currency)
);

ALTER TABLE consulting_payments
  ADD COLUMN IF NOT EXISTS access_blocked_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS access_blocked_reason VARCHAR(100),
  ADD COLUMN IF NOT EXISTS charge_currency_fallback VARCHAR(40);

CREATE INDEX IF NOT EXISTS idx_consulting_payments_access_blocked
  ON consulting_payments (access_blocked_at)
  WHERE access_blocked_at IS NOT NULL;

ALTER TABLE consulting_invoices
  ADD COLUMN IF NOT EXISTS currency CHAR(3) NOT NULL DEFAULT 'USD';

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conname = 'consulting_invoices_currency_check'
       AND conrelid = 'consulting_invoices'::regclass
  ) THEN
    ALTER TABLE consulting_invoices
      ADD CONSTRAINT consulting_invoices_currency_check
      CHECK (currency ~ '^[A-Z]{3}$');
  END IF;
END $$;
