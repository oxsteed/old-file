-- Credit country gating (Slice A, D-1554..D-1558). Additive and idempotent.
--
-- Coordinator-allocated timestamp 20261207170000 (sorts after 20261207160000).
-- Scoped to Slice A only: sections 1-3 of the reference design (country
-- rules, verified-country columns, exceptions). Pilot-grant expiry, kill
-- switches, top-ups, restaurant load policy and lender sections belong to
-- other slices and are NOT included here.

-- ── 1. Country access per feature (D-1554) ──────────────────────────────────
-- An empty list means "everywhere" (the default). Codes are ISO-3166 alpha-2.
CREATE TABLE IF NOT EXISTS platform_feature_countries (
  feature_key TEXT PRIMARY KEY REFERENCES platform_features(key) ON DELETE CASCADE,
  countries   TEXT[] NOT NULL DEFAULT '{}',
  updated_by  UUID REFERENCES users(id) ON DELETE SET NULL,
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT platform_feature_countries_codes
    CHECK (array_to_string(countries, ',') ~ '^([A-Z]{2}(,[A-Z]{2})*)?$')
);

-- ── 2. Verified country inputs (D-1555) ──────────────────────────────────────
ALTER TABLE users
  ADD COLUMN IF NOT EXISTS didit_document_country CHAR(2);
ALTER TABLE identity_verifications
  ADD COLUMN IF NOT EXISTS document_country CHAR(2);

-- ── 3. Per-person country exceptions (D-1556) ────────────────────────────────
CREATE TABLE IF NOT EXISTS platform_country_exceptions (
  id                       UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id                  UUID REFERENCES users(id) ON DELETE CASCADE,
  email                    TEXT,
  feature_key              TEXT NOT NULL REFERENCES platform_features(key) ON DELETE CASCADE,
  reason                   TEXT NOT NULL CHECK (length(btrim(reason)) >= 3),
  source                   TEXT NOT NULL DEFAULT 'admin' CHECK (source IN ('invite', 'grant', 'admin')),
  source_id                UUID,
  expires_at               TIMESTAMPTZ,
  status                   TEXT NOT NULL DEFAULT 'pending'
                             CHECK (status IN ('pending', 'active', 'rejected', 'revoked')),
  requires_second_approval BOOLEAN NOT NULL DEFAULT FALSE,
  requested_by             UUID NOT NULL REFERENCES users(id),
  approved_by              UUID REFERENCES users(id),
  approved_at              TIMESTAMPTZ,
  decision_note            TEXT,
  revoked_by               UUID REFERENCES users(id),
  revoked_at               TIMESTAMPTZ,
  revoke_reason            TEXT,
  created_at               TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at               TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT platform_country_exceptions_subject CHECK (user_id IS NOT NULL OR email IS NOT NULL),
  CONSTRAINT platform_country_exceptions_maker_checker
    CHECK (approved_by IS NULL OR requires_second_approval = FALSE OR approved_by <> requested_by)
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_country_exception_open_user
  ON platform_country_exceptions (user_id, feature_key)
  WHERE status IN ('pending', 'active') AND user_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS uq_country_exception_open_email
  ON platform_country_exceptions (lower(email), feature_key)
  WHERE status IN ('pending', 'active') AND user_id IS NULL;
CREATE INDEX IF NOT EXISTS idx_country_exceptions_status
  ON platform_country_exceptions (status, created_at DESC);
