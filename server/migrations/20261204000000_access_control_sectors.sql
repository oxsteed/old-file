-- Access control center: per-sector access layer, bulk switching, sector
-- invites and the new-user starter set. Additive and idempotent: new tables
-- and columns only (IF NOT EXISTS), seeds use ON CONFLICT DO NOTHING, and the
-- feature -> sector mapping only fills rows that have no sector yet, so a
-- re-run never changes an admin's choice.
--
-- Mirrors server/services/access/sectorCatalog.js (the 35 sectors of the
-- 2026-12-02 sector map). Every customer sector seeds to Public so nothing a
-- person can use today disappears on deploy; the four staff-only sectors are
-- fixed at Off for the public. Effective access to a feature is the stricter
-- of its sector level and its own level; a sector never opens a licensed
-- feature.

CREATE TABLE IF NOT EXISTS platform_sectors (
  key           TEXT PRIMARY KEY,
  access_level  TEXT NOT NULL DEFAULT 'public',
  staff_only    BOOLEAN NOT NULL DEFAULT FALSE,
  sort_order    INTEGER NOT NULL DEFAULT 0,
  updated_by    UUID REFERENCES users(id) ON DELETE SET NULL,
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT platform_sectors_access_level_check
    CHECK (access_level IN ('public', 'pro', 'invite_only', 'off'))
);

INSERT INTO platform_sectors (key, access_level, staff_only, sort_order) VALUES
  ('customer_jobs', 'public', false, 0),
  ('food', 'public', false, 1),
  ('helper', 'public', false, 2),
  ('business_owner', 'public', false, 3),
  ('business_team', 'public', false, 4),
  ('restaurant_owner', 'public', false, 5),
  ('restaurant_team', 'public', false, 6),
  ('local_delivery', 'public', false, 7),
  ('logistics', 'public', false, 8),
  ('consultant', 'public', false, 9),
  ('tool_rental', 'public', false, 10),
  ('franchise', 'public', false, 11),
  ('investor', 'public', false, 12),
  ('fundraiser', 'public', false, 13),
  ('household_life', 'public', false, 14),
  ('household_delegate', 'public', false, 15),
  ('recipient_sponsor', 'public', false, 16),
  ('property_manager', 'public', false, 17),
  ('careers', 'public', false, 18),
  ('media', 'public', false, 19),
  ('direct_booking', 'public', false, 20),
  ('product_marketplace', 'public', false, 21),
  ('partner_affiliate', 'public', false, 22),
  ('learn', 'public', false, 23),
  ('oxsteed_credit', 'public', false, 24),
  ('restaurant_credit', 'public', false, 25),
  ('bookkeeper', 'public', false, 26),
  ('support_agent', 'off', true, 27),
  ('reviewer', 'off', true, 28),
  ('admin_ops', 'off', true, 29),
  ('discover', 'public', false, 30),
  ('calendar', 'public', false, 31),
  ('translator', 'public', false, 32),
  ('device_kiosk', 'off', true, 33),
  ('vortex_network', 'public', false, 34)
ON CONFLICT (key) DO NOTHING;

-- Each feature belongs to one sector.
ALTER TABLE platform_features ADD COLUMN IF NOT EXISTS sector_key TEXT;
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'platform_features_sector_key_fkey' AND conrelid = 'platform_features'::regclass
  ) THEN
    ALTER TABLE platform_features
      ADD CONSTRAINT platform_features_sector_key_fkey
      FOREIGN KEY (sector_key) REFERENCES platform_sectors(key) ON DELETE SET NULL;
  END IF;
END $$;
CREATE INDEX IF NOT EXISTS idx_platform_features_sector_key ON platform_features (sector_key);

