-- Access control center (one place to set every feature to Public, Pro,
-- Invite only or Off). Additive and idempotent: new tables only, every
-- CREATE guarded with IF NOT EXISTS and the seed inserted with
-- ON CONFLICT DO NOTHING so a re-run never changes an admin's choice.
--
-- The seed mirrors server/services/access/featureCatalog.js (which also
-- upserts missing keys at boot). Licensed features seed to invite_only, the
-- rest to public. Features off today stay off through their env switch.
-- Legacy env flags stay a hard kill switch that overrides these rows.

CREATE TABLE IF NOT EXISTS platform_features (
  key               TEXT PRIMARY KEY,
  sector            TEXT NOT NULL,
  access_level      TEXT NOT NULL DEFAULT 'public',
  requires_license  BOOLEAN NOT NULL DEFAULT FALSE,
  updated_by        UUID REFERENCES users(id) ON DELETE SET NULL,
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT platform_features_access_level_check
    CHECK (access_level IN ('public', 'pro', 'invite_only', 'off'))
);

-- One current license record per feature (history lives in the audit log).
CREATE TABLE IF NOT EXISTS platform_feature_licenses (
  feature_key     TEXT PRIMARY KEY REFERENCES platform_features(key) ON DELETE CASCADE,
  license_type    TEXT NOT NULL,
  license_number  TEXT NOT NULL,
  region          TEXT NOT NULL,
  expires_at      DATE,
  document_ref    TEXT,
  notes           TEXT,
  recorded_by     UUID REFERENCES users(id) ON DELETE SET NULL,
  recorded_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Per-feature level history and pending second-admin approvals.
CREATE TABLE IF NOT EXISTS platform_feature_level_changes (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  feature_key   TEXT NOT NULL REFERENCES platform_features(key) ON DELETE CASCADE,
  from_level    TEXT NOT NULL,
  to_level      TEXT NOT NULL,
  reason        TEXT NOT NULL,
  status        TEXT NOT NULL,
  requested_by  UUID REFERENCES users(id) ON DELETE SET NULL,
  decided_by    UUID REFERENCES users(id) ON DELETE SET NULL,
  decision_note TEXT,
  expires_at    TIMESTAMPTZ,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  decided_at    TIMESTAMPTZ,
  CONSTRAINT platform_feature_level_changes_level_check
    CHECK (from_level IN ('public', 'pro', 'invite_only', 'off')
       AND to_level IN ('public', 'pro', 'invite_only', 'off')),
  CONSTRAINT platform_feature_level_changes_status_check
    CHECK (status IN ('pending_second_approval', 'applied', 'rejected', 'cancelled', 'expired'))
);
CREATE INDEX IF NOT EXISTS idx_platform_feature_level_changes_feature
  ON platform_feature_level_changes (feature_key, created_at DESC);
-- At most one pending change per feature.
CREATE UNIQUE INDEX IF NOT EXISTS uq_platform_feature_level_changes_pending
  ON platform_feature_level_changes (feature_key)
  WHERE status = 'pending_second_approval';

-- Who holds invite_only (or pro override) access to a feature.
CREATE TABLE IF NOT EXISTS platform_feature_grants (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  feature_key  TEXT NOT NULL REFERENCES platform_features(key) ON DELETE CASCADE,
  user_id      UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  source       TEXT NOT NULL,
  source_id    UUID,
  granted_by   UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  revoked_at   TIMESTAMPTZ,
  revoked_by   UUID REFERENCES users(id) ON DELETE SET NULL,
  CONSTRAINT platform_feature_grants_source_check
    CHECK (source IN ('invite', 'request', 'admin'))
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_platform_feature_grants_active
  ON platform_feature_grants (feature_key, user_id)
  WHERE revoked_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_platform_feature_grants_user
  ON platform_feature_grants (user_id)
  WHERE revoked_at IS NULL;

-- Invite codes: only an HMAC of the code is stored.
CREATE TABLE IF NOT EXISTS platform_feature_invites (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  feature_key         TEXT NOT NULL REFERENCES platform_features(key) ON DELETE CASCADE,
  email               TEXT,
  user_id             UUID REFERENCES users(id) ON DELETE CASCADE,
  code_hash           TEXT NOT NULL,
  status              TEXT NOT NULL DEFAULT 'sent',
  attempts            INTEGER NOT NULL DEFAULT 0,
  expires_at          TIMESTAMPTZ NOT NULL,
  created_by          UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  redeemed_by         UUID REFERENCES users(id) ON DELETE SET NULL,
  redeemed_at         TIMESTAMPTZ,
  revoked_by          UUID REFERENCES users(id) ON DELETE SET NULL,
  revoked_at          TIMESTAMPTZ,
  request_id          UUID,
  CONSTRAINT platform_feature_invites_status_check
    CHECK (status IN ('sent', 'redeemed', 'revoked', 'locked')),
  CONSTRAINT platform_feature_invites_target_check
    CHECK (email IS NOT NULL OR user_id IS NOT NULL)
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_platform_feature_invites_code
  ON platform_feature_invites (feature_key, code_hash);
CREATE INDEX IF NOT EXISTS idx_platform_feature_invites_feature
  ON platform_feature_invites (feature_key, created_at DESC);

-- Request-an-invite queue.
CREATE TABLE IF NOT EXISTS platform_feature_invite_requests (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  feature_key  TEXT NOT NULL REFERENCES platform_features(key) ON DELETE CASCADE,
  user_id      UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  note         TEXT,
  status       TEXT NOT NULL DEFAULT 'pending',
  decided_by   UUID REFERENCES users(id) ON DELETE SET NULL,
  decided_at   TIMESTAMPTZ,
  decision_note TEXT,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT platform_feature_invite_requests_status_check
    CHECK (status IN ('pending', 'approved', 'denied'))
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_platform_feature_invite_requests_pending
  ON platform_feature_invite_requests (feature_key, user_id)
  WHERE status = 'pending';
CREATE INDEX IF NOT EXISTS idx_platform_feature_invite_requests_status
  ON platform_feature_invite_requests (status, created_at DESC);

INSERT INTO platform_features (key, sector, access_level, requires_license) VALUES
  ('lender', 'lending', 'invite_only', true),
  ('invest', 'lending', 'invite_only', true),
  ('investCommitments', 'lending', 'invite_only', true),
  ('creditCashout', 'money', 'invite_only', true),
  ('creditWallet', 'money', 'invite_only', true),
  ('qrCredit', 'money', 'invite_only', true),
  ('businessInvoiceCreditPay', 'money', 'invite_only', true),
  ('restaurantCredit', 'food', 'invite_only', true),
  ('restaurantGiftCards', 'food', 'invite_only', true),
  ('restaurantPayroll', 'food', 'invite_only', true),
  ('helperBackgroundChecks', 'jobs', 'invite_only', true),
  ('careersBackgroundChecks', 'hiring', 'invite_only', true),
  ('careersEor', 'hiring', 'invite_only', true),
  ('franchise', 'growth', 'invite_only', true),
  ('logisticsFreightPayments', 'jobs', 'invite_only', true),
  ('aiKnowledge', 'platform', 'public', false),
  ('businessAscension', 'growth', 'public', false),
  ('businessHubAdvancedOps', 'growth', 'public', false),
  ('businessHubFinancialPlanning', 'growth', 'public', false),
  ('businessHubGrowthTools', 'growth', 'public', false),
  ('businessHubProductCommerce', 'growth', 'public', false),
  ('businessHubRoleMenu', 'growth', 'public', false),
  ('businessHubRoleMenuWidgets', 'growth', 'public', false),
  ('businessHubSpecializedTemplates', 'growth', 'public', false),
  ('businessHubVortexAccess', 'platform', 'public', false),
  ('consulting', 'growth', 'public', false),
  ('oxsteedMedia', 'growth', 'public', false),
  ('discoverEverything', 'platform', 'public', false),
  ('footerUtilityPills', 'platform', 'public', false),
  ('investor', 'lending', 'public', false),
  ('genericQrGenerator', 'platform', 'public', false),
  ('helperEarnings', 'jobs', 'public', false),
  ('helperGrowthCenter', 'jobs', 'public', false),
  ('helperInvoices', 'jobs', 'public', false),
  ('jobEscrowLabels', 'jobs', 'public', false),
  ('jobMaterialsLogistics', 'jobs', 'public', false),
  ('networkBranchSwitcher', 'platform', 'public', false),
  ('personalLifeDashboard', 'platform', 'public', false),
  ('productMarketplace', 'jobs', 'public', false),
  ('resourcesMenu', 'platform', 'public', false),
  ('specializedProfileTemplates', 'growth', 'public', false),
  ('subscriptions', 'growth', 'public', false),
  ('templates', 'growth', 'public', false),
  ('toolRentals', 'jobs', 'public', false),
  ('vortexWorkspaceEntry', 'platform', 'public', false),
  ('affiliateRewards', 'growth', 'public', false),
  ('creatorMarketplace', 'growth', 'public', false)
ON CONFLICT (key) DO NOTHING;
