-- Preserve the reviewed creation intent across retries and later lifecycle changes.
ALTER TABLE booking_requests ADD COLUMN IF NOT EXISTS client_request_fingerprint TEXT;
