'use strict';

const fs = require('fs');
const path = require('path');
const runtimeState = require('./runtimeState');
const logger = require('../utils/logger');
const { getCreditRailPrerequisites, getLedgerHashKeyConfiguration } = require('./oxsteedCreditService');
const { getProductionConfigurationErrors } = require('../utils/validateEnv');
const { getRelease, getReleaseMetadata } = require('../utils/release');
const statementStorage = require('../utils/statementStorage');
const { filterReviewedFutureMigrations } = require('./migrationCompatibility');

const migrationsDirectory = path.join(__dirname, '../migrations');

const ADMIN_CONTROL_PLANE_SCHEMA = Object.freeze({
  admin_audit_log: ['target_key'],
  platform_settings: ['min_numeric_value', 'max_numeric_value', 'validation_pattern', 'version'],
});

function creditLedgerReadiness() {
  const dedicatedSecret = process.env.OXSTEED_CREDIT_LEDGER_HMAC_SECRET;
  const fallbackSecret = process.env.JWT_SECRET;
  const production = (process.env.NODE_ENV || 'production') === 'production';
  const secret = production ? dedicatedSecret : (dedicatedSecret || fallbackSecret);
  const ok = typeof secret === 'string' && secret.length >= 32;
  let keyConfiguration = null;
  let configurationError;
  try {
    keyConfiguration = getLedgerHashKeyConfiguration();
  } catch (error) {
    configurationError = error.message;
  }
  return {
    ok: ok && !configurationError,
    configured: Boolean(secret),
    dedicatedSecret: Boolean(dedicatedSecret),
    keyVersion: keyConfiguration?.currentVersion,
    previousKeyCount: keyConfiguration?.previousVersions.length || 0,
    error: configurationError || (ok ? undefined : 'Credit ledger signing secret is missing or weak'),
  };
}

function statementArtifactReadiness() {
  try {
    // This validates the complete private R2 contract without returning or
    // logging credentials. Statement issuance already fails closed when this
    // contract is absent; readiness reports the operational gap separately so
    // an unavailable statement bucket cannot take unrelated site traffic down.
    statementStorage.configuration();
    return { ok: true, requiredForTraffic: false, configured: true };
  } catch (error) {
    return {
      ok: false,
      requiredForTraffic: false,
      configured: false,
      error: error.code === 'statement_storage_unconfigured'
        ? 'private statement artifact storage is not fully configured'
        : 'private statement artifact storage validation failed',
    };
  }
}

function expectedMigrationFiles() {
  return fs.readdirSync(migrationsDirectory).filter((file) => file.endsWith('.sql')).sort();
}

async function migrationStatus(pool) {
  // Fresh schema readiness is separate from the genuine historical ledger;
  // the restricted synthetic web role can only read completed journal proof.
  if(process.env.OXSTEED_MIGRATION_STRATEGY==='fresh-baseline'){
    return require('./migrationFreshReadiness').verifyFreshUsingEnvironment(process.env,{pool});
  }
  const expected = expectedMigrationFiles();
  const result = await pool.query('SELECT filename, status, checksum FROM _migrations');
  const rows = filterReviewedFutureMigrations(result.rows, expected);
  const applied = new Set(rows.map((row) => row.filename));
  const pending = expected.filter((filename) => !applied.has(filename));
  const unexpected = [...applied].filter((filename) => !expected.includes(filename)).sort();
  return {
    ok: pending.length === 0 && unexpected.length === 0,
    expected: expected.length,
    applied: expected.length - pending.length,
    pendingCount: pending.length,
    unexpectedCount: unexpected.length,
    ...(unexpected.length > 0 ? { error: 'database contains migrations not present in this release' } : {}),
  };
}

