ALTER TABLE tool_rental_escalation_messages ADD COLUMN IF NOT EXISTS client_message_id UUID;
CREATE UNIQUE INDEX IF NOT EXISTS rental_escalation_reply_request_idx ON tool_rental_escalation_messages(escalation_id,author_id,client_message_id) WHERE client_message_id IS NOT NULL;
ALTER TABLE scheduled_messages ADD COLUMN IF NOT EXISTS client_request_id UUID;
CREATE UNIQUE INDEX IF NOT EXISTS scheduled_message_request_idx ON scheduled_messages(conversation_id,sender_id,client_request_id) WHERE client_request_id IS NOT NULL;

-- Direct helper assignment need not invent an AI summary. Takeover requests still require one.
ALTER TABLE guest_profile_chat_inbound DROP CONSTRAINT IF EXISTS check_ai_summary_only_on_takeover;
ALTER TABLE guest_profile_chat_inbound ADD CONSTRAINT check_ai_summary_only_on_takeover CHECK (
  session_status='helper_assigned' OR
  (session_status='helper_takeover_requested' AND ai_summary IS NOT NULL) OR
  (session_status NOT IN ('helper_takeover_requested','helper_assigned') AND ai_summary IS NULL)
) NOT VALID;
