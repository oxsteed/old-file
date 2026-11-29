-- Group 15 Slice 6f checkpoint 2 (778; D-840): partial fulfillment.
--
-- Verify-first: marketplace_order_items already carries a status column
-- (migration 134, VARCHAR(50) DEFAULT 'pending') with NO writers
-- anywhere, and a quantity column (migration 129, INT NOT NULL,
-- CHECK (quantity > 0)). What is missing is the fulfilled part:
-- how many of each line's quantity have been fulfilled. That is the
-- one new column here; status gains its first writers in the
-- fulfillment service (partial / fulfilled), and the order row is
-- never touched by fulfillment (its status only moves on ship,
-- delivery confirmation, refund, or cancel).
--
-- fulfilled_quantity is the stored record; the remaining quantity and
-- the none/partial/full summary are derived on read, never stored,
-- so they cannot drift from the stored lines. The range CHECK is the
-- second line of defense behind the service's pre-check: a line can
-- never record more fulfilled than ordered, and never a negative
-- count. Nothing here moves money.
ALTER TABLE marketplace_order_items
  ADD COLUMN IF NOT EXISTS fulfilled_quantity INT NOT NULL DEFAULT 0;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conname = 'marketplace_order_items_fulfilled_quantity_range'
       AND conrelid = 'marketplace_order_items'::regclass
  ) THEN
    ALTER TABLE marketplace_order_items
      ADD CONSTRAINT marketplace_order_items_fulfilled_quantity_range
      CHECK (fulfilled_quantity >= 0 AND fulfilled_quantity <= quantity);
  END IF;
END $$;
