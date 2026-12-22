-- Inventory remainder next (2026-12-22, D-2700..D-2707): POS partial-refund
-- restock, in-transit store transfers with receiving confirmation, and
-- recipe theoretical-vs-actual depth, all on the one lot ledger.
-- Additive only; no existing stock quantity is rewritten here.
--
-- Partial restock: a consumed reservation can be restored in dish-unit
-- slices. restored_quantity on the reservation and on each lot consumption
-- is the cumulative guard that makes a second partial refund, a replay, or
-- a later full cancel-restore restore only the remainder, never twice.
ALTER TABLE restaurant_inventory_order_reservations
  ADD COLUMN IF NOT EXISTS restored_quantity NUMERIC(12,3) NOT NULL DEFAULT 0
    CHECK (restored_quantity >= 0);
ALTER TABLE restaurant_inventory_lot_consumptions
  ADD COLUMN IF NOT EXISTS restored_quantity NUMERIC(12,3) NOT NULL DEFAULT 0
    CHECK (restored_quantity >= 0);

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conname = 'restaurant_inventory_reservations_restored_bound_check'
       AND conrelid = 'restaurant_inventory_order_reservations'::regclass
  ) THEN
    ALTER TABLE restaurant_inventory_order_reservations
      ADD CONSTRAINT restaurant_inventory_reservations_restored_bound_check
      CHECK (restored_quantity <= quantity);
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conname = 'restaurant_inventory_lot_consumptions_restored_bound_check'
       AND conrelid = 'restaurant_inventory_lot_consumptions'::regclass
  ) THEN
    ALTER TABLE restaurant_inventory_lot_consumptions
      ADD CONSTRAINT restaurant_inventory_lot_consumptions_restored_bound_check
      CHECK (restored_quantity <= quantity);
  END IF;
END $$;

-- One row per (refund idempotency key, order line) restocked. This is the
-- dish-unit truth the recipe report subtracts from theoretical usage and
-- the replay guard for the money legs that carry a restock: the same key
-- with different lines is a conflict, never a second restore.
CREATE TABLE IF NOT EXISTS restaurant_inventory_refund_restores (
  id BIGSERIAL PRIMARY KEY,
  restaurant_id BIGINT NOT NULL REFERENCES food_restaurants(id) ON DELETE CASCADE,
  location_id BIGINT REFERENCES restaurant_locations(id) ON DELETE SET NULL,
  food_order_id BIGINT NOT NULL REFERENCES food_orders(id) ON DELETE CASCADE,
  food_order_item_id BIGINT NOT NULL REFERENCES food_order_items(id) ON DELETE CASCADE,
  dish_quantity INTEGER NOT NULL CHECK (dish_quantity > 0),
  idempotency_key VARCHAR(200) NOT NULL,
  payload_hash VARCHAR(64) NOT NULL,
  actor_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (restaurant_id, idempotency_key, food_order_item_id)
);
CREATE INDEX IF NOT EXISTS idx_restaurant_inventory_refund_restores_order
  ON restaurant_inventory_refund_restores(restaurant_id, food_order_id, food_order_item_id);

-- In-transit store transfers: dispatch deducts the source and stages the
-- lot share at the destination in 'in_transit' lots that are on hand
-- nowhere (excluded from lot totals in application logic). Receiving
-- confirmation credits the destination for what actually arrived; a
-- shortfall closed with a reason lands in discrepancy_quantity, never in
-- destination stock.
ALTER TABLE restaurant_inventory_lots
  DROP CONSTRAINT IF EXISTS restaurant_inventory_lots_status_check;
ALTER TABLE restaurant_inventory_lots
  ADD CONSTRAINT restaurant_inventory_lots_status_check
  CHECK (status IN ('active', 'quarantined', 'written_off', 'in_transit'));

ALTER TABLE restaurant_inventory_transfers
  DROP CONSTRAINT IF EXISTS restaurant_inventory_transfers_status_check;
