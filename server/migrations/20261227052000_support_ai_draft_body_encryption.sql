-- Additive support AI draft-body staging. No automatic backfill, key access,
-- strict reads, provider changes or removal of the existing plaintext cache.
ALTER TABLE support_ai_reply_drafts
  ADD COLUMN IF NOT EXISTS source_content_encrypted TEXT,
  ADD COLUMN IF NOT EXISTS draft_content_encrypted TEXT,
  ADD COLUMN IF NOT EXISTS source_content_blind_index CHAR(64),
  ADD COLUMN IF NOT EXISTS source_content_index_generation VARCHAR(64),
  ADD COLUMN IF NOT EXISTS source_content_index_probe CHAR(64),
  ADD COLUMN IF NOT EXISTS content_encryption_version SMALLINT;
DO $$ BEGIN
  IF NOT EXISTS(SELECT 1 FROM pg_constraint WHERE conname='support_ai_draft_body_envelope_consistent'
    AND conrelid='support_ai_reply_drafts'::regclass) THEN
    ALTER TABLE support_ai_reply_drafts ADD CONSTRAINT support_ai_draft_body_envelope_consistent CHECK (
      (source_content_encrypted IS NULL AND draft_content_encrypted IS NULL
       AND source_content_blind_index IS NULL AND source_content_index_generation IS NULL
       AND source_content_index_probe IS NULL AND content_encryption_version IS NULL)
      OR (source_content_encrypted IS NOT NULL AND draft_content_encrypted IS NOT NULL
       AND source_content_blind_index IS NOT NULL AND source_content_blind_index ~ '^[0-9a-f]{64}$'
       AND source_content_index_generation IS NOT NULL
       AND source_content_index_generation ~ '^bi-[a-z0-9]([a-z0-9-]{0,59}[a-z0-9])?$'
       AND source_content_index_probe IS NOT NULL AND source_content_index_probe ~ '^[0-9a-f]{64}$'
       AND content_encryption_version IS NOT DISTINCT FROM 2)
    );
  END IF;
END $$;
CREATE INDEX IF NOT EXISTS idx_support_ai_draft_scoped_body_cache
  ON support_ai_reply_drafts(business_id,conversation_id,language,source_content_index_generation,
    source_content_blind_index,created_at DESC) WHERE status='pending';
-- A legacy body/identity change or requester erasure reassignment destroys
-- the shadow rather than silently retaining an authenticated obsolete copy.
-- Existing apply/discard transitions and applied_by nullification keep
-- their contractual audit metadata and do not invalidate the bodies.
CREATE OR REPLACE FUNCTION invalidate_support_ai_draft_body_envelope()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  NEW.source_content_encrypted := NULL;
  NEW.draft_content_encrypted := NULL;
  NEW.source_content_blind_index := NULL;
  NEW.source_content_index_generation := NULL;
  NEW.source_content_index_probe := NULL;
  NEW.content_encryption_version := NULL;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS invalidate_support_ai_draft_body_on_update ON support_ai_reply_drafts;
CREATE TRIGGER invalidate_support_ai_draft_body_on_update
BEFORE UPDATE OF id,business_id,conversation_id,requested_by,language,source_content,draft_content
ON support_ai_reply_drafts FOR EACH ROW WHEN (
  OLD.id IS DISTINCT FROM NEW.id OR OLD.business_id IS DISTINCT FROM NEW.business_id
  OR OLD.conversation_id IS DISTINCT FROM NEW.conversation_id OR OLD.requested_by IS DISTINCT FROM NEW.requested_by
  OR OLD.language IS DISTINCT FROM NEW.language OR OLD.source_content IS DISTINCT FROM NEW.source_content
  OR OLD.draft_content IS DISTINCT FROM NEW.draft_content
)
EXECUTE FUNCTION invalidate_support_ai_draft_body_envelope();
