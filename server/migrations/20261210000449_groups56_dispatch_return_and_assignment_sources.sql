-- Groups 5+6 (coordinator integration fixes, D-1879/D-1880).
--
-- 1. G5-R3 dispatch-return parks a pending business booking with no
--    provider: booking_requests.helper_id must be nullable. It has been
--    NOT NULL since migration 176, but the return-to-queue path
--    (returnDispatchToQueue) and the manager returnDispatch endpoint both
--    SET helper_id = NULL, so every return failed on the constraint and
--    the decline surfaced a bare 400. The foreign key stays; only pending
--    business bookings in the queue ever carry NULL, and the
--    dispatch/accept/decline paths already treat a NULL helper as
--    "in queue".
-- 2. G5-R10/R21 move-the-work paths write assignment events with sources
--    the CHECK never allowed ('coverage', 'shift_swap', 'delegation',
--    'exception_reassign'), so coverage approval, swap approval, absence
--    delegation, and exception reassignment all failed on the constraint.
--    Extend the list; the existing nine values stay.

ALTER TABLE booking_requests ALTER COLUMN helper_id DROP NOT NULL;

ALTER TABLE business_appointment_assignment_events
  DROP CONSTRAINT IF EXISTS business_appointment_assignment_events_source_check;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'business_appointment_assignment_events_source_check'
      AND conrelid = 'business_appointment_assignment_events'::regclass
  ) THEN
    ALTER TABLE business_appointment_assignment_events
      ADD CONSTRAINT business_appointment_assignment_events_source_check
      CHECK (source = ANY (ARRAY['reassign'::text, 'claim'::text, 'release'::text, 'transfer'::text, 'handover'::text, 'absence'::text, 'offboarding'::text, 'confirm'::text, 'decline'::text, 'coverage'::text, 'shift_swap'::text, 'delegation'::text, 'exception_reassign'::text]));
  END IF;
END $$;