ALTER TABLE restaurant_inventory_transfers
  ADD CONSTRAINT restaurant_inventory_transfers_status_check
  CHECK (status IN ('pending', 'in_transit', 'partially_received', 'completed', 'cancelled'));
ALTER TABLE restaurant_inventory_transfers
  ADD COLUMN IF NOT EXISTS received_quantity NUMERIC(12,3) NOT NULL DEFAULT 0
    CHECK (received_quantity >= 0),
  ADD COLUMN IF NOT EXISTS discrepancy_quantity NUMERIC(12,3) NOT NULL DEFAULT 0
    CHECK (discrepancy_quantity >= 0),
  ADD COLUMN IF NOT EXISTS received_lot_quantity NUMERIC(12,3) NOT NULL DEFAULT 0
    CHECK (received_lot_quantity >= 0),
  ADD COLUMN IF NOT EXISTS dispatched_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS received_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS received_by UUID REFERENCES users(id) ON DELETE SET NULL;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conname = 'restaurant_inventory_transfers_received_bound_check'
       AND conrelid = 'restaurant_inventory_transfers'::regclass
  ) THEN
    ALTER TABLE restaurant_inventory_transfers
      ADD CONSTRAINT restaurant_inventory_transfers_received_bound_check
      CHECK (received_quantity + discrepancy_quantity <= quantity);
  END IF;
END $$;

ALTER TABLE restaurant_inventory_lots
  ADD COLUMN IF NOT EXISTS transfer_id BIGINT
    REFERENCES restaurant_inventory_transfers(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS idx_restaurant_inventory_lots_transfer
  ON restaurant_inventory_lots(transfer_id, status)
  WHERE transfer_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_restaurant_inventory_transfers_in_transit
  ON restaurant_inventory_transfers(restaurant_id, to_location_id, dispatched_at)
  WHERE status IN ('in_transit', 'partially_received');

-- One row per receiving confirmation, replay-safe by client operation id.
CREATE TABLE IF NOT EXISTS restaurant_inventory_transfer_receipts (
  id BIGSERIAL PRIMARY KEY,
  restaurant_id BIGINT NOT NULL REFERENCES food_restaurants(id) ON DELETE CASCADE,
  transfer_id BIGINT NOT NULL REFERENCES restaurant_inventory_transfers(id) ON DELETE CASCADE,
  quantity NUMERIC(12,3) NOT NULL DEFAULT 0 CHECK (quantity >= 0),
  discrepancy_quantity NUMERIC(12,3) NOT NULL DEFAULT 0 CHECK (discrepancy_quantity >= 0),
  note TEXT,
  received_by UUID REFERENCES users(id) ON DELETE SET NULL,
  client_operation_id UUID,
  payload_hash VARCHAR(64),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (quantity + discrepancy_quantity > 0)
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_restaurant_inventory_transfer_receipt_operation
  ON restaurant_inventory_transfer_receipts(restaurant_id, client_operation_id)
  WHERE client_operation_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_restaurant_inventory_transfer_receipts_transfer
  ON restaurant_inventory_transfer_receipts(transfer_id, created_at);

-- Ledger leg for a closed-short in-transit discrepancy. The quantity delta
-- is recorded against the destination item at zero on-hand change by the
-- application (the stock never arrived); the type exists so the loss is a
-- first-class ledger fact, not a note.
ALTER TABLE restaurant_inventory_adjustments
  DROP CONSTRAINT IF EXISTS restaurant_inventory_adjustments_adjustment_type_check;
ALTER TABLE restaurant_inventory_adjustments
  ADD CONSTRAINT restaurant_inventory_adjustments_adjustment_type_check
  CHECK (adjustment_type IN (
    'count', 'receive', 'waste', 'usage', 'correction', 'write_off',
    'transfer_out', 'transfer_in', 'transfer_discrepancy'
  ));
