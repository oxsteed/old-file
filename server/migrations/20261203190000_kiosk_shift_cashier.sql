-- Slice B item 10 (RC-20): record the staff member who opened and closed
-- each kiosk cashier shift, so cash movement is attributable to a person.
-- Columns are NULLable: shifts opened before this migration have no
-- cashier of record. The open/close controllers stamp these from the
-- device staff session (X-Staff-Session); a session for a label-only PIN
-- (no staff_user_id) is refused there, not here.
ALTER TABLE oxsteed_credit_kiosk_shifts
  ADD COLUMN IF NOT EXISTS opened_by_user_id UUID REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE oxsteed_credit_kiosk_shifts
  ADD COLUMN IF NOT EXISTS closed_by_user_id UUID REFERENCES users(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS idx_credit_kiosk_shifts_opened_by
  ON oxsteed_credit_kiosk_shifts (opened_by_user_id);
CREATE INDEX IF NOT EXISTS idx_credit_kiosk_shifts_closed_by
  ON oxsteed_credit_kiosk_shifts (closed_by_user_id);
