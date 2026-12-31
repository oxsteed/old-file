-- One stable provider idempotency identity per recipient/inquiry digest.
-- Distinct batch states keep an older per-message worker from reclaiming
-- these rows during rollback. Historical pending/sending rows remain readable.
ALTER TABLE guest_inquiry_email_reminders ADD COLUMN IF NOT EXISTS digest_batch_id UUID;
ALTER TABLE guest_inquiry_email_reminders DROP CONSTRAINT IF EXISTS guest_inquiry_email_reminders_status_check;
ALTER TABLE guest_inquiry_email_reminders ADD CONSTRAINT guest_inquiry_email_reminders_status_check
  CHECK (status IN ('pending','sending','batch_pending','batch_sending','sent','queued','suppressed','failed'));
CREATE INDEX IF NOT EXISTS guest_inquiry_reminders_group_active_idx
  ON guest_inquiry_email_reminders(user_id,session_id,digest_batch_id,created_at,id)
  WHERE status IN ('pending','sending','batch_pending','batch_sending');
