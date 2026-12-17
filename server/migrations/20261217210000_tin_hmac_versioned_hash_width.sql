-- Encryption Phase 1: versioned TIN/fingerprint HMAC values
-- (v2.tin-hmac-1.<64 hex>) no longer fit CHAR(64). Widen the two
-- payout-destination hash columns; legacy bare-hex values remain valid
-- and dual-read until the rotation sweeper rehashes them.

ALTER TABLE credit_payout_destinations
  ALTER COLUMN account_fingerprint TYPE VARCHAR(128),
  ALTER COLUMN verification_secret_hash TYPE VARCHAR(128);
