-- Sector review fix (MED 2, D-2211): a full refund restocks.
-- marketplace_stock_reservations gains a terminal 'restocked'
-- status as the idempotency anchor for the refund restock leg, so
-- a replayed refund settlement can never return the same units
-- twice. Additive and idempotent; no applied migration is edited.

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conname = 'marketplace_stock_reservations_status_check'
       AND conrelid = 'marketplace_stock_reservations'::regclass
  ) THEN
    ALTER TABLE marketplace_stock_reservations
      DROP CONSTRAINT marketplace_stock_reservations_status_check;
  END IF;
  ALTER TABLE marketplace_stock_reservations
    ADD CONSTRAINT marketplace_stock_reservations_status_check
    CHECK (status IN ('reserved', 'committed', 'released', 'restocked'));
END $$;
