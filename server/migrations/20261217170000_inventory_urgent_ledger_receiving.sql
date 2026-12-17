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

-- Idempotency payload hashes for the remaining client-operation writes, so
-- reusing an operation id with a different payload conflicts everywhere,
-- not only on adjustments and receipts.
ALTER TABLE restaurant_inventory_purchase_requests
  ADD COLUMN IF NOT EXISTS payload_hash VARCHAR(64);
ALTER TABLE restaurant_inventory_transfers
  ADD COLUMN IF NOT EXISTS payload_hash VARCHAR(64);
ALTER TABLE restaurant_inventory_supplier_issues
  ADD COLUMN IF NOT EXISTS payload_hash VARCHAR(64);

-- A delivery where nothing was accepted is a rejected receipt, recorded as
-- such instead of a partial that strands the purchase request.
ALTER TABLE restaurant_inventory_receipts
  DROP CONSTRAINT IF EXISTS restaurant_inventory_receipts_status_check;
ALTER TABLE restaurant_inventory_receipts
  ADD CONSTRAINT restaurant_inventory_receipts_status_check
    CHECK (status IN ('draft', 'received', 'partial', 'cancelled', 'rejected'));

-- Backfills. received_quantity is derived from accepted receipt lines, the
-- same sum receiving maintains; supplier_id resolves the recorded supplier
-- name against the restaurant's own supplier list (unique per restaurant);
-- unit cost currency defaults to the restaurant's currency where the item
-- never recorded one. Nothing is invented beyond those records.
UPDATE restaurant_inventory_purchase_requests pr
   SET received_quantity = COALESCE((
         SELECT SUM(l.accepted_quantity)
           FROM restaurant_inventory_receipt_lines l
           JOIN restaurant_inventory_receipts r ON r.id = l.receipt_id
          WHERE r.restaurant_id = pr.restaurant_id
            AND r.purchase_request_id = pr.id
            AND r.status NOT IN ('cancelled', 'rejected')
       ), 0)
 WHERE EXISTS (
         SELECT 1 FROM restaurant_inventory_receipts r
          WHERE r.restaurant_id = pr.restaurant_id
            AND r.purchase_request_id = pr.id
       );

UPDATE restaurant_inventory_purchase_requests pr
   SET supplier_id = s.id
  FROM restaurant_inventory_suppliers s
 WHERE pr.supplier_id IS NULL
   AND pr.supplier_name IS NOT NULL
   AND s.restaurant_id = pr.restaurant_id
   AND LOWER(TRIM(s.name)) = LOWER(TRIM(pr.supplier_name));

-- Legacy items keep a NULL unit_cost_currency_code: the currency of a
-- cost recorded before the column existed is unknown, and inventing the
-- restaurant currency would price it at an assumed exponent. Null is
-- excluded from money totals until an operator records a real currency.

-- Auto-reorder: uniqueness applies only while a draft is open. A terminal
-- request (received, delivered, rejected, cancelled) no longer blocks the
-- next draft for the same item and store forever.
DROP INDEX IF EXISTS uq_restaurant_purchase_requests_auto_reorder_key;
CREATE UNIQUE INDEX IF NOT EXISTS uq_restaurant_purchase_requests_auto_reorder_open
  ON restaurant_inventory_purchase_requests(restaurant_id, auto_reorder_key)
  WHERE auto_reorder_key IS NOT NULL
    AND status IN ('pending', 'approved', 'ordered', 'partially_received');
