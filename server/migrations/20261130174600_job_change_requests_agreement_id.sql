-- Approved-decisions batch, CP12 (G4-22, D-965): an accepted scope change
-- on a job with no open work agreement generates the agreement for
-- signature. The generated agreement id is recorded on the change
-- request so the client can link the accepted row to /agreements/:id.
-- Additive and idempotent.
ALTER TABLE job_change_requests
  ADD COLUMN IF NOT EXISTS agreement_id UUID REFERENCES work_agreements(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS idx_job_change_requests_agreement
  ON job_change_requests (agreement_id) WHERE agreement_id IS NOT NULL;
