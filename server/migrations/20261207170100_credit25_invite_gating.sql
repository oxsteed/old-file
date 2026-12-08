-- Credit 25 slice B (D-1562/D-1563): expiring feature grants.
-- Additive and idempotent.
--
-- #71 (D-1563): grants may expire (pilot backfill, time-boxed invites).
-- #67 (D-1562): bundle children mint with source 'bundle'.
ALTER TABLE platform_feature_grants
  ADD COLUMN IF NOT EXISTS expires_at TIMESTAMPTZ;
ALTER TABLE platform_feature_grants
  DROP CONSTRAINT IF EXISTS platform_feature_grants_source_check;
ALTER TABLE platform_feature_grants
  ADD CONSTRAINT platform_feature_grants_source_check
  CHECK (source IN ('invite', 'request', 'admin', 'sector_invite', 'pilot', 'bundle'));
CREATE INDEX IF NOT EXISTS idx_platform_feature_grants_expiry
  ON platform_feature_grants (expires_at)
  WHERE revoked_at IS NULL AND expires_at IS NOT NULL;
