CREATE TABLE IF NOT EXISTS delivery_claim_expiry_notices (
  id BIGSERIAL PRIMARY KEY,
  delivery_job_id BIGINT NOT NULL REFERENCES delivery_jobs(id) ON DELETE CASCADE,
  recipient_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  reference TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  sent_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS delivery_claim_expiry_notices_pending_idx ON delivery_claim_expiry_notices(id) WHERE sent_at IS NULL;
