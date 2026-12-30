BEGIN;

CREATE TABLE IF NOT EXISTS practice_account_links (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  user_id UUID NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'active'
    CHECK (status IN ('active', 'pending_deletion', 'deleted')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_used_at TIMESTAMPTZ,
  deleted_at TIMESTAMPTZ
);

ALTER TABLE practice_account_links
  ADD COLUMN IF NOT EXISTS deletion_requested_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS deletion_sent_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS deletion_attempts INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS deletion_last_error TEXT;

CREATE TABLE IF NOT EXISTS practice_handoff_codes (
  code_hash CHAR(64) PRIMARY KEY
    CHECK (code_hash ~ '^[0-9a-f]{64}$'),
  link_id UUID NOT NULL REFERENCES practice_account_links(id) ON DELETE CASCADE,
  practice_host TEXT NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  redeemed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS practice_handoff_codes_link_created_idx
  ON practice_handoff_codes (link_id, created_at DESC);

CREATE TABLE IF NOT EXISTS practice_worlds (
  practice_world_id UUID PRIMARY KEY,
  link_id UUID NOT NULL,
  status TEXT NOT NULL DEFAULT 'active'
    CHECK (status IN ('active', 'retired', 'deleted')),
  display_name TEXT NOT NULL CHECK (display_name LIKE 'v2.%'),
  language TEXT NOT NULL DEFAULT 'en'
    CHECK (language IN ('en', 'fr', 'es', 'ht', 'ar')),
  country CHAR(2) NOT NULL DEFAULT 'US',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_used_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  retired_at TIMESTAMPTZ,
  reset_requested_at TIMESTAMPTZ,
  deleted_at TIMESTAMPTZ
);

CREATE UNIQUE INDEX IF NOT EXISTS practice_worlds_one_active_link_idx
  ON practice_worlds (link_id) WHERE status = 'active';

CREATE INDEX IF NOT EXISTS practice_worlds_expiry_idx
  ON practice_worlds (last_used_at, practice_world_id) WHERE status = 'active';

CREATE TABLE IF NOT EXISTS practice_world_seed_versions (
  practice_world_id UUID NOT NULL REFERENCES practice_worlds(practice_world_id) ON DELETE CASCADE,
  seed_version INTEGER NOT NULL,
  seeded_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (practice_world_id, seed_version)
);

CREATE TABLE IF NOT EXISTS practice_world_personas (
  practice_world_id UUID NOT NULL REFERENCES practice_worlds(practice_world_id) ON DELETE CASCADE,
  persona TEXT NOT NULL CHECK (persona IN (
    'customer', 'helper', 'business_owner', 'restaurant_owner',
    'restaurant_manager', 'restaurant_staff', 'consultant', 'tool_owner',
    'logistics', 'restaurant_runner', 'investor', 'lender'
  )),
  user_id UUID NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (practice_world_id, persona)
);

CREATE TABLE IF NOT EXISTS practice_inbox_messages (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  recipient_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  channel TEXT NOT NULL CHECK (channel IN ('email', 'sms')),
  to_address TEXT NOT NULL CHECK (to_address LIKE 'v2.%'),
  subject TEXT CHECK (subject IS NULL OR subject LIKE 'v2.%'),
  body TEXT NOT NULL CHECK (body LIKE 'v2.%'),
  context TEXT NOT NULL CHECK (context LIKE 'v2.%'),
  read_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS practice_inbox_messages_recipient_created_idx
  ON practice_inbox_messages (recipient_user_id, created_at DESC);

COMMIT;
