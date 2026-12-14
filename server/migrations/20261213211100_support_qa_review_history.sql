-- G18R2-B2 (2026-12-13 fix loop): QA re-review history. The current
-- verdict stays in support_conversation_qa_reviews (one row per
-- conversation, upserted); every save also appends here so a second
-- reviewer never silently erases the first verdict. Additive and
-- idempotent.

CREATE TABLE IF NOT EXISTS support_conversation_qa_review_history (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  conversation_id UUID NOT NULL REFERENCES support_conversations(id) ON DELETE CASCADE,
  reviewer_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  score SMALLINT NOT NULL CHECK (score BETWEEN 0 AND 100),
  notes VARCHAR(2000),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_support_qa_review_history_conversation
  ON support_conversation_qa_review_history (conversation_id, created_at DESC);
