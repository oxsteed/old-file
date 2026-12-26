-- Optional job POST idempotency: immutable actor/request/intent identity,
-- committed with the original job and its published event. Legacy POSTs
-- without a request key still create exactly as before.
CREATE TABLE IF NOT EXISTS job_creation_requests (
  client_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  client_request_id UUID NOT NULL,
  request_hash CHAR(64) NOT NULL CHECK (request_hash ~ '^[a-f0-9]{64}$'),
  job_id UUID REFERENCES jobs(id) ON DELETE SET NULL,
  match_count INTEGER CHECK (match_count >= 0),
  notify_count INTEGER CHECK (notify_count >= 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (client_id, client_request_id)
);
CREATE INDEX IF NOT EXISTS idx_job_creation_requests_job_id
  ON job_creation_requests(job_id) WHERE job_id IS NOT NULL;

-- Identity remains immutable even when the best-effort match counts are
-- subsequently recorded. A hard-deleted job leaves a tombstone (NULL
-- job_id) so retrying its old POST key cannot recreate it.
CREATE OR REPLACE FUNCTION guard_job_creation_request_identity() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.job_id IS NULL OR NOT EXISTS (
      SELECT 1 FROM jobs WHERE id = NEW.job_id AND client_id = NEW.client_id
    ) THEN
      RAISE EXCEPTION 'Job creation result must belong to the requesting client'
        USING ERRCODE = '23514';
    END IF;
  ELSIF (NEW.client_id, NEW.client_request_id, NEW.request_hash, NEW.created_at)
      IS DISTINCT FROM (OLD.client_id, OLD.client_request_id, OLD.request_hash, OLD.created_at)
      OR (NEW.job_id IS DISTINCT FROM OLD.job_id AND NEW.job_id IS NOT NULL) THEN
    RAISE EXCEPTION 'Job creation request identity is immutable'
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS trg_job_creation_request_identity ON job_creation_requests;
CREATE TRIGGER trg_job_creation_request_identity
  BEFORE INSERT OR UPDATE ON job_creation_requests
  FOR EACH ROW EXECUTE FUNCTION guard_job_creation_request_identity();
