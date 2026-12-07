-- Group 10 Slice E (G10-30 residual, D-1427): the 'engagement_deadline'
-- change-request type was added to the code's REQUEST_TYPES set but the
-- consulting_change_requests CHECK still listed only the three original
-- types, so filing a valid engagement-deadline request 500'd on the
-- constraint. Widen the CHECK to the four types the code accepts.
-- Idempotent: DROP IF EXISTS + ADD re-applies cleanly.
ALTER TABLE consulting_change_requests
  DROP CONSTRAINT IF EXISTS consulting_change_requests_request_type_check;
ALTER TABLE consulting_change_requests
  ADD CONSTRAINT consulting_change_requests_request_type_check
  CHECK (request_type IN ('scope_revision', 'deadline_adjustment', 'additional_fee', 'engagement_deadline'));
