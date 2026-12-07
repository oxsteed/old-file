-- Control-state slice 4 (D-1253..D-1262): feature tiers.
--
-- Two-admin sign-off for EVERY single-feature tier change (graduate /
-- demote), not just licensed opens (D-1254): platform_feature_level_changes
-- gains first/second approver columns so the shared
-- server/services/access/accessDualApproval.js service (slice 3) can run
-- the change through approvalFieldsFor. The proposal itself is the first
-- approval (requested_by = first_approved_by); a distinct second admin
-- approves. Existing rows are backfilled from requested_by / decided_by.
--
-- Legal-clearance hold (D-1232, D-1258/D-1259): platform_features gains a
-- legal_hold marker (boolean + reason). A held feature cannot graduate to
-- a more open tier while the hold is set. Setting the hold is a single
-- admin, fail-closed action; clearing it needs two distinct admins, so
-- pending clears live in platform_feature_legal_hold_clears with the
-- same first/second approver columns and 72-hour expiry as level changes.
--
-- Additive and idempotent: columns are ADD COLUMN IF NOT EXISTS, the new
-- table is CREATE TABLE IF NOT EXISTS, and every pg_constraint guard is
-- scoped to its table via conrelid.

ALTER TABLE IF EXISTS platform_features
  ADD COLUMN IF NOT EXISTS legal_hold BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS legal_hold_reason TEXT;

ALTER TABLE IF EXISTS platform_feature_level_changes
  ADD COLUMN IF NOT EXISTS first_approved_by UUID REFERENCES users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS first_approved_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS second_approved_by UUID REFERENCES users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS second_approved_at TIMESTAMPTZ;

-- Backfill the approval trail from the existing proposer / decider
-- columns so history rows carry the same shape as new ones.
UPDATE platform_feature_level_changes
   SET first_approved_by = COALESCE(first_approved_by, requested_by),
       first_approved_at = COALESCE(first_approved_at, created_at),
       second_approved_by = COALESCE(second_approved_by, decided_by),
       second_approved_at = COALESCE(second_approved_at, decided_at)
 WHERE first_approved_by IS NULL OR second_approved_by IS NULL;

-- Pending legal-hold clears: one row per proposal. Setting a hold applies
-- immediately (single admin, fail closed) and writes no row here; only
-- the two-admin clear goes through this table.
CREATE TABLE IF NOT EXISTS platform_feature_legal_hold_clears (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  feature_key         TEXT NOT NULL REFERENCES platform_features(key) ON DELETE CASCADE,
  reason              TEXT NOT NULL,
  status              TEXT NOT NULL DEFAULT 'pending_second_approval',
  requested_by        UUID REFERENCES users(id) ON DELETE SET NULL,
  first_approved_by   UUID REFERENCES users(id) ON DELETE SET NULL,
  first_approved_at   TIMESTAMPTZ,
  second_approved_by  UUID REFERENCES users(id) ON DELETE SET NULL,
  second_approved_at  TIMESTAMPTZ,
  decided_by          UUID REFERENCES users(id) ON DELETE SET NULL,
  decision_note       TEXT,
  expires_at          TIMESTAMPTZ,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  decided_at          TIMESTAMPTZ,
  CONSTRAINT platform_feature_legal_hold_clears_status_check
    CHECK (status IN ('pending_second_approval', 'applied', 'rejected', 'cancelled', 'expired'))
);
CREATE INDEX IF NOT EXISTS idx_platform_feature_legal_hold_clears_feature
  ON platform_feature_legal_hold_clears (feature_key, created_at DESC);
-- At most one pending clear per feature.
CREATE UNIQUE INDEX IF NOT EXISTS uq_platform_feature_legal_hold_clears_pending
  ON platform_feature_legal_hold_clears (feature_key)
  WHERE status = 'pending_second_approval';
