-- Group 17 slice 2 (D-1034..D-1038): Own cases.
--
-- D-1034 (856): provisioning requests gain an owner, so a reviewer can
-- claim one the way access cases already can (access_requests already
-- carries assigned_reviewer_id). D-1038 (860): both halves record an
-- escalation (when, why, by whom) on the row so the queue can show it;
-- the immutable decision history keeps the access half's record.
ALTER TABLE signup_provisioning_requests
  ADD COLUMN IF NOT EXISTS assigned_reviewer_id UUID REFERENCES users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS assigned_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS escalated_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS escalation_reason VARCHAR(1000),
  ADD COLUMN IF NOT EXISTS escalated_by UUID REFERENCES users(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS signup_provisioning_requests_assigned_idx
  ON signup_provisioning_requests (assigned_reviewer_id) WHERE status = 'pending';

ALTER TABLE access_requests
  ADD COLUMN IF NOT EXISTS escalated_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS escalation_reason VARCHAR(1000),
  ADD COLUMN IF NOT EXISTS escalated_by UUID REFERENCES users(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS access_requests_assigned_idx
  ON access_requests (assigned_reviewer_id)
  WHERE status IN ('submitted', 'in_review', 'needs_information');
