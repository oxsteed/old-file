-- Slice E (message page, items 45/47/50): shared job checklist + tip
-- payment-request type.
--
-- job_checklist_items is the shared per-conversation checklist behind the
-- in-thread job checklist card (parts ordered, arrival time, completion
-- photos, notes). Both conversation participants can add and toggle items.
-- chat_payment_requests.request_type marks a customer-created tip request;
-- a tip is paid through the existing payWithOxsteedCredit path, so no money
-- moves at creation time.
CREATE TABLE IF NOT EXISTS job_checklist_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  conversation_id UUID NOT NULL,
  job_id UUID,
  kind TEXT NOT NULL CHECK (kind IN ('parts_ordered', 'arrival_time', 'completion_photo', 'note')),
  label TEXT NOT NULL CHECK (char_length(label) BETWEEN 1 AND 300),
  detail TEXT CHECK (detail IS NULL OR char_length(detail) <= 1000),
  done BOOLEAN NOT NULL DEFAULT FALSE,
  created_by UUID NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  completed_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS job_checklist_items_conversation_idx
  ON job_checklist_items (conversation_id, created_at ASC);
CREATE INDEX IF NOT EXISTS job_checklist_items_job_idx
  ON job_checklist_items (job_id, created_at ASC)
  WHERE job_id IS NOT NULL;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'job_checklist_items_conversation_fk'
      AND conrelid = 'job_checklist_items'::regclass
  ) THEN
    ALTER TABLE job_checklist_items ADD CONSTRAINT job_checklist_items_conversation_fk
      FOREIGN KEY (conversation_id) REFERENCES conversations(id) ON DELETE CASCADE;
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'job_checklist_items_job_fk'
      AND conrelid = 'job_checklist_items'::regclass
  ) THEN
    ALTER TABLE job_checklist_items ADD CONSTRAINT job_checklist_items_job_fk
      FOREIGN KEY (job_id) REFERENCES jobs(id) ON DELETE CASCADE;
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'job_checklist_items_created_by_fk'
      AND conrelid = 'job_checklist_items'::regclass
  ) THEN
    ALTER TABLE job_checklist_items ADD CONSTRAINT job_checklist_items_created_by_fk
      FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE RESTRICT;
  END IF;
END $$;

ALTER TABLE chat_payment_requests
  ADD COLUMN IF NOT EXISTS request_type TEXT NOT NULL DEFAULT 'payment'
    CHECK (request_type IN ('payment', 'tip'));

CREATE INDEX IF NOT EXISTS chat_payment_requests_tip_idx
  ON chat_payment_requests (conversation_id, request_type, status)
  WHERE request_type = 'tip';
