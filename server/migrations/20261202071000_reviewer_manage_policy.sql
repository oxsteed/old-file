-- Group 17 slice 9 (Manage policy, 891-895; D-1069..D-1073):
-- policy versions and rollback plans get durable records. The capability
-- policy registry itself is code (server/services/access/policyRegistry.js);
-- a version change is a code change, so the versioning layer records
-- snapshots of the registry as it stands when a reviewer records them,
-- and a rollback plan is a computed record, never an execution. Both
-- tables are append-only: a recorded version is never rewritten, and a
-- saved plan is never edited (a newer plan supersedes by being recorded
-- alongside, not by overwriting).
CREATE TABLE IF NOT EXISTS access_policy_versions (
  id                    BIGSERIAL   PRIMARY KEY,
  capability            VARCHAR(80) NOT NULL,
  version               VARCHAR(80) NOT NULL,
  form                  JSONB       NOT NULL DEFAULT '{"fields":[]}'::jsonb,
  activation_requirements JSONB     NOT NULL DEFAULT '[]'::jsonb,
  recorded_by           UUID        REFERENCES users(id) ON DELETE SET NULL,
  note                  TEXT,
  recorded_at           TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT access_policy_versions_one_per_version UNIQUE (capability, version)
);
CREATE INDEX IF NOT EXISTS access_policy_versions_capability_idx
  ON access_policy_versions (capability, recorded_at DESC, id DESC);

CREATE OR REPLACE FUNCTION access_policy_versions_immutable()
RETURNS TRIGGER AS $$
BEGIN
  RAISE EXCEPTION 'access_policy_versions is append-only';
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_access_policy_versions_immutable ON access_policy_versions;
CREATE TRIGGER trg_access_policy_versions_immutable
  BEFORE UPDATE OR DELETE ON access_policy_versions
  FOR EACH ROW
  WHEN (pg_trigger_depth() = 0)
  EXECUTE FUNCTION access_policy_versions_immutable();

CREATE TABLE IF NOT EXISTS access_policy_rollback_plans (
  id                    BIGSERIAL   PRIMARY KEY,
  capability            VARCHAR(80) NOT NULL,
  target_version        VARCHAR(80) NOT NULL,
  current_version       VARCHAR(80) NOT NULL,
  plan                  JSONB       NOT NULL,
  planned_by            UUID        REFERENCES users(id) ON DELETE SET NULL,
  note                  TEXT,
  planned_at            TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT access_policy_rollback_plans_one_per_target UNIQUE (capability, target_version)
);
CREATE INDEX IF NOT EXISTS access_policy_rollback_plans_capability_idx
  ON access_policy_rollback_plans (capability, planned_at DESC, id DESC);

CREATE OR REPLACE FUNCTION access_policy_rollback_plans_immutable()
RETURNS TRIGGER AS $$
BEGIN
  RAISE EXCEPTION 'access_policy_rollback_plans is append-only';
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_access_policy_rollback_plans_immutable ON access_policy_rollback_plans;
CREATE TRIGGER trg_access_policy_rollback_plans_immutable
  BEFORE UPDATE OR DELETE ON access_policy_rollback_plans
  FOR EACH ROW
  WHEN (pg_trigger_depth() = 0)
  EXECUTE FUNCTION access_policy_rollback_plans_immutable();
