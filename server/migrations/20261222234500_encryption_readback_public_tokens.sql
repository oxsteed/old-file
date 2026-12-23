-- Encryption read-back public-link slice (spec 6.5, D-2820..D-2823):
-- shared-cart, business/helper quote, and business-invoice public
-- tokens are stored only as v1.<sha256(domain:token)> through
-- server/security/bearerTokens.js. The plaintext is shown once at
-- issuance or rotation; in-app reads use authenticated access instead
-- of reading a usable link back. Legacy plaintext rows dual-read
-- (candidate lookup) until the plaintext sweeper converts them in
-- place guarded on the exact old value. This migration backfills
-- nothing: hashing legacy rows is a sweep, never schema DDL. It only
-- widens columns whose old width assumed plaintext, drops the
-- database-minted plaintext default on business_quotes.token (fail
-- closed: a writer that forgets the token stores NULL, never a usable
-- plaintext link), and converts business_invoices.public_token from
-- UUID to text so it can hold the stored hash; existing UUID values
-- keep their text form and dual-read as legacy plaintext.

ALTER TABLE public.shared_carts
  ALTER COLUMN share_token TYPE VARCHAR(80);
ALTER TABLE public.business_quotes
  ALTER COLUMN token TYPE VARCHAR(80),
  ALTER COLUMN token DROP DEFAULT;
ALTER TABLE public.helper_quotes
  ALTER COLUMN token TYPE VARCHAR(80);
ALTER TABLE public.business_invoices
  ALTER COLUMN public_token TYPE VARCHAR(80) USING public_token::text;

COMMENT ON COLUMN public.shared_carts.share_token IS
  'Stored bearer-token hash v1.<sha256> (D-2821); plaintext shown once at share, legacy plaintext dual-read until swept.';
COMMENT ON COLUMN public.business_quotes.token IS
  'Stored bearer-token hash v1.<sha256> (D-2822); plaintext shown once at create/send/link rotation, legacy plaintext dual-read until swept.';
COMMENT ON COLUMN public.helper_quotes.token IS
  'Stored bearer-token hash v1.<sha256> (D-2822); chat access is authenticated/guest, legacy plaintext dual-read until swept.';
COMMENT ON COLUMN public.business_invoices.public_token IS
  'Stored bearer-token hash v1.<sha256> (D-2823); plaintext shown once at create/send, every send/resend/reminder rotates, legacy UUID plaintext dual-read until swept.';
