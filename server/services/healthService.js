'use strict';
// /api/health truth (batch C, 2026-12-23): health proves the
// database answers AND the applied migrations match this release,
// plus disk capacity. Deletes the SELECT-1-only health claim that
// stayed green on a half-migrated schema. Gate: batchCDiskHealth
// tests pin degraded on pending migrations and honest unknown
// disk. Results cache briefly so probes cannot stampede the DB.

const { checkDisk } = require('./diskHealth');

const CACHE_MS = 15000;
let cache = null; // { at, pool, promise }

async function collectHealth({ pool, env = process.env, statfsFn = null }) {
  const checks = {
    database: 'unknown',
    migrations: 'unknown',
    disk: 'unknown',
  };
  let disk = null;
  try {
    await pool.query('SELECT 1');
    checks.database = 'ok';
  } catch {
    checks.database = 'degraded';
  }
  if (checks.database === 'ok') {
    try {
      const { migrationStatus } = require('./readinessService');
      const migrations = await migrationStatus(pool);
      checks.migrations = migrations.ok ? 'ok' : 'degraded';
      checks.migrationsPending = migrations.pendingCount;
      checks.migrationsUnexpected = migrations.unexpectedCount;
    } catch {
      checks.migrations = 'unknown';
    }
  }
  try {
    disk = await checkDisk({ env, statfsFn });
    checks.disk = disk.status;
    checks.diskUsedPercent = disk.usedPercent;
    checks.diskLevel = disk.level;
  } catch {
    checks.disk = 'unknown';
    checks.diskUsedPercent = null;
    checks.diskLevel = 'unknown';
  }
  // Overall: DB or migration failure degrades; disk critical
  // degrades; disk warning is an alert on status/deep, not a
  // traffic failure; unknown disk/migrations never claim ok for
  // that check, and unknown migrations degrade the whole claim
  // because schema truth is unproven.
  const degraded = checks.database !== 'ok'
    || checks.migrations !== 'ok'
    || checks.disk === 'critical';
  return { status: degraded ? 'degraded' : 'ok', checks };
}

function checkHealth({ pool, env = process.env, statfsFn = null, now = Date.now() } = {}) {
  if (cache && cache.pool === pool && !statfsFn && now - cache.at < CACHE_MS) {
    return cache.promise;
  }
  const promise = collectHealth({ pool, env, statfsFn });
  if (!statfsFn) cache = { at: now, pool, promise };
  return promise;
}

module.exports = { collectHealth, checkHealth };
