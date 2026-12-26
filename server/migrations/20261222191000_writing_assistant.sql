-- OxSteed Writing Assistant (2026-12-22).
-- Privacy by construction: preferences hold only the opt-in flag, style
-- guides hold only terms the owner typed into the guide editor, and usage
-- rows hold counts plus surface/action/locale keys. There is deliberately
-- no column for checked or rewritten text: private writing is processed
-- in memory, never persisted, and never used for training.

CREATE TABLE IF NOT EXISTS writing_assistant_settings (
  id         SMALLINT PRIMARY KEY CHECK (id = 1),
  enabled    BOOLEAN NOT NULL DEFAULT TRUE,
  updated_by UUID REFERENCES users(id) ON DELETE SET NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

INSERT INTO writing_assistant_settings (id, enabled)
VALUES (1, TRUE)
ON CONFLICT (id) DO NOTHING;

CREATE TABLE IF NOT EXISTS writing_assistant_preferences (
  user_id    UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  enabled    BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS writing_style_guides (
  id          BIGSERIAL PRIMARY KEY,
  user_id     UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  business_id INTEGER REFERENCES businesses(id) ON DELETE CASCADE,
  terms       JSONB NOT NULL DEFAULT '[]'::jsonb,
  tone        VARCHAR(40),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- One personal guide per user, one guide per business. Partial unique
-- indexes double as the ON CONFLICT targets in writingAssistantStore.
CREATE UNIQUE INDEX IF NOT EXISTS idx_writing_style_guides_personal
  ON writing_style_guides (user_id) WHERE business_id IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS idx_writing_style_guides_business
  ON writing_style_guides (business_id) WHERE business_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS writing_assistant_usage (
  id          BIGSERIAL PRIMARY KEY,
  user_id     UUID REFERENCES users(id) ON DELETE SET NULL,
  surface     VARCHAR(30) NOT NULL,
  action      VARCHAR(30) NOT NULL,
  locale      VARCHAR(5) NOT NULL,
  issue_count INTEGER NOT NULL DEFAULT 0 CHECK (issue_count >= 0),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_writing_assistant_usage_created
  ON writing_assistant_usage (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_writing_assistant_usage_surface
  ON writing_assistant_usage (surface, created_at DESC);
