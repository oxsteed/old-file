-- Migration 20261207214000: store the Stripe redirect return URL on
-- credit top-up rows (global capabilities batch, slice B, D-1585).
--
-- iDEAL and Bancontact are single-use bank redirects: Stripe needs a
-- return_url when the customer confirms, and 3-D Secure redirects need
-- one too. The server computes the return URL from its own client base
-- URL (never a client-supplied redirect, which would be an open
-- redirect) and stores it on the row so the create response, the retry
-- path, and the record read all carry the same value, and the Stripe
-- PaymentIntent is created with it. Additive, nullable, no backfill:
-- rows created before this migration simply have no stored return URL
-- and the client confirms without one, exactly as before.
ALTER TABLE oxsteed_credit_topups
  ADD COLUMN IF NOT EXISTS return_url VARCHAR(2048) NULL;
ALTER TABLE restaurant_topups
  ADD COLUMN IF NOT EXISTS return_url VARCHAR(2048) NULL;
