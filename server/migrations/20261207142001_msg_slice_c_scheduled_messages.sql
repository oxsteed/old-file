-- Slice C (msg 26): scheduled messages. A row is claimed by the delivery
-- sweep (or the thread-load due-check) once scheduled_for passes; delivery
-- inserts one messages row keyed by client_message_id, so a crash between
-- claim and insert can never double-send.
CREATE TABLE IF NOT EXISTS scheduled_messages (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  conversation_id UUID NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  sender_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  content TEXT NOT NULL,
  attachments JSONB NOT NULL DEFAULT '[]'::jsonb,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  scheduled_for TIMESTAMPTZ NOT NULL,
  status VARCHAR(20) NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'sent', 'cancelled', 'failed')),
  client_message_id UUID NOT NULL DEFAULT gen_random_uuid(),
  sent_message_id UUID REFERENCES messages(id) ON DELETE SET NULL,
  failure_reason TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_sched_msgs_due
  ON scheduled_messages(scheduled_for) WHERE status = 'pending';
CREATE INDEX IF NOT EXISTS idx_sched_msgs_conversation
  ON scheduled_messages(conversation_id, scheduled_for DESC);
CREATE UNIQUE INDEX IF NOT EXISTS idx_sched_msgs_client_id
  ON scheduled_messages(client_message_id);