UPDATE platform_features f
   SET sector_key = m.sector_key
  FROM (VALUES
  ('lender', 'investor'),
  ('invest', 'investor'),
  ('investCommitments', 'investor'),
  ('investor', 'investor'),
  ('creditCashout', 'oxsteed_credit'),
  ('creditWallet', 'oxsteed_credit'),
  ('qrCredit', 'oxsteed_credit'),
  ('businessInvoiceCreditPay', 'oxsteed_credit'),
  ('restaurantCredit', 'restaurant_credit'),
  ('restaurantGiftCards', 'restaurant_owner'),
  ('restaurantPayroll', 'restaurant_team'),
  ('helperBackgroundChecks', 'helper'),
  ('helperEarnings', 'helper'),
  ('helperGrowthCenter', 'helper'),
  ('helperInvoices', 'helper'),
  ('subscriptions', 'helper'),
  ('careersBackgroundChecks', 'careers'),
  ('careersEor', 'careers'),
  ('franchise', 'franchise'),
  ('logisticsFreightPayments', 'logistics'),
  ('aiKnowledge', 'discover'),
  ('discoverEverything', 'discover'),
  ('footerUtilityPills', 'discover'),
  ('resourcesMenu', 'discover'),
  ('businessAscension', 'business_owner'),
  ('businessHubAdvancedOps', 'business_owner'),
  ('businessHubFinancialPlanning', 'business_owner'),
  ('businessHubGrowthTools', 'business_owner'),
  ('businessHubProductCommerce', 'business_owner'),
  ('businessHubRoleMenu', 'business_owner'),
  ('businessHubSpecializedTemplates', 'business_owner'),
  ('genericQrGenerator', 'business_owner'),
  ('specializedProfileTemplates', 'business_owner'),
  ('businessHubRoleMenuWidgets', 'business_team'),
  ('businessHubVortexAccess', 'vortex_network'),
  ('vortexWorkspaceEntry', 'vortex_network'),
  ('networkBranchSwitcher', 'vortex_network'),
  ('consulting', 'consultant'),
  ('oxsteedMedia', 'media'),
  ('creatorMarketplace', 'media'),
  ('jobEscrowLabels', 'customer_jobs'),
  ('jobMaterialsLogistics', 'customer_jobs'),
  ('personalLifeDashboard', 'household_life'),
  ('productMarketplace', 'product_marketplace'),
  ('templates', 'product_marketplace'),
  ('toolRentals', 'tool_rental'),
  ('affiliateRewards', 'partner_affiliate')
  ) AS m(feature_key, sector_key)
 WHERE f.key = m.feature_key AND f.sector_key IS NULL;

-- Bulk changes share a batch id (feature and sector changes alike).
ALTER TABLE platform_feature_level_changes ADD COLUMN IF NOT EXISTS batch_id UUID;
CREATE INDEX IF NOT EXISTS idx_platform_feature_level_changes_batch
  ON platform_feature_level_changes (batch_id) WHERE batch_id IS NOT NULL;

