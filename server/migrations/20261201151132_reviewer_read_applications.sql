-- Group 17 slice 3 (D-1039..D-1043): Read applications.
--
-- D-1040 (862): supporting files an applicant attaches to an application.
-- Metadata only in the table; bytes live in object storage under the
-- storage key. A reviewer reads metadata and downloads through a signed
-- URL; the storage key is never sent to a client.
-- D-1043 (865): a case may be linked to one duplicate request (same
-- capability and subject on the access half; same user and kind on the
-- provisioning half). The link is a column, not a status change.
CREATE TABLE IF NOT EXISTS access_request_attachments (
  id           BIGSERIAL    PRIMARY KEY,
  request_id   BIGINT       NOT NULL REFERENCES access_requests(id) ON DELETE CASCADE,
  file_name    VARCHAR(255) NOT NULL,
  mime_type    VARCHAR(120) NOT NULL,
  size_bytes   BIGINT       NOT NULL CHECK (size_bytes > 0),
  storage_key  TEXT         NOT NULL,
  uploaded_by  UUID         NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at   TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS access_request_attachments_request_idx
  ON access_request_attachments (request_id, created_at);

ALTER TABLE access_requests
  ADD COLUMN IF NOT EXISTS duplicate_of_id BIGINT REFERENCES access_requests(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS access_requests_duplicate_of_idx
  ON access_requests (duplicate_of_id) WHERE duplicate_of_id IS NOT NULL;

-- A case can never be its own duplicate (guard scoped to this table).
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conrelid = 'access_requests'::regclass
       AND conname = 'access_requests_duplicate_of_not_self'
  ) THEN
    ALTER TABLE access_requests
      ADD CONSTRAINT access_requests_duplicate_of_not_self
      CHECK (duplicate_of_id IS NULL OR duplicate_of_id <> id);
  END IF;
END $$;

ALTER TABLE signup_provisioning_requests
  ADD COLUMN IF NOT EXISTS duplicate_of_id UUID REFERENCES signup_provisioning_requests(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS signup_provisioning_requests_duplicate_of_idx
  ON signup_provisioning_requests (duplicate_of_id) WHERE duplicate_of_id IS NOT NULL;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conrelid = 'signup_provisioning_requests'::regclass
       AND conname = 'signup_provisioning_requests_duplicate_of_not_self'
  ) THEN
    ALTER TABLE signup_provisioning_requests
      ADD CONSTRAINT signup_provisioning_requests_duplicate_of_not_self
      CHECK (duplicate_of_id IS NULL OR duplicate_of_id <> id);
  END IF;
END $$;
