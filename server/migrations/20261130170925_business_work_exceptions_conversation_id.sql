-- 290 (D-930): conversation-linked reassignment requests. A work
-- exception can now point at a support conversation, so the assigned
-- agent can ask for it to be reassigned like a task or appointment.
ALTER TABLE business_work_exceptions
  ADD COLUMN IF NOT EXISTS conversation_id UUID REFERENCES support_conversations(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS business_work_exceptions_conversation_idx
  ON business_work_exceptions (conversation_id);
