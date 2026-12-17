-- Inventory urgent ledger/receiving slice (2026-12-17).
-- Lot-aware adjustments, expired/quarantined stock excluded from usable
-- quantity, purchase-request transition machine support (partially_received),
-- soft delete, idempotency payload hashes, and auto-reorder drafts that can
-- repeat after a terminal request instead of once per item forever.
-- Additive only; no existing stock quantity is rewritten by this migration.
-- Legacy stock with no lot rows stays an untracked bucket in application
-- logic; no expiry is invented for it here.

ALTER TABLE restaurant_inventory_items
  ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS deleted_by UUID REFERENCES users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS unit_cost_currency_code VARCHAR(3);

ALTER TABLE restaurant_inventory_lots
  ADD COLUMN IF NOT EXISTS status VARCHAR(20) NOT NULL DEFAULT 'active',
  ADD COLUMN IF NOT EXISTS quarantine_reason TEXT,
  ADD COLUMN IF NOT EXISTS quarantined_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS quarantined_by UUID REFERENCES users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS written_off_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS written_off_by UUID REFERENCES users(id) ON DELETE SET NULL;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conname = 'restaurant_inventory_lots_status_check'
       AND conrelid = 'restaurant_inventory_lots'::regclass
  ) THEN
    ALTER TABLE restaurant_inventory_lots
      ADD CONSTRAINT restaurant_inventory_lots_status_check
      CHECK (status IN ('active', 'quarantined', 'written_off'));
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_restaurant_inventory_lots_status_expiry
  ON restaurant_inventory_lots(restaurant_id, inventory_item_id, status, expires_at)
  WHERE quantity > 0;

ALTER TABLE restaurant_inventory_adjustments
  ADD COLUMN IF NOT EXISTS payload_hash VARCHAR(64);

ALTER TABLE restaurant_inventory_adjustments
  DROP CONSTRAINT IF EXISTS restaurant_inventory_adjustments_adjustment_type_check;
ALTER TABLE restaurant_inventory_adjustments
  ADD CONSTRAINT restaurant_inventory_adjustments_adjustment_type_check
    CHECK (adjustment_type IN ('count', 'receive', 'waste', 'usage', 'correction', 'write_off'));

ALTER TABLE restaurant_inventory_purchase_requests
  DROP CONSTRAINT IF EXISTS restaurant_inventory_purchase_requests_status_check;
ALTER TABLE restaurant_inventory_purchase_requests
  ADD CONSTRAINT restaurant_inventory_purchase_requests_status_check
    CHECK (status IN ('pending', 'approved', 'ordered', 'partially_received',
                      'received', 'delivered', 'rejected', 'cancelled')),
  ADD COLUMN IF NOT EXISTS supplier_id BIGINT
    REFERENCES restaurant_inventory_suppliers(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS received_quantity NUMERIC(12,3) NOT NULL DEFAULT 0;

ALTER TABLE restaurant_inventory_receipts
  ADD COLUMN IF NOT EXISTS payload_hash VARCHAR(64);

-- Auto-reorder: uniqueness applies only while a draft is open. A terminal
-- request (received, delivered, rejected, cancelled) no longer blocks the
-- next draft for the same item and store forever.
DROP INDEX IF EXISTS uq_restaurant_purchase_requests_auto_reorder_key;
CREATE UNIQUE INDEX IF NOT EXISTS uq_restaurant_purchase_requests_auto_reorder_open
  ON restaurant_inventory_purchase_requests(restaurant_id, auto_reorder_key)
  WHERE auto_reorder_key IS NOT NULL
    AND status IN ('pending', 'approved', 'ordered', 'partially_received');
