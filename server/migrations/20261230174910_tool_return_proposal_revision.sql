-- Decisions bind to the exact return proposal displayed to the owner.
ALTER TABLE tool_rentals_bookings ADD COLUMN IF NOT EXISTS return_reschedule_proposal_id UUID;
UPDATE tool_rentals_bookings
SET return_reschedule_proposal_id = gen_random_uuid()
WHERE return_reschedule_status = 'proposed' AND return_reschedule_proposal_id IS NULL;
