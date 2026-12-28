-- Exact already-redacted transcript snapshots, source OFF; no retention change.
CREATE TABLE IF NOT EXISTS support_transcript_content_envelopes (
  transcript_id UUID PRIMARY KEY REFERENCES msg_support_transcripts(id) ON DELETE CASCADE,
  redacted_text_encrypted TEXT NOT NULL,
  encryption_version SMALLINT NOT NULL CHECK (encryption_version=2),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE OR REPLACE FUNCTION invalidate_support_transcript_content_envelope()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  DELETE FROM support_transcript_content_envelopes WHERE transcript_id=OLD.id;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS invalidate_support_transcript_content_on_update ON msg_support_transcripts;
CREATE TRIGGER invalidate_support_transcript_content_on_update
AFTER UPDATE OF redacted_text,conversation_id,created_by,message_count,expires_at ON msg_support_transcripts
FOR EACH ROW EXECUTE FUNCTION invalidate_support_transcript_content_envelope();
