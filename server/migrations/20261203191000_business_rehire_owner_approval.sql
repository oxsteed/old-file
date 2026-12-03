-- Slice B item 11 (BT-10): a rehire invite for a person the BUSINESS
-- OWNER removed needs the owner's approval before the person can accept
-- it, so a manager cannot undo the owner's removal. The flag is set on
-- the pending rehire invite only; ordinary invites are unaffected
-- (default FALSE). Approval is recorded by timestamp, never by deleting
-- the requirement.
ALTER TABLE business_members
  ADD COLUMN IF NOT EXISTS rehire_owner_approval_required BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE business_members
  ADD COLUMN IF NOT EXISTS rehire_owner_approved_at TIMESTAMPTZ;
