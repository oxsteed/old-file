-- 20261207150000_msg_search_tsvector_saved_searches.sql
-- Slice G (message-page build, items 61-70): full-text search over message
-- content plus server-side saved searches.
--
-- D-1514: messages had no full-text support (pg_trgm is enabled since
-- migration 001 but unused on messages). A tsvector column with a GIN index
-- and a sync trigger is added; the backfill below is idempotent (it only
-- touches rows whose tsvector is NULL) and safe to re-run.
-- D-1517: saved searches live server-side in msg_saved_searches so they
-- follow the provider across devices.

CREATE EXTENSION IF NOT EXISTS pg_trgm;

-- ── Full-text vector on messages.content ──────────────────────────────────
ALTER TABLE messages
  ADD COLUMN IF NOT EXISTS content_tsv tsvector;

CREATE OR REPLACE FUNCTION msg_search_tsvector_update()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.content_tsv := to_tsvector('english', COALESCE(NEW.content, ''));
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS msg_search_tsvector_trigger ON messages;
CREATE TRIGGER msg_search_tsvector_trigger
  BEFORE INSERT OR UPDATE OF content ON messages
  FOR EACH ROW EXECUTE FUNCTION msg_search_tsvector_update();

-- Backfill rows written before the trigger existed. New rows are covered by
-- the trigger, so re-running this only ever touches NULL rows.
UPDATE messages
  SET content_tsv = to_tsvector('english', COALESCE(content, ''))
  WHERE content_tsv IS NULL;

CREATE INDEX IF NOT EXISTS idx_messages_content_tsv
  ON messages USING GIN (content_tsv);

-- ── Saved searches (one row per user per name) ─────────────────────────────
CREATE TABLE IF NOT EXISTS msg_saved_searches (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name VARCHAR(120) NOT NULL,
  query TEXT NOT NULL DEFAULT '',
  filters JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT msg_saved_searches_user_name_uq UNIQUE (user_id, name)
);

CREATE INDEX IF NOT EXISTS idx_msg_saved_searches_user
  ON msg_saved_searches (user_id, created_at DESC);
