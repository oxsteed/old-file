-- Allow helper replies in guest profile chats to carry the same private
-- image and voice-note attachment metadata as regular messages.
BEGIN;

ALTER TABLE guest_profile_chat_messages
  ADD COLUMN IF NOT EXISTS attachments JSONB NOT NULL DEFAULT '[]'::jsonb;

COMMIT;
