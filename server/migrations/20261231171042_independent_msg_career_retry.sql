ALTER TABLE career_messages ADD COLUMN IF NOT EXISTS client_request_id uuid;
CREATE UNIQUE INDEX IF NOT EXISTS career_messages_request_id_unique ON career_messages(thread_id,sender_user_id,client_request_id) WHERE client_request_id IS NOT NULL;
