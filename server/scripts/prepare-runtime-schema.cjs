'use strict';

const { runtimeRole, usesManagedWorkerHandoff } = require('../utils/runtimeRole');
const { isPracticeMode, assertStandardDatabaseTarget } = require('../practice/runtime');

async function verifyUsingEnvironment(env) {
  assertStandardDatabaseTarget(env);
  const { Pool } = require('pg');
  const { buildDatabaseConnectionConfig } = require('../utils/databaseConfig');
  const { verifyWebSchema } = require('../services/webSchemaPreflight');
  const pool = new Pool({ ...buildDatabaseConnectionConfig(env.DATABASE_URL, env.NODE_ENV, env), max: 1,
    connectionTimeoutMillis: 5000, statement_timeout: 10000,
    idle_in_transaction_session_timeout: 15000,
    application_name: 'oxsteed-web-schema-preflight' });
  try { return await verifyWebSchema({ pool }); } finally { await pool.end(); }
}

async function prepareRuntimeSchema({ env = process.env, verify = verifyUsingEnvironment,
  migrate = () => require('../migrate').migrate() } = {}) {
  assertStandardDatabaseTarget(env);
  // Staged replacements check the schema without loading the migration writer.
  if (usesManagedWorkerHandoff(env) || runtimeRole(env) === 'web'
    || (isPracticeMode(env) && env.PRACTICE_MIGRATIONS_MANAGED === 'true')) return verify(env);
  return migrate();
}

module.exports = { prepareRuntimeSchema, verifyUsingEnvironment };
if (require.main === module) {
  require('dotenv').config();
  prepareRuntimeSchema().then(result => {
    if (result?.appliedMigrations != null) console.log(JSON.stringify(result));
  }).catch(error => {
    // Do not echo database errors, connection strings or environment values.
    // The classified category + hint are safe and name the operator action;
    // without them a TLS refusal and a dead database look identical in logs
    // (2026-12-21 outage took forensic diffing to identify).
    const { classifyDatabaseError } = require('../utils/databaseConfig');
    const classified = classifyDatabaseError(error);
    console.error(JSON.stringify({ error: 'Runtime schema preparation refused',
      code: error.code === 'WEB_SCHEMA_NOT_READY' ? error.code : 'SCHEMA_PREPARATION_FAILED',
      category: classified.category, hint: classified.hint,
      ...(error.counts ? { counts: error.counts } : {}) }));
    process.exitCode = 1;
  });
}
