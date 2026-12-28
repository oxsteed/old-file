-- Additive per-key snapshots; never rewrite historic plaintext automatically.
CREATE TABLE IF NOT EXISTS message_notification_outbox_envelopes (
  outbox_id BIGINT PRIMARY KEY REFERENCES message_notification_outbox(id) ON DELETE CASCADE,
  payload_encrypted JSONB NOT NULL,
  encryption_version SMALLINT NOT NULL CHECK(encryption_version=2),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Keep rollback binaries safe: a legacy mutation of the original payload
-- invalidates all derived key envelopes in the same transaction.
CREATE OR REPLACE FUNCTION invalidate_message_notification_outbox_envelope()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  DELETE FROM message_notification_outbox_envelopes WHERE outbox_id=NEW.id;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS invalidate_message_notification_outbox_envelope_on_payload ON message_notification_outbox;
CREATE TRIGGER invalidate_message_notification_outbox_envelope_on_payload
AFTER UPDATE OF payload ON message_notification_outbox FOR EACH ROW
EXECUTE FUNCTION invalidate_message_notification_outbox_envelope();

-- Exact existing approved subject proof. Remove only sensitive queued
-- snapshots for the proven sender or recipient, suppress pending/live
-- leases using the existing sent/suppression convention. Keep terminal
-- metadata and status; revoked leases cannot complete.
CREATE OR REPLACE FUNCTION erase_message_notification_outbox_for_subject()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.pseudonymized_at IS NOT NULL AND NEW.deleted_at IS NOT NULL THEN
    UPDATE message_notification_outbox o
      SET payload=o.payload-'body'-'senderName',
          status=CASE WHEN o.status IN ('pending','sending') THEN 'sent' ELSE o.status END,
          sent_at=CASE WHEN o.status IN ('pending','sending') THEN COALESCE(o.sent_at,NOW()) ELSE o.sent_at END,
          locked_at=CASE WHEN o.status IN ('pending','sending') THEN NULL ELSE o.locked_at END,
          lease_token=CASE WHEN o.status IN ('pending','sending') THEN NULL ELSE o.lease_token END,
          updated_at=NOW()
      WHERE o.recipient_id=NEW.id OR EXISTS (
        SELECT 1 FROM messages m WHERE m.id=o.message_id AND m.conversation_id=o.conversation_id AND m.sender_id=NEW.id
      );
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS erase_message_notification_outbox_for_subject_on_user ON users;
CREATE TRIGGER erase_message_notification_outbox_for_subject_on_user
AFTER UPDATE OF pseudonymized_at ON users FOR EACH ROW
EXECUTE FUNCTION erase_message_notification_outbox_for_subject();
