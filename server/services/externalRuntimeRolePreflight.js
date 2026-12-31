'use strict';

// Minimum startup admission, not a substitute for the per-object ACL,
// routine, RLS and restore manifest. Must execute on the same checked-out
// connection as the exact migration-ledger preflight.
const externalRuntimeRoleQuery = `WITH runtime AS (
  SELECT oid, rolname, rolcanlogin, rolsuper, rolcreaterole, rolcreatedb,
    rolreplication, rolbypassrls, rolinherit
  FROM pg_catalog.pg_roles WHERE rolname = CURRENT_USER
), database_target AS (
  SELECT oid, datdba FROM pg_catalog.pg_database WHERE datname = CURRENT_DATABASE()
), ledger AS (
  SELECT c.oid FROM pg_catalog.pg_class c
    JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relname = '_migrations' AND c.relkind = 'r'
)
SELECT
  (CURRENT_USER = SESSION_USER AND r.rolcanlogin AND NOT
    (r.rolsuper OR r.rolcreaterole OR r.rolcreatedb OR r.rolreplication OR r.rolbypassrls OR r.rolinherit)) AS identity_ok,
  NOT EXISTS (SELECT 1 FROM pg_catalog.pg_auth_members m WHERE m.member = r.oid) AS memberships_ok,
  (d.datdba <> r.oid
    AND NOT EXISTS (SELECT 1 FROM pg_catalog.pg_namespace n WHERE n.nspowner = r.oid)
    AND NOT EXISTS (SELECT 1 FROM pg_catalog.pg_class c WHERE c.relowner = r.oid)
    AND NOT EXISTS (SELECT 1 FROM pg_catalog.pg_proc p WHERE p.proowner = r.oid)
    AND NOT EXISTS (SELECT 1 FROM pg_catalog.pg_type t WHERE t.typowner = r.oid)
    AND NOT EXISTS (SELECT 1 FROM pg_catalog.pg_extension e WHERE e.extowner = r.oid)
  ) AS ownership_ok,
  (NOT pg_catalog.has_database_privilege(r.oid, d.oid, 'CREATE')
    AND NOT EXISTS (SELECT 1 FROM pg_catalog.pg_namespace n
      WHERE pg_catalog.has_schema_privilege(r.oid, n.oid, 'CREATE'))
  ) AS permanent_create_ok,
  (pg_catalog.has_column_privilege(r.oid, l.oid, 'filename', 'SELECT')
    AND pg_catalog.has_column_privilege(r.oid, l.oid, 'status', 'SELECT')
    AND pg_catalog.has_column_privilege(r.oid, l.oid, 'checksum', 'SELECT')
    AND NOT pg_catalog.has_table_privilege(r.oid, l.oid,
      'INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER,SELECT WITH GRANT OPTION')
    AND NOT pg_catalog.has_any_column_privilege(r.oid, l.oid,
      'INSERT,UPDATE,REFERENCES,SELECT WITH GRANT OPTION')
  ) AS ledger_ok
FROM runtime r CROSS JOIN database_target d CROSS JOIN ledger l`;
const required = ['identity_ok', 'memberships_ok', 'ownership_ok', 'permanent_create_ok', 'ledger_ok'];

async function verifyExternalRuntimeRole(client) {
  const { rows } = await client.query(externalRuntimeRoleQuery);
  if (rows.length !== 1 || required.some(field => rows[0][field] !== true)) {
    throw Object.assign(new Error('External runtime role admission refused'), {code: 'EXTERNAL_RUNTIME_SCHEMA_REFUSED'});
  }
}
module.exports = { externalRuntimeRoleQuery, verifyExternalRuntimeRole };
