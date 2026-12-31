-- Preserve the original subject used with the provider idempotency key.
-- Legacy attempts with no recorded subject cannot safely replay an ambiguous
-- email acknowledgement because the exact provider request is unknown.
ALTER TABLE support_channel_deliveries ADD COLUMN IF NOT EXISTS outbound_subject_ciphertext TEXT CHECK (outbound_subject_ciphertext IS NULL OR outbound_subject_ciphertext LIKE 'v2.%');