-- Sector level history and pending second-admin approvals.
CREATE TABLE IF NOT EXISTS platform_sector_level_changes (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  sector_key    TEXT NOT NULL REFERENCES platform_sectors(key) ON DELETE CASCADE,
  from_level    TEXT NOT NULL,
  to_level      TEXT NOT NULL,
  reason        TEXT NOT NULL,
  status        TEXT NOT NULL,
  batch_id      UUID,
  requested_by  UUID REFERENCES users(id) ON DELETE SET NULL,
  decided_by    UUID REFERENCES users(id) ON DELETE SET NULL,
  decision_note TEXT,
  expires_at    TIMESTAMPTZ,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  decided_at    TIMESTAMPTZ,
  CONSTRAINT platform_sector_level_changes_level_check
    CHECK (from_level IN ('public', 'pro', 'invite_only', 'off')
       AND to_level IN ('public', 'pro', 'invite_only', 'off')),
  CONSTRAINT platform_sector_level_changes_status_check
    CHECK (status IN ('pending_second_approval', 'applied', 'rejected', 'cancelled', 'expired'))
);
CREATE INDEX IF NOT EXISTS idx_platform_sector_level_changes_sector
  ON platform_sector_level_changes (sector_key, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_platform_sector_level_changes_batch
  ON platform_sector_level_changes (batch_id) WHERE batch_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS uq_platform_sector_level_changes_pending
  ON platform_sector_level_changes (sector_key)
  WHERE status = 'pending_second_approval';

-- Who holds access to an Invite only (or Pro) sector.
CREATE TABLE IF NOT EXISTS platform_sector_grants (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  sector_key   TEXT NOT NULL REFERENCES platform_sectors(key) ON DELETE CASCADE,
  user_id      UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  source       TEXT NOT NULL,
  source_id    UUID,
  granted_by   UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  revoked_at   TIMESTAMPTZ,
  revoked_by   UUID REFERENCES users(id) ON DELETE SET NULL,
  CONSTRAINT platform_sector_grants_source_check
    CHECK (source IN ('invite', 'admin'))
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_platform_sector_grants_active
  ON platform_sector_grants (sector_key, user_id)
  WHERE revoked_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_platform_sector_grants_user
  ON platform_sector_grants (user_id)
  WHERE revoked_at IS NULL;

-- Multi-sector invites: one code opens every listed sector and every
-- already-open (not Off) feature in them. Only an HMAC of the code is stored.
CREATE TABLE IF NOT EXISTS platform_sector_invites (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  sector_keys   TEXT[] NOT NULL,
  email         TEXT,
  user_id       UUID REFERENCES users(id) ON DELETE CASCADE,
  code_hash     TEXT NOT NULL,
  note          TEXT,
  status        TEXT NOT NULL DEFAULT 'sent',
  attempts      INTEGER NOT NULL DEFAULT 0,
  expires_at    TIMESTAMPTZ NOT NULL,
  created_by    UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  redeemed_by   UUID REFERENCES users(id) ON DELETE SET NULL,
  redeemed_at   TIMESTAMPTZ,
  revoked_by    UUID REFERENCES users(id) ON DELETE SET NULL,
  revoked_at    TIMESTAMPTZ,
  CONSTRAINT platform_sector_invites_status_check
    CHECK (status IN ('sent', 'redeemed', 'revoked', 'locked')),
  CONSTRAINT platform_sector_invites_target_check
    CHECK (email IS NOT NULL OR user_id IS NOT NULL),
  CONSTRAINT platform_sector_invites_sectors_check
    CHECK (cardinality(sector_keys) > 0)
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_platform_sector_invites_code
  ON platform_sector_invites (code_hash);
CREATE INDEX IF NOT EXISTS idx_platform_sector_invites_created
  ON platform_sector_invites (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_platform_sector_invites_sectors
  ON platform_sector_invites USING GIN (sector_keys);

-- Feature grants created by a sector invite carry their own source so
-- revoking the sector invite removes exactly those grants. Widening the
-- allowed sources is safe to re-run.
ALTER TABLE platform_feature_grants DROP CONSTRAINT IF EXISTS platform_feature_grants_source_check;
ALTER TABLE platform_feature_grants ADD CONSTRAINT platform_feature_grants_source_check
  CHECK (source IN ('invite', 'request', 'admin', 'sector_invite'));

-- New-user starter set: which Public sectors a new account sees in its nav
-- and home. One row (id = 1).
CREATE TABLE IF NOT EXISTS platform_starter_set (
  id             SMALLINT PRIMARY KEY DEFAULT 1,
  enabled        BOOLEAN NOT NULL DEFAULT TRUE,
  sector_keys    TEXT[] NOT NULL DEFAULT '{}',
  new_user_days  INTEGER NOT NULL DEFAULT 30,
  updated_by     UUID REFERENCES users(id) ON DELETE SET NULL,
  updated_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT platform_starter_set_singleton CHECK (id = 1),
  CONSTRAINT platform_starter_set_days_check CHECK (new_user_days BETWEEN 1 AND 365)
);
INSERT INTO platform_starter_set (id, enabled, sector_keys, new_user_days) VALUES
  (1, TRUE, ARRAY['customer_jobs', 'food', 'helper', 'product_marketplace',
                  'household_life', 'careers', 'discover', 'calendar']::TEXT[], 30)
ON CONFLICT (id) DO NOTHING;
