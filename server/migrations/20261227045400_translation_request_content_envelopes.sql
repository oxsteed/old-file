-- Exact request text mirrors, not the shared translation cache.
CREATE TABLE IF NOT EXISTS translation_request_content_envelopes (
  request_id UUID PRIMARY KEY REFERENCES translation_requests(id) ON DELETE CASCADE,
  source_text_encrypted TEXT NOT NULL,
  normalized_source_text_encrypted TEXT NOT NULL,
  encryption_version SMALLINT NOT NULL CHECK (encryption_version=2),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE OR REPLACE FUNCTION invalidate_translation_request_content_envelope()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  DELETE FROM translation_request_content_envelopes WHERE request_id=OLD.id;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS invalidate_translation_request_content_on_update ON translation_requests;
CREATE TRIGGER invalidate_translation_request_content_on_update
AFTER UPDATE OF source_text,normalized_source_text,requester_user_id
ON translation_requests FOR EACH ROW EXECUTE FUNCTION invalidate_translation_request_content_envelope();
