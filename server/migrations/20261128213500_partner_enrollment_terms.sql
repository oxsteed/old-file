-- Group 15 Slice 6a (D-812..D-816): partner enrollment terms receipt.
-- affiliate_programs gains the program-terms acceptance record for the
-- program terms receipt (item 754). Existing rows keep NULL (no receipt)
-- until the owner accepts via POST /affiliate/:programId/terms; the
-- receipt is stamped by the enrollment endpoint in the same insert.
-- No constraints: acceptance is enforced in the service layer.
ALTER TABLE affiliate_programs ADD COLUMN IF NOT EXISTS terms_accepted_at TIMESTAMPTZ;
ALTER TABLE affiliate_programs ADD COLUMN IF NOT EXISTS terms_version VARCHAR(20);
