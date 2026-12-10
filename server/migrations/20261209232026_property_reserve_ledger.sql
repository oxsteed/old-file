-- Groups 5+6 slice C (G6-R29, D-1818): maintenance reserve ledger.
-- reserve_balance_cents on properties was a hand-typed number with no
-- audit trail; the ledger makes every movement attributable and the
-- funded % checkable. The balance is derived as the signed SUM of
-- movements; reserve_balance_cents stays only as a cached derived value,
-- refreshed in the same transaction as each movement.
CREATE TABLE IF NOT EXISTS property_reserve_movements (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  property_id UUID NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
  direction VARCHAR(16) NOT NULL,
  amount_cents INTEGER NOT NULL,
  reason TEXT NOT NULL,
  actor_id UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_property_reserve_movements_property
  ON property_reserve_movements (property_id);
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'property_reserve_movements'::regclass AND conname = 'property_reserve_movements_direction_check') THEN
    ALTER TABLE property_reserve_movements ADD CONSTRAINT property_reserve_movements_direction_check CHECK (direction IN ('contribution', 'withdrawal'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'property_reserve_movements'::regclass AND conname = 'property_reserve_movements_amount_check') THEN
    ALTER TABLE property_reserve_movements ADD CONSTRAINT property_reserve_movements_amount_check CHECK (amount_cents > 0);
  END IF;
END $$;
-- Backfill (D-1818 flip): an existing positive balance becomes one
-- opening contribution with reason opening_balance, so no history is
-- lost. Guarded: only properties with no movements yet.
INSERT INTO property_reserve_movements (property_id, direction, amount_cents, reason, actor_id)
SELECT p.id, 'contribution', p.reserve_balance_cents, 'opening_balance', p.created_by
FROM properties p
WHERE p.reserve_balance_cents IS NOT NULL AND p.reserve_balance_cents > 0
  AND NOT EXISTS (SELECT 1 FROM property_reserve_movements m WHERE m.property_id = p.id);
-- Sync the cached balances to the derived sums for backfilled properties.
UPDATE properties p SET reserve_balance_cents = sub.balance
FROM (SELECT property_id, COALESCE(SUM(CASE WHEN direction = 'contribution' THEN amount_cents WHEN direction = 'withdrawal' THEN -amount_cents ELSE 0 END), 0)::int AS balance
      FROM property_reserve_movements GROUP BY property_id) sub
WHERE p.id = sub.property_id;
