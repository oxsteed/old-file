-- Already-counted late cash is a correction, not cash placed in a new
-- drawer. The normal payment ledger row deliberately has no shift_id.
-- Preserve the closed drawer's original count/expected/variance unchanged.
CREATE TABLE IF NOT EXISTS restaurant_pos_late_cash_corrections (
  id BIGSERIAL PRIMARY KEY,
  restaurant_id BIGINT NOT NULL REFERENCES food_restaurants(id) ON DELETE RESTRICT,
  location_id BIGINT NOT NULL,
  shift_id BIGINT NOT NULL REFERENCES restaurant_pos_shifts(id) ON DELETE RESTRICT,
  food_order_id BIGINT NOT NULL REFERENCES food_orders(id) ON DELETE RESTRICT,
  pos_payment_id BIGINT NOT NULL UNIQUE REFERENCES restaurant_pos_payments(id) ON DELETE RESTRICT,
  original_staff_user_id UUID NOT NULL,
  manager_user_id UUID NOT NULL,
  amount_cents INTEGER NOT NULL CHECK (amount_cents > 0),
  currency_code CHAR(3) NOT NULL CHECK (currency_code ~ '^[A-Z]{3}$'),
  counted_cents INTEGER NOT NULL CHECK (counted_cents >= 0),
  expected_cents INTEGER NOT NULL CHECK (expected_cents >= 0),
  overage_cents INTEGER NOT NULL CHECK (overage_cents > 0),
  prior_corrections_cents INTEGER NOT NULL CHECK (prior_corrections_cents >= 0),
  reason_code VARCHAR(48) NOT NULL CHECK (reason_code = 'verified_closed_drawer_cash_overage'),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (restaurant_id, food_order_id),
  CHECK (overage_cents = counted_cents - expected_cents),
  CHECK (amount_cents <= overage_cents - prior_corrections_cents),
  FOREIGN KEY (restaurant_id, location_id) REFERENCES restaurant_locations(restaurant_id,id) ON DELETE RESTRICT
);
CREATE INDEX IF NOT EXISTS idx_pos_late_cash_corrections_shift
  ON restaurant_pos_late_cash_corrections(restaurant_id,shift_id);
CREATE INDEX IF NOT EXISTS idx_pos_late_cash_corrections_order
  ON restaurant_pos_late_cash_corrections(food_order_id);
CREATE INDEX IF NOT EXISTS idx_pos_late_cash_corrections_created
  ON restaurant_pos_late_cash_corrections(restaurant_id,created_at DESC,id DESC);

-- Historical actor UUIDs are intentionally retained without mutable user FKs.
-- No manager or application operation may update or remove a correction.
CREATE OR REPLACE FUNCTION forbid_pos_late_cash_correction_mutation()
RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'POS late cash correction is append-only' USING ERRCODE = '23514';
END;
$$ LANGUAGE plpgsql;
DROP TRIGGER IF EXISTS trg_pos_late_cash_correction_immutable ON restaurant_pos_late_cash_corrections;
CREATE TRIGGER trg_pos_late_cash_correction_immutable
  BEFORE UPDATE OR DELETE ON restaurant_pos_late_cash_corrections
  FOR EACH ROW EXECUTE FUNCTION forbid_pos_late_cash_correction_mutation();
