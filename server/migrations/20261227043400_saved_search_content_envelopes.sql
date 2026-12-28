-- Additive field-bound shadows; legacy exact name uniqueness is unchanged.
CREATE TABLE IF NOT EXISTS saved_search_content_envelopes (
  saved_search_id UUID PRIMARY KEY REFERENCES msg_saved_searches(id) ON DELETE CASCADE,
  name_encrypted TEXT NOT NULL,
  query_encrypted TEXT NOT NULL,
  encryption_version SMALLINT NOT NULL CHECK (encryption_version=2),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE OR REPLACE FUNCTION invalidate_saved_search_content_envelope()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  DELETE FROM saved_search_content_envelopes WHERE saved_search_id=OLD.id;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS invalidate_saved_search_content_on_update ON msg_saved_searches;
CREATE TRIGGER invalidate_saved_search_content_on_update
AFTER UPDATE OF name, query, user_id ON msg_saved_searches FOR EACH ROW
EXECUTE FUNCTION invalidate_saved_search_content_envelope();
