-- Migration 20261207145000: message-page slice F trust, safety and moderation
-- (items 51-60). Additive tables only, all prefixed msg_ to avoid collisions
-- with other slices. Every guard is scoped to its own table via conrelid.

-- 51: block reason + duration (block until the job ends vs permanently).
CREATE TABLE IF NOT EXISTS msg_conversation_blocks (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  blocker_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  blocked_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  conversation_id UUID NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  reason VARCHAR(60) NOT NULL CHECK (reason IN ('spam', 'harassment', 'fraud', 'scam', 'inappropriate', 'other')),
  duration VARCHAR(20) NOT NULL CHECK (duration IN ('job_end', 'days_7', 'days_30', 'permanent')),
  expires_at TIMESTAMPTZ,
  ended_at TIMESTAMPTZ,
  ended_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT msg_conversation_blocks_no_self_block CHECK (blocker_id <> blocked_id)
);
CREATE INDEX IF NOT EXISTS idx_msg_conversation_blocks_conv
  ON msg_conversation_blocks (conversation_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_msg_conversation_blocks_pair
  ON msg_conversation_blocks (blocker_id, blocked_id);

-- 52: per-message reports (mirrored into content_reports by the controller).
CREATE TABLE IF NOT EXISTS msg_message_reports (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  reporter_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  message_id UUID NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
  conversation_id UUID NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  reported_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  reason VARCHAR(60) NOT NULL CHECK (reason IN ('spam', 'harassment', 'fraud', 'scam', 'inappropriate', 'other')),
  description TEXT,
  status VARCHAR(20) NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'reviewed', 'dismissed', 'actioned')),
  reviewed_by UUID REFERENCES users(id) ON DELETE SET NULL,
  reviewed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_msg_message_reports_message
  ON msg_message_reports (message_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_msg_message_reports_status
  ON msg_message_reports (status, created_at DESC);

-- 59: 24-hour conversation pauses.
CREATE TABLE IF NOT EXISTS msg_conversation_pauses (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  conversation_id UUID NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  paused_by UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  paused_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at TIMESTAMPTZ NOT NULL,
  resumed_at TIMESTAMPTZ,
  resumed_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_msg_conversation_pauses_conv
  ON msg_conversation_pauses (conversation_id, expires_at DESC);

-- 58: dedicated moderation log (deletions also go to admin_audit_log, D-1504).
CREATE TABLE IF NOT EXISTS msg_moderation_log (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_id UUID REFERENCES users(id) ON DELETE SET NULL,
  action VARCHAR(60) NOT NULL,
  conversation_id UUID REFERENCES conversations(id) ON DELETE CASCADE,
  message_id UUID REFERENCES messages(id) ON DELETE CASCADE,
  target_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  details JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_msg_moderation_log_conv
  ON msg_moderation_log (conversation_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_msg_moderation_log_action
  ON msg_moderation_log (action, created_at DESC);

-- 56: team-thread leaves.
CREATE TABLE IF NOT EXISTS msg_conversation_leaves (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  conversation_id UUID NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  left_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT msg_conversation_leaves_unique UNIQUE (conversation_id, user_id)
);
CREATE INDEX IF NOT EXISTS idx_msg_conversation_leaves_user
  ON msg_conversation_leaves (user_id, left_at DESC);

-- 55: per-user per-conversation mute words + content-filter toggle.
CREATE TABLE IF NOT EXISTS msg_mute_words (
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  conversation_id UUID NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  words TEXT[] NOT NULL DEFAULT '{}',
  enabled BOOLEAN NOT NULL DEFAULT TRUE,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT msg_mute_words_pk PRIMARY KEY (user_id, conversation_id)
);

-- 60: redacted support transcripts behind a signed expiring token.
CREATE TABLE IF NOT EXISTS msg_support_transcripts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  conversation_id UUID NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  created_by UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  redacted_text TEXT NOT NULL,
  message_count INTEGER NOT NULL DEFAULT 0,
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_msg_support_transcripts_conv
  ON msg_support_transcripts (conversation_id, created_at DESC);
