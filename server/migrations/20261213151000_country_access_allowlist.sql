-- Item 28 (Emile, 2026-12-13): admin country block, allowlist model.
-- Only countries with an is_open row are reachable; every other country is
-- blocked for everyone (admins included, no exemptions beyond the yes/no
-- health endpoints). US and HT are seeded open. Additive and idempotent;
-- the seed never overwrites an admin decision made after first apply.

CREATE TABLE IF NOT EXISTS country_access (
  country_code CHAR(2) PRIMARY KEY,
  is_open      BOOLEAN NOT NULL DEFAULT FALSE,
  reason       TEXT,
  updated_by   UUID REFERENCES users(id) ON DELETE SET NULL,
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT country_access_code_shape CHECK (country_code ~ '^[A-Z]{2}$')
);

CREATE TABLE IF NOT EXISTS country_access_audit (
  id               BIGSERIAL PRIMARY KEY,
  country_code     CHAR(2) NOT NULL,
  action           TEXT NOT NULL CHECK (action IN ('open', 'close')),
  previous_is_open BOOLEAN NOT NULL DEFAULT FALSE,
  reason           TEXT NOT NULL,
  actor_id         UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT country_access_audit_code_shape CHECK (country_code ~ '^[A-Z]{2}$')
);

CREATE INDEX IF NOT EXISTS idx_country_access_audit_country
  ON country_access_audit (country_code, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_country_access_audit_created
  ON country_access_audit (created_at DESC);

INSERT INTO country_access (country_code, is_open, reason)
VALUES
  ('US', TRUE, 'Seeded open: launch country (item 28 allowlist)'),
  ('HT', TRUE, 'Seeded open: launch country (item 28 allowlist)')
ON CONFLICT (country_code) DO NOTHING;
