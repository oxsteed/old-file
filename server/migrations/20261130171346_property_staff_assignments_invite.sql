-- 306 + 309 (D-931/D-932): property invites. An assignment can be
-- invited (pending) instead of only active/ended, and carries the
-- invite email so it activates when the invitee accepts the
-- business-member invite. The contact check widens to the invite
-- email: an invited row needs a user, a contact name, or an email.
ALTER TABLE property_staff_assignments
  ADD COLUMN IF NOT EXISTS invite_email VARCHAR(255);

ALTER TABLE property_staff_assignments DROP CONSTRAINT IF EXISTS property_staff_assignments_status_check;
ALTER TABLE property_staff_assignments ADD CONSTRAINT property_staff_assignments_status_check
  CHECK (status IN ('active', 'ended', 'invited'));

ALTER TABLE property_staff_assignments DROP CONSTRAINT IF EXISTS property_staff_assignments_check;
ALTER TABLE property_staff_assignments ADD CONSTRAINT property_staff_assignments_check
  CHECK (user_id IS NOT NULL OR contact_name IS NOT NULL OR invite_email IS NOT NULL);

CREATE INDEX IF NOT EXISTS idx_property_assign_invite_email
  ON property_staff_assignments (business_id, invite_email) WHERE status = 'invited';
