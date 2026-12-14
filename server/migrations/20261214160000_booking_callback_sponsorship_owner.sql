-- N4 residual (2026-12-14 G4 sweep): a sponsor-filed callback window
-- needs its owning sponsorship so a sponsor token lists only its own
-- callbacks, never another sponsor's. Additive only; legacy rows keep
-- NULL and stay visible to the booker, hidden from token sponsors.
ALTER TABLE booking_callbacks
  ADD COLUMN IF NOT EXISTS requested_by_sponsorship_id UUID
    REFERENCES booking_sponsorships(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_booking_callbacks_sponsorship
  ON booking_callbacks (requested_by_sponsorship_id)
  WHERE requested_by_sponsorship_id IS NOT NULL;
