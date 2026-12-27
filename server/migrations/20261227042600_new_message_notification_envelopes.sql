-- Only existing type='new_message' notification display snapshots.
CREATE TABLE IF NOT EXISTS new_message_notification_envelopes (
  notification_id BIGINT PRIMARY KEY REFERENCES notifications(id) ON DELETE CASCADE,
  title_encrypted TEXT NOT NULL,
  body_encrypted TEXT NOT NULL,
  encryption_version SMALLINT NOT NULL CHECK(encryption_version=2),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE OR REPLACE FUNCTION invalidate_new_message_notification_envelope()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  DELETE FROM new_message_notification_envelopes WHERE notification_id=NEW.id;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS invalidate_new_message_notification_on_edit ON notifications;
CREATE TRIGGER invalidate_new_message_notification_on_edit
AFTER UPDATE OF title,body,user_id,type,delivery_key,data ON notifications
FOR EACH ROW EXECUTE FUNCTION invalidate_new_message_notification_envelope();

-- Exact existing subject proof: recipient, or proven primary-message
-- sender where the durable notification key AND both data ids match
-- the actual message. Other source families must not be guessed.
CREATE OR REPLACE FUNCTION redact_new_message_notifications_for_erased_subject()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.pseudonymized_at IS NOT NULL AND NEW.deleted_at IS NOT NULL THEN
    UPDATE notifications n SET title='[erased]',body='[erased]'
      WHERE n.type='new_message' AND (
        n.user_id=NEW.id OR EXISTS (
          SELECT 1 FROM messages m WHERE m.sender_id=NEW.id
            AND m.id=CASE WHEN (n.data->>'messageId') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
              THEN (n.data->>'messageId')::uuid ELSE NULL END
            AND n.delivery_key='message:'||m.id::text||':'||n.user_id::text
            AND n.data->>'messageId'=m.id::text
            AND n.data->>'conversationId'=m.conversation_id::text
        )
      );
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS redact_new_message_notifications_on_user ON users;
CREATE TRIGGER redact_new_message_notifications_on_user
AFTER UPDATE OF pseudonymized_at ON users FOR EACH ROW
EXECUTE FUNCTION redact_new_message_notifications_for_erased_subject();
