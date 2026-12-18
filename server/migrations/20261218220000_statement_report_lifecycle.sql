-- BOOK17-A2: statement_reports lifecycle (resolution note + decider).
ALTER TABLE statement_reports
  ADD COLUMN IF NOT EXISTS resolution_note TEXT CHECK (resolution_note IS NULL OR char_length(resolution_note) BETWEEN 1 AND 2000),
  ADD COLUMN IF NOT EXISTS decided_by UUID REFERENCES users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS decided_at TIMESTAMPTZ;
