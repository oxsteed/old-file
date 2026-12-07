-- Slice C (msg 22/24/25/27): structured per-message metadata for voice notes
-- (duration), location shares (coordinates, live window), GIF flags, and
-- @mentions. Additive only; the message_type check constraint is untouched.
ALTER TABLE messages
  ADD COLUMN IF NOT EXISTS metadata JSONB NOT NULL DEFAULT '{}'::jsonb;
