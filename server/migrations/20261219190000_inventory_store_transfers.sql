-- Inventory remainder (2026-12-19): inter-store lot transfers on the one
-- lot ledger. A store transfer names an explicit destination item at a
-- different store (no twin auto-matching), moves FEFO lots preserving lot
-- number and expiry, and ledgers transfer_out / transfer_in adjustments.
-- Area transfers keep their shape; kind distinguishes the two so a
-- completed store transfer can never be re-labelled by a status flip.

ALTER TABLE restaurant_inventory_transfers
  ADD COLUMN IF NOT EXISTS kind VARCHAR(16) NOT NULL DEFAULT 'area'
    CHECK (kind IN ('area', 'store')),
  ADD COLUMN IF NOT EXISTS destination_item_id BIGINT
    REFERENCES restaurant_inventory_items(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS from_location_id BIGINT
    REFERENCES restaurant_locations(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS to_location_id BIGINT
    REFERENCES restaurant_locations(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS lot_quantity NUMERIC(12,3),
  ADD COLUMN IF NOT EXISTS completed_at TIMESTAMPTZ;

-- Store transfers must carry both stores and a destination item, and the
-- two stores must differ. Area rows are untouched.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conname = 'restaurant_inventory_transfers_store_shape_check'
       AND conrelid = 'restaurant_inventory_transfers'::regclass
  ) THEN
    ALTER TABLE restaurant_inventory_transfers
      ADD CONSTRAINT restaurant_inventory_transfers_store_shape_check
      CHECK (
        kind = 'area'
        OR (
          destination_item_id IS NOT NULL
          AND from_location_id IS NOT NULL
          AND to_location_id IS NOT NULL
          AND from_location_id <> to_location_id
        )
      );
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_restaurant_inventory_transfers_destination
  ON restaurant_inventory_transfers(restaurant_id, destination_item_id, created_at DESC)
  WHERE destination_item_id IS NOT NULL;

-- Ledger adjustment types for the two legs of a store transfer.
ALTER TABLE restaurant_inventory_adjustments
  DROP CONSTRAINT IF EXISTS restaurant_inventory_adjustments_adjustment_type_check;
ALTER TABLE restaurant_inventory_adjustments
  ADD CONSTRAINT restaurant_inventory_adjustments_adjustment_type_check
  CHECK (adjustment_type IN (
    'count', 'receive', 'waste', 'usage', 'correction', 'write_off',
    'transfer_out', 'transfer_in'
  ));
