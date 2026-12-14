-- G5 slice S4 (BO-B12/BO-B18, D-2174): real event timestamps instead of
-- updated_at proxies.
--   business_appointments.paid_at / payment_method: written when an
--     off-platform payment is recorded (recordAppointmentPayment). Legacy
--     paid rows keep NULL: their payment time/method is unknown and is
--     labeled as such, never backfilled from updated_at.
--   business_recurring_billing.cancelled_at: stamped on the transition
--     into 'cancelled', cleared when a plan leaves that status. Legacy
--     cancelled rows keep NULL and are reported as unknown-date churn.
ALTER TABLE business_appointments
  ADD COLUMN IF NOT EXISTS paid_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS payment_method VARCHAR(20);

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'business_appointments_payment_method_check' AND conrelid = 'business_appointments'::regclass) THEN
    ALTER TABLE business_appointments
      ADD CONSTRAINT business_appointments_payment_method_check
      CHECK (payment_method IS NULL OR payment_method IN ('cash', 'card', 'transfer', 'other', 'stripe', 'credit'));
  END IF;
END $$;

ALTER TABLE business_recurring_billing
  ADD COLUMN IF NOT EXISTS cancelled_at TIMESTAMPTZ;
