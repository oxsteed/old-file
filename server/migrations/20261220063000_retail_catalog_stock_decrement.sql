-- Retail decrement/catalog checkpoint (2026-12-20).
--
-- A paid marketplace order for a business catalog product used to
-- decrement only the marketplace mirror row. The catalog source of
-- truth (business_product_inventory) never moved, so the owner's
-- stock counts and low-stock alerts stayed wrong forever and the
-- mirror sync had to subtract every committed sale from catalog
-- stock on each refresh to avoid reopening sold units.
--
-- catalog_stock_applied_at marks a committed reservation whose units
-- have actually been taken out of business_product_inventory. The
-- sync subtracts only committed rows without the mark (sales from
-- before this change), so new sales are never subtracted twice and
-- historical sales never reopen.
--
-- Stock-history rows gain a reference so a refund can return units
-- to the exact variants the sale took them from.
BEGIN;

ALTER TABLE marketplace_stock_reservations
  ADD COLUMN IF NOT EXISTS catalog_stock_applied_at TIMESTAMPTZ;

ALTER TABLE business_product_stock_history
  ADD COLUMN IF NOT EXISTS reference_type VARCHAR(50),
  ADD COLUMN IF NOT EXISTS reference_id TEXT;

CREATE INDEX IF NOT EXISTS idx_business_product_stock_history_reference
  ON business_product_stock_history(reference_type, reference_id)
  WHERE reference_type IS NOT NULL;

COMMIT;
