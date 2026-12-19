-- Helper profile 17: identity/routing + page honesty (D-2329..D-2332).
-- Slug history so old profile links resolve forever and changed slugs
-- cannot be hijacked; per-helper currency/country; reviews visibility.
CREATE TABLE IF NOT EXISTS profile_slug_history (
  id BIGSERIAL PRIMARY KEY,
  profile_type TEXT NOT NULL CHECK (profile_type IN ('helper','business')),
  profile_key TEXT NOT NULL,
  slug CITEXT NOT NULL,
  replaced_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (profile_type, slug)
);
CREATE INDEX IF NOT EXISTS idx_profile_slug_history_key
  ON profile_slug_history (profile_type, profile_key);

ALTER TABLE helper_profiles
  ADD COLUMN IF NOT EXISTS currency_code CHAR(3),
  ADD COLUMN IF NOT EXISTS service_country CHAR(2),
  ADD COLUMN IF NOT EXISTS show_reviews BOOLEAN NOT NULL DEFAULT TRUE;
