-- Verify products checkpoint (D-2405..D-2408): sandbox tenants and
-- sandbox-stamped verification events. Sandbox events are synthetic,
-- priced at zero by the service, and never mixed into production
-- answers without their stamp.
ALTER TABLE verify_tenants
  ADD COLUMN IF NOT EXISTS sandbox boolean NOT NULL DEFAULT false;
ALTER TABLE verify_events
  ADD COLUMN IF NOT EXISTS sandbox boolean NOT NULL DEFAULT false;
CREATE INDEX IF NOT EXISTS verify_events_tenant_sandbox_created_idx
  ON verify_events (tenant_id, sandbox, created_at DESC);
