-- Control-state slice 1 (D-1230/D-1231): invite machinery, the missing leg.
--
-- Firsthand verification showed the invite record store already exists
-- (platform_feature_invites, migration 20261203230000): email keyed,
-- created before any account exists (user_id NULL until redemption),
-- feature_key scope, created_by admin id, expires_at, status
-- sent/redeemed/revoked/locked (pending = sent; expired is derived from
-- expires_at by listInvites, never stored), and audit rows in
-- admin_audit_log on create/revoke. This migration adds only what the
-- verification-time auto-mint needs and what the record was missing:
--   1. An (email, status, expires_at) index: minting on email verification
--      looks invites up by email on every verification, and the table had
--      only a (feature_key, created_at) index.
--   2. A normalization guarantee on email: the service lowercases, but no
--      constraint enforced it. Existing rows are lowercased first so the
--      constraint can never fail on legacy data.
-- Additive and idempotent: every statement is guarded (IF NOT EXISTS, or
-- a pg_constraint guard scoped to this table via conrelid).

-- 1. Verification-time lookup by invited email.
CREATE INDEX IF NOT EXISTS idx_platform_feature_invites_email_status
  ON platform_feature_invites (email, status, expires_at);

-- 2. Normalize any legacy email casing, then pin it.
UPDATE platform_feature_invites
   SET email = lower(trim(email))
 WHERE email IS NOT NULL AND email <> lower(trim(email));

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conname = 'platform_feature_invites_email_normalized'
       AND conrelid = 'platform_feature_invites'::regclass
  ) THEN
    ALTER TABLE platform_feature_invites
      ADD CONSTRAINT platform_feature_invites_email_normalized
      CHECK (email IS NULL OR email = lower(trim(email)));
  END IF;
END $$;
