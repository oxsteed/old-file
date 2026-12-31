-- In-app callbacks do not require (or retain) a phone number.
ALTER TABLE support_callback_requests ALTER COLUMN phone DROP NOT NULL;
UPDATE support_callback_requests SET phone = NULL WHERE channel = 'in_app';
