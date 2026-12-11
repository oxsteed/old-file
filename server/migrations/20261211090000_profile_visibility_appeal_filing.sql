-- G18-B4 (D-1954): make profile-visibility appeals fileable for every
-- profile type. Migration 696 typed profile_id UUID, but businesses.id is
-- SERIAL and food_restaurants.id is BIGSERIAL, so only helper appeals could
-- ever be inserted. Widen to TEXT (the shape every other profile-visibility
-- surface already uses: profile_id::text) and add the pending-appeal
-- uniqueness backstop behind the controller's duplicate check.
-- Additive and idempotent: safe to re-run.

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
     WHERE table_name = 'profile_visibility_appeals'
       AND column_name = 'profile_id'
       AND data_type = 'uuid'
  ) THEN
    ALTER TABLE profile_visibility_appeals
      ALTER COLUMN profile_id TYPE TEXT USING profile_id::text;
  END IF;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS idx_pv_appeals_one_pending
  ON profile_visibility_appeals (profile_type, profile_id)
  WHERE status = 'pending';

CREATE INDEX IF NOT EXISTS idx_pv_appeals_appellant
  ON profile_visibility_appeals (appellant_id, created_at DESC);