async function adminControlPlaneSchemaStatus(pool) {
  // Development and test databases intentionally use lightweight mocks or
  // older schemas. Production readiness must validate the additive control
  // plane contract because runtime settings/audit paths depend on it.
  if ((process.env.NODE_ENV || 'production') !== 'production') {
    return { ok: true, skipped: true };
  }

  const entries = Object.entries(ADMIN_CONTROL_PLANE_SCHEMA);
  const targets = entries.map((_, index) =>
    `($${index + 1}::text, $${index + 1 + entries.length}::text[])`
  );
  const params = [
    ...entries.map(([table]) => table),
    ...entries.map(([, columns]) => columns),
  ];
  const { rows } = await pool.query(
    // Resolve only the required relations and their indexed attributes. The
    // information_schema view expands privilege/type checks across the schema
    // on every proxy probe, competing with traffic during image builds.
    `SELECT wanted.table_name, a.attname AS column_name
       FROM (VALUES ${targets.join(', ')}) AS wanted(table_name, columns)
       JOIN pg_catalog.pg_attribute a
         ON a.attrelid = pg_catalog.to_regclass('public.' || pg_catalog.quote_ident(wanted.table_name))
        AND a.attname = ANY(wanted.columns)
      WHERE a.attnum > 0 AND NOT a.attisdropped`,
    params,
  );
  const present = new Set(rows.map((row) => `${row.table_name}.${row.column_name}`));
  const missing = entries.flatMap(([table, columns]) =>
    columns.filter((column) => !present.has(`${table}.${column}`)).map((column) => `${table}.${column}`)
  );
  return missing.length
    ? { ok: false, error: 'admin control-plane schema contract is incomplete', missing }
    : { ok: true };
}

async function collectReadiness({ pool, redis, includeTrafficState = true }) {
  const runtime = runtimeState.snapshot();
  const productionConfigurationErrors = getProductionConfigurationErrors();
  const release = getRelease();
  const releaseMetadata = getReleaseMetadata();
  const production = (process.env.NODE_ENV || 'production') === 'production';
  const result = {
    status: 'ready',
    timestamp: new Date().toISOString(),
    // Release identifiers are safe operational metadata; never expose secrets
    // or the full deployment environment through readiness.
    release,
    releaseMetadata,
    checks: {
      release: {
        ok: !production || Boolean(String(release || '').trim()),
        ...(!production || Boolean(String(release || '').trim()) ? {} : { error: 'release identifier is missing' }),
      },
      productionConfiguration: {
        ok: productionConfigurationErrors.length === 0,
        ...(productionConfigurationErrors.length > 0
          ? { error: 'unsafe production environment configuration' }
          : {}),
      },
      database: { ok: false },
      migrations: { ok: false },
      adminControlPlane: { ok: false },
      redis: { ok: true, configured: Boolean(process.env.REDIS_URL) },
      creditLedger: creditLedgerReadiness(),
      creditRail: { ok: true, enabled: false, requiresSharedRedis: false },
      statementArtifacts: statementArtifactReadiness(),
      disk: { ok: false, requiredForTraffic: false, status: 'unknown', usedPercent: null },
      realtime: { ok: runtime.realtimeReady },
      workers: { ok: runtime.workersReady, mode: runtime.workerMode },
      traffic: { ok: includeTrafficState ? runtime.acceptingTraffic : true },
      shutdown: { ok: !runtime.shuttingDown },
    },
  };

  try {
    await pool.query('SELECT 1');
    result.checks.database.ok = true;
  } catch (err) {
    result.checks.database.error = 'database unreachable';
    logger.error('Readiness database check failed', { message: err.message });
  }

  if (result.checks.database.ok) {
    try {
      result.checks.migrations = await migrationStatus(pool);
      result.checks.adminControlPlane = await adminControlPlaneSchemaStatus(pool);
    } catch (err) {
      result.checks.migrations = { ok: false, error: 'migration state unavailable' };
      result.checks.adminControlPlane = { ok: false, error: 'admin control-plane schema unavailable' };
      logger.error('Readiness migration check failed', { message: err.message });
    }
  }

  if (process.env.REDIS_URL) {
    try {
      if (!redis) throw new Error('Redis client unavailable');
      result.checks.redis.ok = (await redis.ping()) === 'PONG';
      if (!result.checks.redis.ok) result.checks.redis.error = 'redis ping failed';
    } catch (err) {
      result.checks.redis.ok = false;
      result.checks.redis.error = 'redis unavailable';
      logger.error('Readiness Redis check failed', { message: err.message });
    }
  }

  if (result.checks.database.ok) {
    try {
      const { rows } = await pool.query(
        `SELECT is_enabled
           FROM feature_flags
          WHERE key = 'oxsteed_credit_enabled'
          LIMIT 1`
      );
      const enabled = rows[0]?.is_enabled === true;
      result.checks.creditRail = {
        ok: !enabled || (
          result.checks.redis.configured
          && result.checks.redis.ok
          && getCreditRailPrerequisites().readyForProductionActivation
        ),
        enabled,
        requiresSharedRedis: enabled,
        ...(enabled && !result.checks.redis.configured
          ? { error: 'Shared Redis is required before enabling OxSteed Credit' }
          : {}),
        ...(enabled && result.checks.redis.configured && !result.checks.redis.ok
          ? { error: 'Configured Redis is unavailable while OxSteed Credit is enabled' }
          : {}),
        ...(enabled && result.checks.redis.configured && result.checks.redis.ok && !getCreditRailPrerequisites().dedicatedLedgerSecretConfigured
          ? { error: 'A dedicated Credit ledger secret is required before enabling OxSteed Credit' }
          : {}),
        ...(enabled && result.checks.redis.configured && result.checks.redis.ok && !getCreditRailPrerequisites().ledgerKeyConfigurationValid
          ? { error: 'Credit ledger key rotation configuration is invalid' }
          : {}),
        ...(enabled && result.checks.redis.configured && result.checks.redis.ok && !getCreditRailPrerequisites().serverErrorMonitoringConfigured
          ? { error: 'Server error monitoring is required before enabling OxSteed Credit' }
          : {}),
      };
    } catch (err) {
      result.checks.creditRail = {
        ok: false,
        enabled: false,
        requiresSharedRedis: false,
        error: 'Credit rail status unavailable',
      };
      logger.error('Readiness Credit rail check failed', { message: err.message });
    }
  }

  try {
    const { checkDisk } = require('./diskHealth');
    const disk = await checkDisk({});
    result.checks.disk = {
      ok: disk.status === 'ok',
      requiredForTraffic: false,
      status: disk.status,
      level: disk.level,
      usedPercent: disk.usedPercent,
      warnPercent: 70,
      criticalPercent: 85,
    };
  } catch {
    result.checks.disk = { ok: false, requiredForTraffic: false, status: 'unknown', usedPercent: null };
  }

  if (Object.values(result.checks)
    .filter((check) => check.requiredForTraffic !== false)
    .some((check) => !check.ok)) {
    result.status = 'not_ready';
  }

  return result;
}

