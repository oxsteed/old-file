-- Source-off, exact row-bound JSONB key path for one retained audit family.
-- Retain existing verify_audit_log.detail and all original audit fields.
-- No historical rewrite, policy/retention change, or automatic backfill.
CREATE TABLE IF NOT EXISTS verify_audit_tenant_name_private (
  audit_id UUID PRIMARY KEY REFERENCES verify_audit_log(id) ON DELETE CASCADE,
  name_encrypted JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT verify_audit_tenant_name_private_shape CHECK (
    jsonb_typeof(name_encrypted) = 'object'
    AND name_encrypted ? 'name'
    AND (name_encrypted - 'name') = '{}'::jsonb
    AND jsonb_typeof(name_encrypted->'name') = 'object'
    AND (name_encrypted->'name') ? '$encPath'
    AND ((name_encrypted->'name') - '$encPath') = '{}'::jsonb
    AND jsonb_typeof(name_encrypted->'name'->'$encPath') = 'string'
  )
);
