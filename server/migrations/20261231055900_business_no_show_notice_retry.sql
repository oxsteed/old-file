BEGIN;
ALTER TABLE business_appointments ADD COLUMN IF NOT EXISTS no_show_notice_pending BOOLEAN NOT NULL DEFAULT FALSE;
CREATE INDEX IF NOT EXISTS idx_business_no_show_notice_pending ON business_appointments(no_show_marked_at,id) WHERE no_show_notice_pending;
COMMIT;
