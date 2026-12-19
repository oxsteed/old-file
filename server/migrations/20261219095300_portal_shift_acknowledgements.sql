-- Portal schedule/pay checkpoint (D-2334): employee acknowledgement of a
-- published shift, keyed to a fingerprint of the shift's contract terms
-- (date, start, end, role, store). A manager edit after acknowledgement
-- changes the fingerprint, so the acknowledgement no longer matches and
-- the employee is asked again; the old row stays as evidence. Append-only
-- in practice: rows are never updated, a re-acknowledgement is a new row.
CREATE TABLE IF NOT EXISTS business_staff_shift_acknowledgements (
  id BIGSERIAL PRIMARY KEY,
  business_id INTEGER NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  restaurant_id BIGINT REFERENCES food_restaurants(id) ON DELETE CASCADE,
  shift_id BIGINT NOT NULL REFERENCES business_staff_shifts(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  shift_fingerprint TEXT NOT NULL,
  acknowledged_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (shift_id, user_id, shift_fingerprint)
);
CREATE INDEX IF NOT EXISTS idx_shift_acks_user
  ON business_staff_shift_acknowledgements (user_id, acknowledged_at DESC);
