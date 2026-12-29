'use strict';

require('dotenv').config();
const { Pool } = require('pg');
const { buildDatabaseConnectionConfig } = require('../server/utils/databaseConfig');
const { validatePracticeMigrationTarget, verifyPracticeMigrationIdentity } = require('../server/practice/runtime');

async function bootstrapPracticeAppRole({ env = process.env, PoolClass = Pool } = {}) {
  const role = String(env.PRACTICE_APP_DB_ROLE || '').trim();
  const password = String(env.PRACTICE_APP_DB_PASSWORD || '');
  validatePracticeMigrationTarget(env);
  if (!/^[a-zA-Z_][a-zA-Z0-9_$-]{0,62}$/.test(role)) throw new Error('PRACTICE_APP_DB_ROLE is invalid');
  if (password.length < 24) throw new Error('PRACTICE_APP_DB_PASSWORD must contain at least 24 characters');

  const pool = new PoolClass({
    ...buildDatabaseConnectionConfig(env.MIGRATION_DATABASE_URL, env.NODE_ENV),
    max: 1,
    connectionTimeoutMillis: 5000,
    application_name: 'oxsteed-practice-db-bootstrap',
  });
  const client = await pool.connect();
  try {
    await verifyPracticeMigrationIdentity(client, env);
    const { rows } = await client.query('SELECT 1 FROM pg_roles WHERE rolname = $1', [role]);
    const roleSql = rows.length
    ? `ALTER ROLE ${await quoteRole(client, role, password)}`
      : await createRoleSql(client, role, password);
    await client.query(roleSql);
    await client.query(await grantConnectSql(client, role));
    return { role, databaseName: env.PRACTICE_DATABASE_NAME };
  } finally {
    client.release();
    await pool.end();
  }
}

// format() is variadic any; PG16 cannot infer untyped bind parameters
// (42P18). Explicit text casts preserve PostgreSQL identifier/literal quoting.
async function grantConnectSql(client, role) {
  const { rows } = await client.query(
    `SELECT format('GRANT CONNECT ON DATABASE %I TO %I', current_database(), $1::text) AS sql`,
    [role],
  );
  return rows[0].sql;
}

async function quoteRole(client, role, password) {
  const { rows } = await client.query(
    `SELECT format('%I WITH LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS NOINHERIT PASSWORD %L', $1::text, $2::text) AS clause`,
    [role, password],
  );
  return rows[0].clause;
}

async function createRoleSql(client, role, password) {
  const { rows } = await client.query(
    `SELECT format('CREATE ROLE %I WITH LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS NOINHERIT PASSWORD %L', $1::text, $2::text) AS sql`,
    [role, password],
  );
  return rows[0].sql;
}

if (require.main === module) {
  bootstrapPracticeAppRole().then((result) => {
    process.stdout.write(`${JSON.stringify({ status: 'ready', role: result.role, databaseName: result.databaseName })}\n`);
  }).catch((error) => {
    process.stderr.write(`${JSON.stringify({ error: 'Practice database role bootstrap failed', code: error.code || 'PRACTICE_DB_BOOTSTRAP_FAILED' })}\n`);
    process.exitCode = 1;
  });
}

module.exports = { bootstrapPracticeAppRole, createRoleSql, quoteRole, grantConnectSql };
