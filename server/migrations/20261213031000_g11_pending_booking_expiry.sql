-- G11R-A5: pending tool-rental booking requests expire instead of
-- blocking the calendar forever. A request that the owner has not
-- approved within 72 hours, or whose start date has passed, moves to
-- the new 'expired' status (lazily, on calendar/conflict/list reads).
-- Additive only: one new status value and one nullable timestamp.

ALTER TABLE tool_rentals_bookings
  ADD COLUMN IF NOT EXISTS expired_at TIMESTAMPTZ;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1
      FROM pg_constraint
     WHERE conname = 'tool_rentals_bookings_status_check'
       AND conrelid = 'tool_rentals_bookings'::regclass
  ) THEN
    ALTER TABLE tool_rentals_bookings
      DROP CONSTRAINT tool_rentals_bookings_status_check;
  END IF;
END $$;

ALTER TABLE tool_rentals_bookings
  ADD CONSTRAINT tool_rentals_bookings_status_check
  CHECK (status IN ('pending', 'invoice_sent', 'payment_confirmed', 'returned', 'completed', 'cancelled', 'expired'));
