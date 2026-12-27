-- One sidecar per immutable private random source locator, not per snapshot.
-- No raw source key or filename duplicate; retained applications may have
-- lost their account link, so the stable owner UUID is not a cascading FK.
CREATE TABLE IF NOT EXISTS public.career_resume_objects (
  source_fingerprint TEXT PRIMARY KEY CHECK (source_fingerprint ~ '^[a-f0-9]{64}$'),
  source_owner_id UUID NOT NULL,
  encrypted_storage_key TEXT NOT NULL UNIQUE
    CHECK (encrypted_storage_key ~ '^private/encrypted-career-resumes/[a-f0-9]{64}\.enc$'),
  content_type TEXT NOT NULL CHECK (content_type IN ('application/pdf','application/vnd.openxmlformats-officedocument.wordprocessingml.document')),
  size_bytes INTEGER NOT NULL CHECK (size_bytes BETWEEN 1 AND 5242880),
  encrypted_payload_format TEXT NOT NULL CHECK (encrypted_payload_format='career-resume-v2'),
  encrypted_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