// Docker, the proxy, and post-deploy probes often overlap. Share only an
// unfinished dependency observation; never retain a successful result after it
// settles. Traffic withdrawal and shutdown are sampled afresh for every caller.
const inFlightReadiness = new WeakMap();
async function checkReadiness({ pool, redis, includeTrafficState = true }) {
  let observations = inFlightReadiness.get(pool);
  if (!observations) {
    observations = new Map();
    inFlightReadiness.set(pool, observations);
  }
  let observation = observations.get(redis);
  if (!observation) {
    observation = collectReadiness({ pool, redis });
    observations.set(redis, observation);
  }
  let result;
  try {
    const collected = await observation;
    result = { ...collected, checks: { ...collected.checks } };
  } finally {
    if (observations.get(redis) === observation) observations.delete(redis);
  }
  const runtime = runtimeState.snapshot();
  Object.assign(result.checks, {
    realtime: { ok: runtime.realtimeReady },
    workers: { ok: runtime.workersReady, mode: runtime.workerMode },
    traffic: { ok: includeTrafficState ? runtime.acceptingTraffic : true },
    shutdown: { ok: !runtime.shuttingDown },
  });
  result.status = Object.values(result.checks).some(check =>
    check.requiredForTraffic !== false && !check.ok) ? 'not_ready' : 'ready';
  return result;
}

module.exports = {
  checkReadiness,
  expectedMigrationFiles,
  migrationStatus,
  adminControlPlaneSchemaStatus,
  statementArtifactReadiness,
};
