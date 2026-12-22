'use strict';

require('dotenv').config();
const { Pool } = require('pg');
const { buildDatabaseConnectionConfig } = require('../server/utils/databaseConfig');
const { purgeRetiredPracticeWorlds } = require('../server/practice/cleanup');

async function main(env = process.env) {
  if (env.OXSTEED_APP_MODE !== 'practice') throw new Error('Practice cleanup requires OXSTEED_APP_MODE=practice');
  if (!env.MIGRATION_DATABASE_URL) throw new Error('MIGRATION_DATABASE_URL is required for practice cleanup');
  const pool = new Pool({
    ...buildDatabaseConnectionConfig(env.MIGRATION_DATABASE_URL, env.NODE_ENV),
    max: 2,
    connectionTimeoutMillis: 5000,
    application_name: 'oxsteed-practice-world-cleanup',
  });
  try {
    const result = await purgeRetiredPracticeWorlds(pool, { env, limit: 25 });
    const purged = result.results.filter((item) => item.deleted).length;
    process.stdout.write(`${JSON.stringify({ examined: result.examined, purged })}\n`);
    return result;
  } finally {
    await pool.end();
  }
}

if (require.main === module) {
  main().catch((error) => {
    process.stderr.write(`${JSON.stringify({ error: 'Practice world cleanup failed', code: error.code || 'PRACTICE_CLEANUP_FAILED' })}\n`);
    process.exitCode = 1;
  });
}

module.exports = { main };
