-- Standalone email digest snapshots only; linked notification content is
-- a separate family. No automatic backfill or cutover.
CREATE TABLE IF NOT EXISTS email_digest_snapshot_envelopes (
  queue_id BIGINT PRIMARY KEY REFERENCES email_digest_queue(id) ON DELETE CASCADE,
  title_encrypted TEXT NOT NULL,
  body_encrypted TEXT NOT NULL,
  encryption_version SMALLINT NOT NULL CHECK(encryption_version=2),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE OR REPLACE FUNCTION invalidate_email_digest_snapshot_envelope()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  DELETE FROM email_digest_snapshot_envelopes WHERE queue_id=NEW.id;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS invalidate_email_digest_snapshot_on_edit ON email_digest_queue;
CREATE TRIGGER invalidate_email_digest_snapshot_on_edit
AFTER UPDATE OF title,body,user_id,notification_id,notification_type,delivery_key ON email_digest_queue
FOR EACH ROW EXECUTE FUNCTION invalidate_email_digest_snapshot_envelope();

-- Existing canonical approved subject erasure; retain queue state,
-- delivery/attempt metadata and existing purge policy. The standalone
-- title must remain nonnull under the original check constraint.
CREATE OR REPLACE FUNCTION redact_email_digest_snapshots_for_erased_recipient()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.pseudonymized_at IS NOT NULL AND NEW.deleted_at IS NOT NULL THEN
    UPDATE email_digest_queue SET title='[erased]',body=NULL
      WHERE user_id=NEW.id AND notification_id IS NULL;
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS redact_email_digest_snapshots_on_user ON users;
CREATE TRIGGER redact_email_digest_snapshots_on_user
AFTER UPDATE OF pseudonymized_at ON users FOR EACH ROW
EXECUTE FUNCTION redact_email_digest_snapshots_for_erased_recipient();
