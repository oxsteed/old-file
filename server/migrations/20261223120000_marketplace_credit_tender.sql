-- D-3166: main OxSteed Credit tender portion of a marketplace order.
-- NULL means no main-Credit tender was used; bonus_paid_minor stays
-- the Bonus Credit portion. Refund/restore reconcile on this column.
ALTER TABLE marketplace_orders
  ADD COLUMN IF NOT EXISTS credit_paid_minor BIGINT
    CHECK (credit_paid_minor IS NULL OR credit_paid_minor >= 0);
