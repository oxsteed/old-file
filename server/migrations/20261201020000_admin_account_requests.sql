-- Email-audit batch A2 (D-1001): two-person approval queue for creating,
-- enabling, restoring, or promoting an admin or super-admin account.
--
-- A request is filed by the maker (with fresh step-up) and executed only
-- when a second, distinct super-admin approves it (also with fresh
-- step-up). While only one active super-admin exists, the lone super-admin
-- may approve their own request; the approval is audit-marked self-approved
-- and the two-person rule snaps back automatically when a second
-- super-admin joins. Pending requests expire after 7 days (G-6/G-7 rule).
--
-- The temporary password for a create request is stored as a bcrypt hash,
-- never plaintext: the maker hashes it at request time and communicates the
-- plaintext to the new admin out of band.

CREATE TABLE IF NOT EXISTS admin_account_requests (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  action_type TEXT NOT NULL CHECK (action_type IN (
    'create_admin_account',
    'enable_admin_account',
    'restore_admin_account',
    'promote_to_admin'
  )),
  payload JSONB NOT NULL,
  requested_by UUID NOT NULL REFERENCES users(id),
  requested_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN (
    'pending', 'approved', 'rejected', 'expired', 'cancelled'
  )),
  decided_by UUID REFERENCES users(id),
  decided_at TIMESTAMPTZ,
  self_approved BOOLEAN NOT NULL DEFAULT FALSE,
  reject_reason TEXT,
  expires_at TIMESTAMPTZ NOT NULL DEFAULT (NOW() + INTERVAL '7 days'),
  executed_at TIMESTAMPTZ,
  result_user_id UUID REFERENCES users(id)
);

CREATE INDEX IF NOT EXISTS admin_account_requests_pending_idx
  ON admin_account_requests (status, requested_at DESC)
  WHERE status = 'pending';

-- One pending request per target: the email for a create, the user id for
-- enable / restore / promote. A second request for the same target 409s
-- until the first is decided or expires.
CREATE UNIQUE INDEX IF NOT EXISTS admin_account_requests_one_pending_idx
  ON admin_account_requests (action_type, COALESCE(payload->>'email', payload->>'user_id'))
  WHERE status = 'pending';
