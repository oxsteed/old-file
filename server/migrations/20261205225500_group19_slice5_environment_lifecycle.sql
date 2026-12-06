-- Group 19 slice 5 (items 965-970, G19-A7/A10/A12): environment + lifecycle.
--
-- Environment model (970, G19-A10): integrations and webhooks gain an
-- environment ('test' | 'production'). A test workspace is a test-mode
-- integration row in the same table (D-1378), so the unique key becomes
-- (business_id, integration_type, environment). Existing rows backfill
-- to 'production'.
--
-- Production ownership record (967, D-1384): a designated production
-- owner (user id + business role) per integration row.
--
-- Configuration comparison (968, D-1383): append-only config versions;
-- the live config is always the latest version. Version 1 is backfilled
-- from each row's current config.
--
-- Test trace (G19-A12, D-1385): every ops connectivity-test outcome is
-- persisted with timestamp, status, and detail.
--
-- Promotion checklist (969, D-1379/D-1380): promotions are recorded with
-- the full checklist snapshot and approver.
--
-- Additive and idempotent only. The dropped unique constraint is replaced
-- by the wider one in the same migration; no applied migration is edited.

-- 1. Environment on integrations.
ALTER TABLE business_integrations
  ADD COLUMN IF NOT EXISTS environment VARCHAR(20) NOT NULL DEFAULT 'production'
    CHECK (environment IN ('test', 'production'));

-- The old unique key (business_id, integration_type) cannot hold a test
-- row next to a production row of the same type. Replace it with the
-- environment-scoped key. Guards are scoped to this table's pg_constraint
-- rows (conrelid), per the repo migration rule.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conname = 'business_integrations_business_id_integration_type_key'
       AND conrelid = 'business_integrations'::regclass
  ) THEN
    ALTER TABLE business_integrations
      DROP CONSTRAINT business_integrations_business_id_integration_type_key;
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conname = 'business_integrations_business_env_type_key'
       AND conrelid = 'business_integrations'::regclass
  ) THEN
    ALTER TABLE business_integrations
      ADD CONSTRAINT business_integrations_business_env_type_key
      UNIQUE (business_id, integration_type, environment);
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_business_integrations_environment
  ON business_integrations(environment);

-- 2. Production ownership record (967).
ALTER TABLE business_integrations
  ADD COLUMN IF NOT EXISTS production_owner_id UUID REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE business_integrations
  ADD COLUMN IF NOT EXISTS production_owner_role VARCHAR(30)
    CHECK (production_owner_role IN ('owner', 'manager', 'representative'));
CREATE INDEX IF NOT EXISTS idx_business_integrations_production_owner
  ON business_integrations(production_owner_id);

-- 3. Environment on webhooks.
ALTER TABLE business_webhooks
  ADD COLUMN IF NOT EXISTS environment VARCHAR(20) NOT NULL DEFAULT 'production'
    CHECK (environment IN ('test', 'production'));
CREATE INDEX IF NOT EXISTS idx_business_webhooks_environment
  ON business_webhooks(environment);

-- 4. Config versions (968). Append-only history; the live config is the
-- latest version. created_by_id is nullable: some writers (Stripe
-- callback) record no actor.
CREATE TABLE IF NOT EXISTS business_integration_config_versions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  integration_id UUID NOT NULL REFERENCES business_integrations(id) ON DELETE CASCADE,
  version_number INTEGER NOT NULL CHECK (version_number >= 1),
  config_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_by_id UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
  UNIQUE (integration_id, version_number)
);
CREATE INDEX IF NOT EXISTS idx_config_versions_integration
  ON business_integration_config_versions(integration_id, version_number DESC);

-- Backfill version 1 from each row's current live config, so history
-- starts at the state the row is already in.
INSERT INTO business_integration_config_versions
  (integration_id, version_number, config_json, created_by_id, created_at)
SELECT id, 1, COALESCE(config_json, '{}'::jsonb), created_by_id, NOW()
  FROM business_integrations
 WHERE NOT EXISTS (
   SELECT 1 FROM business_integration_config_versions v
    WHERE v.integration_id = business_integrations.id
 );

-- 5. Test trace (G19-A12): one row per ops connectivity-test outcome.
CREATE TABLE IF NOT EXISTS business_integration_test_runs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  integration_id UUID NOT NULL REFERENCES business_integrations(id) ON DELETE CASCADE,
  status VARCHAR(20) NOT NULL CHECK (status IN ('passed', 'failed', 'untestable')),
  detail JSONB NOT NULL DEFAULT '{}'::jsonb,
  tested_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_test_runs_integration
  ON business_integration_test_runs(integration_id, created_at DESC);

-- 6. Promotion records (969): the checklist snapshot and approver for
-- every test-to-production promotion.
CREATE TABLE IF NOT EXISTS business_integration_promotions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id INTEGER NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  integration_type VARCHAR(100) NOT NULL,
  test_integration_id UUID REFERENCES business_integrations(id) ON DELETE SET NULL,
  production_integration_id UUID REFERENCES business_integrations(id) ON DELETE SET NULL,
  checklist JSONB NOT NULL DEFAULT '[]'::jsonb,
  approved_by UUID NOT NULL REFERENCES users(id),
  approved_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
  created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_promotions_business
  ON business_integration_promotions(business_id, created_at DESC);
