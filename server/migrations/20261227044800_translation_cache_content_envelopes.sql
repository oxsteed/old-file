-- Shared SQL cache only. Existing cache key and scope/retention unchanged.
CREATE TABLE IF NOT EXISTS translation_cache_content_envelopes (
  translation_id UUID PRIMARY KEY REFERENCES translations(id) ON DELETE CASCADE,
  normalized_source_text_encrypted TEXT NOT NULL,
  translated_text_encrypted TEXT NOT NULL,
  encryption_version SMALLINT NOT NULL CHECK (encryption_version=2),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE OR REPLACE FUNCTION invalidate_translation_cache_content_envelope()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  DELETE FROM translation_cache_content_envelopes WHERE translation_id=OLD.id;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS invalidate_translation_cache_content_on_update ON translations;
CREATE TRIGGER invalidate_translation_cache_content_on_update
AFTER UPDATE OF normalized_source_text,translated_text,cache_key,source_language_code,target_language_code
ON translations FOR EACH ROW EXECUTE FUNCTION invalidate_translation_cache_content_envelope();
