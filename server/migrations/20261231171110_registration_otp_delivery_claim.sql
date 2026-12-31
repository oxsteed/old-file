ALTER TABLE pending_registrations ADD COLUMN IF NOT EXISTS otp_delivery_claim TEXT;
ALTER TABLE pending_registrations ADD COLUMN IF NOT EXISTS otp_delivery_claimed_at TIMESTAMPTZ;
