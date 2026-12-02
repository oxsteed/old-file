-- Dec 1 audit batch (A10, D-1125): legacy guest-chat sessions start
-- unclaimed in the support queue, so helper_id must be nullable.
-- Migration 085 created the table with helper_id UUID NOT NULL and 559
-- re-declared it; on a migration-built schema every legacy session insert
-- (which binds no helper) failed with a NOT NULL 500. Sessions are claimed
-- later by helperClaimSession; the modern profile-messenger gate always
-- binds a target before insert, so it is unaffected.
ALTER TABLE guest_profile_chat_inbound
  ALTER COLUMN helper_id DROP NOT NULL;
