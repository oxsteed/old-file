-- Exact original inbound message snapshot (including NULL and empty).
CREATE TABLE IF NOT EXISTS guest_inbound_body_envelopes (
  session_id UUID PRIMARY KEY REFERENCES guest_profile_chat_inbound(id) ON DELETE CASCADE,
  message_encrypted TEXT NOT NULL,
  message_present BOOLEAN NOT NULL,
  encryption_version SMALLINT NOT NULL CHECK (encryption_version=2),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE OR REPLACE FUNCTION invalidate_guest_inbound_body_envelope()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  DELETE FROM guest_inbound_body_envelopes WHERE session_id=OLD.id;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS invalidate_guest_inbound_body_on_update ON guest_profile_chat_inbound;
CREATE TRIGGER invalidate_guest_inbound_body_on_update
AFTER UPDATE OF message,client_request_id ON guest_profile_chat_inbound
FOR EACH ROW EXECUTE FUNCTION invalidate_guest_inbound_body_envelope();
