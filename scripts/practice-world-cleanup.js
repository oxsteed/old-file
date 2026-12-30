'use strict';

require('dotenv').config();
const { Pool } = require('pg');
const { buildDatabaseConnectionConfig } = require('../server/utils/databaseConfig');
const { purgeRetiredPracticeWorlds } = require('../server/practice/cleanup');
const { validatePracticeMigrationTarget } = require('../server/practice/runtime');

async function main(env = process.env) {
  validatePracticeMigrationTarget(env);
  if (!/practice/i.test(String(env.AWS_S3_BUCKET || '')) || !env.AWS_ACCESS_KEY_ID || !env.AWS_SECRET_ACCESS_KEY) {
    throw new Error('Practice cleanup requires the separate practice upload bucket and credentials');
  }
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
