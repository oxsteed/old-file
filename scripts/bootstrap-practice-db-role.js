'use strict';

require('dotenv').config();
const { Pool } = require('pg');
const { buildDatabaseConnectionConfig } = require('../server/utils/databaseConfig');

async function bootstrapPracticeAppRole({ env = process.env, PoolClass = Pool } = {}) {
  const role = String(env.PRACTICE_APP_DB_ROLE || '').trim();
  const password = String(env.PRACTICE_APP_DB_PASSWORD || '');
  if (!env.MIGRATION_DATABASE_URL) throw new Error('MIGRATION_DATABASE_URL is required');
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
    const { rows: identityRows } = await client.query('SELECT current_database() AS database_name, current_user AS role_name');
    if (identityRows[0]?.database_name !== env.PRACTICE_DATABASE_NAME || identityRows[0]?.role_name === role) {
      throw new Error('Practice role bootstrap requires a separate migration role connected to the configured practice database');
    }
    const { rows } = await client.query('SELECT 1 FROM pg_roles WHERE rolname = $1', [role]);
    const roleSql = rows.length
    ? `ALTER ROLE ${await quoteRole(client, role, password)}`
      : await createRoleSql(client, role, password);
    await client.query(roleSql);
    const { rows: connectRows } = await client.query(
      `SELECT format('GRANT CONNECT ON DATABASE %I TO %I', current_database(), $1) AS sql`,
      [role],
    );
    await client.query(connectRows[0].sql);
    return { role, databaseName: identityRows[0].database_name };
  } finally {
    client.release();
    await pool.end();
  }
}

async function quoteRole(client, role, password) {
  const { rows } = await client.query(
    `SELECT format('%I WITH LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS NOINHERIT PASSWORD %L', $1, $2) AS clause`,
    [role, password],
  );
  return rows[0].clause;
}

async function createRoleSql(client, role, password) {
  const { rows } = await client.query(
    `SELECT format('CREATE ROLE %I WITH LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS NOINHERIT PASSWORD %L', $1, $2) AS sql`,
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

module.exports = { bootstrapPracticeAppRole, createRoleSql, quoteRole };
