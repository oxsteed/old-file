-- Control-state slice 3 (D-1243/D-1244/D-1248): two-admin sign-off for
-- access-grant requests (platform_feature_invite_requests).
--
-- Before this slice a single admin approving a request minted the grant
-- immediately. Now a request needs a FIRST approval by one admin and a
-- SECOND approval by a DIFFERENT admin before the grant activates, on
-- the same maker-checker pattern as the lender dualApproval service and
-- the licensed-feature level changes. Self-approval is forbidden: the
-- admin whose access is requested can never count as either stage.
--
-- New states:
--   'pending_second_approval' — first approval recorded, waiting for a
--     second, distinct admin.
--   'awaiting_identity' — both approvals recorded, but the slice-2 Didit
--     identity gate failed at activation time. The approvals stand; the
--     grant stays unminted until identity passes and any admin (other
--     than the requester) retries activation.
--
-- Additive and idempotent: columns are ADD COLUMN IF NOT EXISTS, the
-- status CHECK is replaced only if the old one is present (guard scoped
-- to this table via conrelid), and the pending unique index is widened
-- to the same three pending-ish states so a user cannot file a duplicate
-- request while one awaits a second approval or identity.

ALTER TABLE IF EXISTS platform_feature_invite_requests
  ADD COLUMN IF NOT EXISTS first_approved_by UUID REFERENCES users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS first_approved_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS second_approved_by UUID REFERENCES users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS second_approved_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS identity_block_reason TEXT;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conname = 'platform_feature_invite_requests_status_check'
       AND conrelid = 'platform_feature_invite_requests'::regclass
  ) THEN
    ALTER TABLE platform_feature_invite_requests
      DROP CONSTRAINT platform_feature_invite_requests_status_check;
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conname = 'platform_feature_invite_requests_status_check'
       AND conrelid = 'platform_feature_invite_requests'::regclass
  ) THEN
    ALTER TABLE platform_feature_invite_requests
      ADD CONSTRAINT platform_feature_invite_requests_status_check
      CHECK (status IN ('pending', 'pending_second_approval', 'awaiting_identity', 'approved', 'denied'));
  END IF;
END $$;

-- Widen the one-live-request guarantee from 'pending' only to every
-- state in which a request is still undecided or unactivated.
DROP INDEX IF EXISTS uq_platform_feature_invite_requests_pending;
CREATE UNIQUE INDEX IF NOT EXISTS uq_platform_feature_invite_requests_pending
  ON platform_feature_invite_requests (feature_key, user_id)
  WHERE status IN ('pending', 'pending_second_approval', 'awaiting_identity');

CREATE INDEX IF NOT EXISTS idx_platform_feature_invite_requests_first_approver
  ON platform_feature_invite_requests (first_approved_by)
  WHERE first_approved_by IS NOT NULL;
