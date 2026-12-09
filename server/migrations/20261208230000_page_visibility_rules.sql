-- Migration 20261208230000: page visibility rules (D-1756..D-1764).
--
-- Admins hide public routes (exact paths such as /careers/salaries, or whole
-- sections such as /careers/*). A hidden page returns 404 for guests and
-- signed-in non-admins, drops out of navigation, search, Discover, and the
-- sitemap, and stays fully visible to signed-in admins. Hiding is a single
-- admin action with a required reason; the audit table is append-only.
--
-- page_visibility_rules holds one row per pattern/scope pair. is_hidden is
-- kept as a column (rather than deleting the row on restore) so the reason,
-- actor, and timestamp of the last hide stay readable on the admin page
-- until the next hide overwrites them; the audit table keeps the history.

CREATE TABLE IF NOT EXISTS page_visibility_rules (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  pattern       TEXT NOT NULL,
  scope         TEXT NOT NULL CHECK (scope IN ('exact', 'section')),
  is_hidden     BOOLEAN NOT NULL DEFAULT TRUE,
  hidden_reason TEXT,
  hidden_note   TEXT,
  hidden_by     UUID REFERENCES users(id) ON DELETE SET NULL,
  hidden_at     TIMESTAMPTZ,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (pattern, scope)
);

CREATE TABLE IF NOT EXISTS page_visibility_audit (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  action     TEXT NOT NULL CHECK (action IN ('hide', 'restore')),
  pattern    TEXT NOT NULL,
  scope      TEXT NOT NULL,
  reason     TEXT,
  note       TEXT,
  actor_id   UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Foreign keys to the admin who hid the page (idempotent, scoped guards).
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conname = 'fk_page_visibility_rules_hidden_by'
       AND conrelid = 'page_visibility_rules'::regclass
  ) THEN
    ALTER TABLE page_visibility_rules
      ADD CONSTRAINT fk_page_visibility_rules_hidden_by
      FOREIGN KEY (hidden_by) REFERENCES users(id) ON DELETE SET NULL;
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conname = 'fk_page_visibility_audit_actor_id'
       AND conrelid = 'page_visibility_audit'::regclass
  ) THEN
    ALTER TABLE page_visibility_audit
      ADD CONSTRAINT fk_page_visibility_audit_actor_id
      FOREIGN KEY (actor_id) REFERENCES users(id) ON DELETE SET NULL;
  END IF;
END
$$;

-- Unique (pattern, scope) guard (idempotent, scoped guard).
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conname = 'page_visibility_rules_pattern_scope_key'
       AND conrelid = 'page_visibility_rules'::regclass
  ) THEN
    ALTER TABLE page_visibility_rules
      ADD CONSTRAINT page_visibility_rules_pattern_scope_key
      UNIQUE (pattern, scope);
  END IF;
END
$$;

-- Partial index: only hidden rules are ever looked up by the shared check.
CREATE INDEX IF NOT EXISTS idx_page_visibility_rules_hidden
  ON page_visibility_rules (is_hidden) WHERE is_hidden = TRUE;

-- Audit is read newest-first.
CREATE INDEX IF NOT EXISTS idx_page_visibility_audit_created_at
  ON page_visibility_audit (created_at DESC);
