-- Slice B item 13 (BO-17): record who accepted/declined a public business
-- quote and what they consented to. The responder types their name on the
-- public page; the IP is stored only as a SHA-256 hash (the raw IP goes to
-- the business audit log, which already stores one); terms_hash is the
-- SHA-256 of the standard_terms text shown at response time, so the
-- consent can be matched to the exact terms later.
ALTER TABLE business_quotes
  ADD COLUMN IF NOT EXISTS response_by_name TEXT;
ALTER TABLE business_quotes
  ADD COLUMN IF NOT EXISTS responded_at TIMESTAMPTZ;
ALTER TABLE business_quotes
  ADD COLUMN IF NOT EXISTS response_ip_hash TEXT;
ALTER TABLE business_quotes
  ADD COLUMN IF NOT EXISTS terms_hash TEXT;
