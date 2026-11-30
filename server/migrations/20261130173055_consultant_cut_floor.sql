-- G10-8 (D-938, D-963): floor the OxSteed consultant cut at 10%.
--
-- The floor is a platform setting so an admin can adjust it through the
-- existing settings change-request flow (audited there):
--   consultant_oxsteed_cut_floor_bps, basis points, default 1000.
-- A consultant saving a cut below the floor does not change their stored
-- cut; it opens one pending consultant_cut_requests row for an admin to
-- approve or deny. An approved below-floor cut is recorded on the profile
-- as cut_below_floor_approved_bps, and the money path honors the stored
-- cut only when it equals that approved value; every other stored cut
-- pays max(floor, stored). Every cut change is appended to
-- consultant_cut_audit (consultant self-service and admin decisions).

INSERT INTO platform_settings (key, value, value_type, min_numeric_value, max_numeric_value, description, is_public)
VALUES (
  'consultant_oxsteed_cut_floor_bps',
  '1000',
  'number',
  0,
  10000,
  'Minimum OxSteed cut on consultant referrals, in basis points (1000 = 10%). A consultant cut below this floor needs admin approval.',
  false
)
ON CONFLICT (key) DO NOTHING;

ALTER TABLE consultant_contractor_profiles
  ADD COLUMN IF NOT EXISTS cut_below_floor_approved_bps INTEGER
    CHECK (cut_below_floor_approved_bps IS NULL
           OR (cut_below_floor_approved_bps >= 0 AND cut_below_floor_approved_bps <= 10000));

CREATE TABLE IF NOT EXISTS consultant_cut_requests (
  id BIGSERIAL PRIMARY KEY,
  consultant_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  requested_cut_bps INTEGER NOT NULL CHECK (requested_cut_bps >= 0 AND requested_cut_bps <= 10000),
  reason TEXT,
  status VARCHAR(20) NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'denied')),
  decided_by UUID REFERENCES users(id) ON DELETE SET NULL,
  decided_at TIMESTAMPTZ,
  decision_note TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_consultant_cut_requests_consultant
  ON consultant_cut_requests (consultant_id, status, created_at DESC);
-- One pending request per consultant: a new below-floor save refreshes
-- the open request instead of stacking a second one.
CREATE UNIQUE INDEX IF NOT EXISTS idx_consultant_cut_requests_one_pending
  ON consultant_cut_requests (consultant_id) WHERE status = 'pending';

CREATE TABLE IF NOT EXISTS consultant_cut_audit (
  id BIGSERIAL PRIMARY KEY,
  consultant_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  actor_id UUID REFERENCES users(id) ON DELETE SET NULL,
  actor_role VARCHAR(20) NOT NULL CHECK (actor_role IN ('consultant', 'admin', 'system')),
  action VARCHAR(40) NOT NULL CHECK (action IN ('cut_set', 'cut_requested', 'cut_approved', 'cut_denied')),
  previous_bps INTEGER CHECK (previous_bps IS NULL OR (previous_bps >= 0 AND previous_bps <= 10000)),
  new_bps INTEGER CHECK (new_bps IS NULL OR (new_bps >= 0 AND new_bps <= 10000)),
  note TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_consultant_cut_audit_consultant
  ON consultant_cut_audit (consultant_id, created_at DESC);
