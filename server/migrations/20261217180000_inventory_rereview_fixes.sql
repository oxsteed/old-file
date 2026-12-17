-- Inventory re-review fixes (2026-12-17): AddItem idempotency, substitute
-- supplier receiving variance, invoice-match variance, and lot-action replay.
-- Additive only.

ALTER TABLE restaurant_inventory_items
  ADD COLUMN IF NOT EXISTS client_operation_id UUID,
  ADD COLUMN IF NOT EXISTS payload_hash VARCHAR(64);

CREATE UNIQUE INDEX IF NOT EXISTS uq_restaurant_inventory_items_operation
  ON restaurant_inventory_items(restaurant_id, client_operation_id)
  WHERE client_operation_id IS NOT NULL;

ALTER TABLE restaurant_inventory_receipts
  ADD COLUMN IF NOT EXISTS expected_supplier_id BIGINT
    REFERENCES restaurant_inventory_suppliers(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS expected_supplier_name TEXT,
  ADD COLUMN IF NOT EXISTS supplier_mismatch_reason TEXT,
  ADD COLUMN IF NOT EXISTS supplier_mismatch_approved_by UUID
    REFERENCES users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS invoice_expected_total_cents INTEGER,
  ADD COLUMN IF NOT EXISTS invoice_variance_cents INTEGER,
  ADD COLUMN IF NOT EXISTS invoice_variance_bps INTEGER;

ALTER TABLE restaurant_inventory_lots
  ADD COLUMN IF NOT EXISTS lot_operation_id UUID,
  ADD COLUMN IF NOT EXISTS lot_operation_hash VARCHAR(64);

CREATE UNIQUE INDEX IF NOT EXISTS uq_restaurant_inventory_lots_operation
  ON restaurant_inventory_lots(restaurant_id, lot_operation_id)
  WHERE lot_operation_id IS NOT NULL;

ALTER TABLE restaurant_inventory_suppliers
  ADD COLUMN IF NOT EXISTS client_operation_id UUID,
  ADD COLUMN IF NOT EXISTS payload_hash VARCHAR(64);
CREATE UNIQUE INDEX IF NOT EXISTS uq_restaurant_inventory_suppliers_operation
  ON restaurant_inventory_suppliers(restaurant_id, client_operation_id)
  WHERE client_operation_id IS NOT NULL;

ALTER TABLE restaurant_inventory_storage_areas
  ADD COLUMN IF NOT EXISTS client_operation_id UUID,
  ADD COLUMN IF NOT EXISTS payload_hash VARCHAR(64);
CREATE UNIQUE INDEX IF NOT EXISTS uq_restaurant_inventory_areas_operation
  ON restaurant_inventory_storage_areas(restaurant_id, client_operation_id)
  WHERE client_operation_id IS NOT NULL;

-- Three-decimal currencies (KWD, BHD, ...) need three fractional digits in
-- major-unit cost columns; NUMERIC(12,2) silently rounded them.
ALTER TABLE restaurant_inventory_items
  ALTER COLUMN unit_cost TYPE NUMERIC(14,3);
ALTER TABLE restaurant_inventory_supplier_catalog
  ALTER COLUMN unit_cost TYPE NUMERIC(14,3);
