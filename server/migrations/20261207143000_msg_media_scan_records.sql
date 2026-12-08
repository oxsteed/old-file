-- 20261207143000_msg_media_scan_records.sql
-- Slice D (message-page build, item 40): audit record for attachment
-- malware-scan verdicts on accepted message uploads. The scan itself runs
-- in validateFileUpload via fileScanService; this table only records the
-- verdict so a clean upload can be traced back to its scanner and result.
-- conversation_id is TEXT (not a FK) because both conversation id shapes
-- in the codebase are UUIDs today but the record must never block an
-- upload if a future conversation kind uses another id shape.
CREATE TABLE IF NOT EXISTS msg_media_scan_records (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  conversation_id TEXT NOT NULL,
  filename TEXT NOT NULL,
  mime_type TEXT,
  size_bytes BIGINT,
  provider TEXT NOT NULL,
  clean BOOLEAN NOT NULL,
  signature TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_msg_media_scan_records_conversation
  ON msg_media_scan_records (conversation_id, created_at DESC);
