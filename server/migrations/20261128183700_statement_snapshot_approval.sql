-- Item 750 (D-808/D-809): approval state on statement_snapshots.
-- A snapshot is money-neutral frozen evidence; approval records that a human
-- reviewed the frozen numbers. Existing rows stay readable as pending;
-- nothing is silently marked approved. Approval never gates issuance,
-- renditions, exports, or verification.
ALTER TABLE statement_snapshots
  ADD COLUMN IF NOT EXISTS approval_status VARCHAR(20) NOT NULL DEFAULT 'pending';
ALTER TABLE statement_snapshots
  ADD COLUMN IF NOT EXISTS decided_by UUID REFERENCES users(id);
ALTER TABLE statement_snapshots
  ADD COLUMN IF NOT EXISTS decided_at TIMESTAMPTZ;
ALTER TABLE statement_snapshots
  ADD COLUMN IF NOT EXISTS decision_reason VARCHAR(2000);
ALTER TABLE statement_snapshots
  DROP CONSTRAINT IF EXISTS statement_snapshots_approval_status_check;
ALTER TABLE statement_snapshots
  ADD CONSTRAINT statement_snapshots_approval_status_check
  CHECK (approval_status IN ('pending', 'approved', 'rejected'));
CREATE INDEX IF NOT EXISTS statement_snapshots_approval_status_idx
  ON statement_snapshots(approval_status, created_at DESC);
