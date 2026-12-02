-- Dec 2 audit batch (A4, D-1100): changeEmail / confirmEmailChange
-- reference users.pending_email, email_change_old_token,
-- email_change_new_token and email_change_requested_at, but no migration
-- ever added those columns, so the whole email-change flow 500s against
-- the real schema (same class as Dec 1 D-1161). Add all four, plus the
-- per-side confirmation flags the one-token-at-a-time flow needs:
-- email_change_old_confirmed_at / email_change_new_confirmed_at.
-- All NULLable; existing rows are unaffected.
ALTER TABLE users ADD COLUMN IF NOT EXISTS pending_email VARCHAR(254);
ALTER TABLE users ADD COLUMN IF NOT EXISTS email_change_old_token VARCHAR(64);
ALTER TABLE users ADD COLUMN IF NOT EXISTS email_change_new_token VARCHAR(64);
ALTER TABLE users ADD COLUMN IF NOT EXISTS email_change_requested_at TIMESTAMPTZ;
ALTER TABLE users ADD COLUMN IF NOT EXISTS email_change_old_confirmed_at TIMESTAMPTZ;
ALTER TABLE users ADD COLUMN IF NOT EXISTS email_change_new_confirmed_at TIMESTAMPTZ;
