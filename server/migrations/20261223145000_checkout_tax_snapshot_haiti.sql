-- Batch A (2026-12-23): funding-source checkout tax snapshot + Haiti TCA.
--
-- marketplace_orders.tax_snapshot persists the exact checkoutTaxEngine
-- quote that priced the order (gross/net base, promo funding source,
-- Bonus/Credit tender funding, jurisdiction kind, rate, estimate vs
-- collectible), so settlement, refunds, and audits never re-derive
-- tax from later promo/seller state. Legacy orders keep NULL; a NULL
-- snapshot never matches a new intent's terms (pending orders retire).
--
-- businesses.tca_registered is the seller's declared Haiti TCA status:
-- TRUE charges the 10% TCA, FALSE is the franchise regime (no TCA
-- charged), NULL is unknown and domestic Haiti checkout fails closed
-- until the seller declares. No default is invented for existing rows.
--
-- marketplace_products.is_digital marks digital lines; digital into
-- Haiti is counsel-gated and checkout fails closed while that gate
-- stands. Existing products are physical until marked otherwise.
ALTER TABLE marketplace_orders
  ADD COLUMN IF NOT EXISTS tax_snapshot JSONB;

ALTER TABLE businesses
  ADD COLUMN IF NOT EXISTS tca_registered BOOLEAN;

ALTER TABLE marketplace_products
  ADD COLUMN IF NOT EXISTS is_digital BOOLEAN NOT NULL DEFAULT FALSE;

COMMENT ON COLUMN marketplace_orders.tax_snapshot IS
  'checkoutTaxEngine snapshot that priced this order (funding-source gross/net base, jurisdiction, rate, collectible vs estimate)';
COMMENT ON COLUMN businesses.tca_registered IS
  'Declared Haiti TCA status: true charges 10% TCA, false franchise (no TCA), null unknown (domestic HT checkout fails closed)';
COMMENT ON COLUMN marketplace_products.is_digital IS
  'Digital line marker; digital into Haiti is counsel-gated at checkout';
