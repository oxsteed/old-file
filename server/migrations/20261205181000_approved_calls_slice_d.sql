-- Approved-calls batch, slice D.
--
-- G-22 (D-1317): a business-funded Credit top-up must name the business
-- payment method that funds it. oxsteed_credit_topups gains
-- business_payment_method_id, a reference to the business_payment_methods
-- row the funder selected; the funding path refuses a request that names
-- no (or a foreign/disabled) business method, so the funder's own
-- personal card can no longer silently fund a "business-funded" top-up.
-- Self-service top-ups keep the column NULL.
--
-- D-100 (D-1323): consultant portfolio items default to hidden. The
-- server already defaulted a missing visibility to 'hidden' and the
-- client form already opens on hidden, but the column default was
-- 'public', so any insert that omitted the column published the item.
-- The default now matches the server and the client.
ALTER TABLE oxsteed_credit_topups
  ADD COLUMN IF NOT EXISTS business_payment_method_id UUID
    REFERENCES business_payment_methods(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_oxsteed_credit_topups_business_payment_method
  ON oxsteed_credit_topups(business_payment_method_id);

ALTER TABLE consultant_portfolio_items
  ALTER COLUMN visibility SET DEFAULT 'hidden';
