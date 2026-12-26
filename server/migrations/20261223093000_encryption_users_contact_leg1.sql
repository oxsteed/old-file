-- Encryption users contact leg 1 (spec 6.2/7, D-3100..D-3104):
-- writer-complete dual-write. users gains email_encrypted /
-- phone_encrypted (contact DEK, v2 envelope, AAD bound to users.id).
-- Every writer of users.email / users.phone now persists plaintext,
-- ciphertext and blind index from the single userContactColumns()
-- helper in one statement; plaintext stays for dual-read and no read
-- path moves in this leg. Leg 2 migrates reads to the ciphertext,
-- then plaintext drops only after the sweeper backfill proof.
--
-- Uniqueness (D-3102): email_blind_index becomes unique among active
-- rows. That is safe because uq_users_email_lower already forbids two
-- rows with the same normalized email, and the deleted_at predicate
-- tolerates a pre-leg-1 tombstone row that still carries the blind
-- index of an address a new account has since registered. Phone blind
-- indexes stay non-unique: shared household and business phones are
-- legitimate.
--
-- This migration backfills nothing: encrypting and indexing legacy
-- rows is the rotation sweeper's user-contact surface, never DDL.

ALTER TABLE public.users
  ADD COLUMN IF NOT EXISTS email_encrypted TEXT,
  ADD COLUMN IF NOT EXISTS phone_encrypted TEXT;

DROP INDEX IF EXISTS public.idx_users_email_blind_index;
CREATE UNIQUE INDEX IF NOT EXISTS uq_users_email_blind_index_active
  ON public.users (email_blind_index)
  WHERE email_blind_index IS NOT NULL AND deleted_at IS NULL;

COMMENT ON COLUMN public.users.email_encrypted IS
  'v2 envelope ciphertext of the normalized email (D-3100), contact DEK, AAD bound to users.id; plaintext email dual-reads until leg 2.';
COMMENT ON COLUMN public.users.phone_encrypted IS
  'v2 envelope ciphertext of the canonical profile phone (D-3100/D-3101), contact DEK, AAD bound to users.id; plaintext phone dual-reads until leg 2.';
COMMENT ON COLUMN public.users.email_blind_index IS
  'HMAC blind index (contact-email purpose) for login/contact lookup (D-2862), unique among active rows (D-3102); plaintext email dual-reads until leg 2.';
COMMENT ON COLUMN public.users.phone_blind_index IS
  'HMAC blind index (contact-phone purpose) for phone lookup (D-2862), deliberately non-unique (D-3102); plaintext phone dual-reads until leg 2.';
