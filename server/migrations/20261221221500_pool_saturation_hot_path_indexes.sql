-- Pool saturation lane (Sentry OXSTEED-BACKEND-3W/3X): indexes for the
-- hot paths that held pooled clients longest.
--
-- 1. food_restaurant_promotions: checkout resolves a code with
--    UPPER(code) = UPPER($2) inside the order transaction. The existing
--    UNIQUE(restaurant_id, code) cannot serve a case-insensitive lookup,
--    and the active-promotions lateral/list queries order by
--    created_at DESC with no matching index.
-- 2. business_messages: thread read and shared-files list filter
--    (conversation_id, deleted_at IS NULL) and order by
--    created_at DESC, id DESC LIMIT n; only a conversation_id index and
--    a global created_at index existed.
-- 3. business_message_attachments: the thread lateral aggregates per
--    message ordered by created_at; only (message_id) existed.
-- 4. messages: shared-files/gallery scans filter attachment-bearing
--    messages in one conversation, newest first, bounded by LIMIT.
--
-- Plain CREATE INDEX (the migration runner wraps files in a
-- transaction, so CONCURRENTLY is unavailable). Tables are guarded so
-- partial-schema test databases skip cleanly.

DO $$
BEGIN
  IF to_regclass('public.food_restaurant_promotions') IS NOT NULL THEN
    CREATE INDEX IF NOT EXISTS idx_food_restaurant_promotions_code_upper
      ON food_restaurant_promotions (restaurant_id, UPPER(code));
    CREATE INDEX IF NOT EXISTS idx_food_restaurant_promotions_active_recent
      ON food_restaurant_promotions (restaurant_id, created_at DESC)
      WHERE is_active = TRUE;
  END IF;

  IF to_regclass('public.business_messages') IS NOT NULL THEN
    CREATE INDEX IF NOT EXISTS idx_business_messages_conversation_recent
      ON business_messages (conversation_id, created_at DESC, id DESC)
      WHERE deleted_at IS NULL;
  END IF;

  IF to_regclass('public.business_message_attachments') IS NOT NULL THEN
    CREATE INDEX IF NOT EXISTS idx_business_message_attachments_message_recent
      ON business_message_attachments (message_id, created_at ASC, id ASC);
  END IF;

  IF to_regclass('public.messages') IS NOT NULL THEN
    CREATE INDEX IF NOT EXISTS idx_messages_conversation_attachments_recent
      ON messages (conversation_id, created_at DESC, id DESC)
      WHERE deleted_at IS NULL AND attachments <> '[]'::jsonb;
  END IF;
END $$;
