-- G4R2-B6 / G4-4 (D-2139, D-2141): additive only.
-- Who no-showed is distinct from who reported it; a self-report is a
-- pending report the other party confirms before it can close the job.
ALTER TABLE jobs
  ADD COLUMN IF NOT EXISTS no_show_subject_id UUID REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE appointments
  ADD COLUMN IF NOT EXISTS no_show_subject_id UUID REFERENCES users(id) ON DELETE SET NULL;

CREATE TABLE IF NOT EXISTS job_no_show_reports (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  job_id UUID NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
  reporter_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  subject_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  reason TEXT,
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'confirmed', 'rejected', 'superseded')),
  decided_by UUID REFERENCES users(id) ON DELETE SET NULL,
  decided_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_job_no_show_reports_job_status
  ON job_no_show_reports (job_id, status);

-- G4-4: businesses had per-service concurrent capacity (max_capacity)
-- but no daily limit setting at all. NULL = no daily limit (prior
-- behavior); when set, booking-request acceptance fails closed at it.
ALTER TABLE business_booking_rules
  ADD COLUMN IF NOT EXISTS daily_booking_limit INTEGER
    CHECK (daily_booking_limit IS NULL OR daily_booking_limit BETWEEN 1 AND 1000);
