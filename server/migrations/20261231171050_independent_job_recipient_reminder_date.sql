-- Track tomorrow-visit delivery independently for each registered email.
ALTER TABLE booking_link_update_emails ADD COLUMN IF NOT EXISTS reminder_date DATE;
-- A legacy reminder cannot reliably identify the address that received it.
-- Preserve uncertainty: don't fabricate per-address acknowledgments.
