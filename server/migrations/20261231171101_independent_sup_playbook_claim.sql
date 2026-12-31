-- Durable automatic step claims make retry/recovery and cancellation explicit.
ALTER TABLE customer_playbook_run_steps ADD COLUMN IF NOT EXISTS started_at TIMESTAMPTZ;
ALTER TABLE customer_playbook_run_steps DROP CONSTRAINT IF EXISTS customer_playbook_run_steps_status_check;
ALTER TABLE customer_playbook_run_steps ADD CONSTRAINT customer_playbook_run_steps_status_check
  CHECK (status IN ('pending','running','done','failed','skipped','handed_off'));
