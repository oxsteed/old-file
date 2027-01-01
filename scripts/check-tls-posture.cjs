#!/usr/bin/env node
'use strict';

/**
 * TLS posture gate (D-2451). Reports the effective Postgres and Redis TLS
 * posture from the environment without printing any secret, and fails when:
 *  - the app config itself would refuse to boot (contradictory flags,
 *    plaintext to a public host, unreadable/expired CA, ...),
 *  - a configured CA expires within 30 days,
 *  - --strict is passed (post-cutover) and primary Redis is unconfigured,
 *    either primary dependency, configured Growth Redis or configured
 *    migration/WMS/Hub/Dock database authority is plaintext
 *    or skip-verify, or DATABASE_SSL_REQUIRE_TLS / REDIS_SSL_REQUIRE_TLS
 *    is not set. Strict mode is the regression gate that keeps the
 *    plaintext bridge deleted once certs are live.
 *
 * Usage: node scripts/check-tls-posture.cjs [--strict]
 * Exit 0 = posture acceptable, 1 = gate failure, 2 = usage/config error.
 */

const path = require('path');

const { describeDatabaseTlsPosture } = require(
  path.join(__dirname, '..', 'server', 'utils', 'databaseConfig'),
);
const { describeRedisTlsPosture } = require(
  path.join(__dirname, '..', 'server', 'utils', 'redisConfig'),
);

const EXPIRY_WARN_MS = 30 * 24 * 3600 * 1000;
const {hubOperationsEnabled}=require(path.join(__dirname,'..','server','services','hubOperationsGate'));
const WAREHOUSE_DATABASE_KEYS=Object.freeze(['WMS_OPERATOR_DATABASE_URL','WMS_CLIENT_DATABASE_URL']);
const HUB_DATABASE_KEYS=Object.freeze([
  'HUB_MERCHANT_DATABASE_URL','HUB_OPERATOR_DATABASE_URL','HUB_DOCK_DATABASE_URL',
  'HUB_DOCK_OPERATIONS_READ_DATABASE_URL','HUB_DOCK_OPERATIONS_WRITE_DATABASE_URL',
  'HUB_DOCK_YARD_READ_DATABASE_URL','HUB_DOCK_YARD_WRITE_DATABASE_URL',
]);
const HUB_COMMERCE_DATABASE_KEY='HUB_COMMERCE_DATABASE_URL';
const AUXILIARY_DATABASE_KEYS=Object.freeze(['MIGRATION_DATABASE_URL',...WAREHOUSE_DATABASE_KEYS,...HUB_DATABASE_KEYS,HUB_COMMERCE_DATABASE_KEY]);

function expiryProblems(label, posture, now = Date.now()) {
  return (posture.caExpiresAt || [])
    .filter((iso) => Date.parse(iso) - now < EXPIRY_WARN_MS)
    .map((iso) => `${label} CA expires ${iso} (within 30 days); rotate (docs/postgres-redis-tls-runbook.md)`);
}

function evaluatePosture({ database, redis, growthRedis = { configured: false }, auxiliaryDatabases = {}, warehouseEnabled = false, hubEnabled = false, hubCommerceEnabled = false, strict, now = Date.now() }) {
  const problems = [
    ...expiryProblems('database', database, now),
    ...expiryProblems('redis', redis, now),
    ...expiryProblems('growth Redis', growthRedis, now),
    ...Object.entries(auxiliaryDatabases).flatMap(([name, posture])=>expiryProblems(name, posture, now)),
  ];
  if (strict) {
    if (database.mode !== 'verified-tls') {
      problems.push(`database mode is ${database.mode}, strict requires verified-tls`);
    }
    if (!['TLSv1.2', 'TLSv1.3'].includes(database.minVersion)) {
      problems.push('database minimum protocol is not explicitly TLSv1.2 or newer in strict mode');
    }
    if (!database.requireTls) {
      problems.push('DATABASE_SSL_REQUIRE_TLS is not true, strict requires the plaintext bridge closed');
    }
    if (!redis.configured) problems.push('REDIS_URL is required for strict TLS cutover');
    if (redis.configured && redis.mode !== 'verified-tls') {
      problems.push(`redis mode is ${redis.mode}, strict requires verified-tls`);
    }
    if (redis.configured && !['TLSv1.2', 'TLSv1.3'].includes(redis.minVersion)) {
      problems.push('redis minimum protocol is not explicitly TLSv1.2 or newer in strict mode');
    }
    if (redis.configured && !redis.requireTls) {
      problems.push('REDIS_SSL_REQUIRE_TLS is not true, strict requires the plaintext bridge closed');
    }
    for (const name of AUXILIARY_DATABASE_KEYS) {
      const posture = auxiliaryDatabases[name];
      if (warehouseEnabled && WAREHOUSE_DATABASE_KEYS.includes(name) && !posture) {
        problems.push(`${name} is required when warehouse runtime is enabled`);
      }
      if (hubEnabled && HUB_DATABASE_KEYS.includes(name) && !posture) {
        problems.push(`${name} is required when Hub operational runtime is enabled`);
      }
      if (hubCommerceEnabled && name===HUB_COMMERCE_DATABASE_KEY && !posture) {
        problems.push(`${name} is required when Hub Commerce runtime is enabled`);
      }
      if (posture && (posture.mode !== 'verified-tls' || !posture.requireTls || !['TLSv1.2', 'TLSv1.3'].includes(posture.minVersion))) {
        problems.push(`${name} must use verified TLS with explicit TLSv1.2+ and DATABASE_SSL_REQUIRE_TLS=true in strict mode`);
      }
    }
    if (growthRedis.configured && (growthRedis.mode !== 'verified-tls' || !growthRedis.requireTls || !['TLSv1.2', 'TLSv1.3'].includes(growthRedis.minVersion))) {
      problems.push('Configured GROWTH_REDIS_URL must use verified TLS with explicit TLSv1.2+ and REDIS_SSL_REQUIRE_TLS=true in strict mode');
    }
  }
  return problems;
}

function main(argv = process.argv.slice(2), env = process.env) {
  const strict = argv.includes('--strict');
  if (argv.some((arg) => arg !== '--strict')) {
    console.error('usage: node scripts/check-tls-posture.cjs [--strict]');
    return 2;
  }
  let database;
  let redis;
  let growthRedis;
  let auxiliaryDatabases;
  try {
    database = describeDatabaseTlsPosture(env.DATABASE_URL || '', env.NODE_ENV, env);
    redis = describeRedisTlsPosture(env.REDIS_URL || '', env.NODE_ENV, env);
    if (!redis.configured && /^(1|true|yes|on)$/i.test(String(env.REDIS_SSL_REQUIRE_TLS || '').trim())) throw new Error('REDIS_URL is required when REDIS_SSL_REQUIRE_TLS=true');
    growthRedis = describeRedisTlsPosture(env.GROWTH_REDIS_URL || '', env.NODE_ENV, env);
    auxiliaryDatabases = Object.fromEntries(AUXILIARY_DATABASE_KEYS.filter(name=>String(env[name]||'').trim()).map(name=>[name,describeDatabaseTlsPosture(env[name],env.NODE_ENV,env)]));
  } catch (err) {
    console.error(`tls-posture: configuration refused: ${err.message}`);
    return 1;
  }
  console.log(`database: host=${database.host} private=${database.privateHost} `
    + `sslmode=${database.sslmode || '(unset)'} mode=${database.mode} `
    + `ca=${database.caConfigured ? database.caExpiresAt.join(',') : 'none'} `
    + `requireTls=${database.requireTls} minVersion=${database.minVersion || "(default)"}`);
  console.log(redis.configured
    ? `redis: host=${redis.host} private=${redis.privateHost} scheme=${redis.scheme} `
      + `mode=${redis.mode} ca=${redis.caConfigured ? redis.caExpiresAt.join(',') : 'none'} `
      + `requireTls=${redis.requireTls} minVersion=${redis.minVersion || "(default)"}`
    : 'redis: unconfigured');
  console.log(growthRedis.configured
    ? `growth Redis: host=${growthRedis.host} mode=${growthRedis.mode} requireTls=${growthRedis.requireTls} minVersion=${growthRedis.minVersion || "(default)"}`
    : 'growth Redis: unconfigured');
  for (const [name, posture] of Object.entries(auxiliaryDatabases)) {
    // Field label and transport posture only: no role, DSN, password or DB name.
    console.log(`${name}: mode=${posture.mode} requireTls=${posture.requireTls} minVersion=${posture.minVersion || '(default)'}`);
  }
  const problems = evaluatePosture({ database, redis, growthRedis, auxiliaryDatabases, warehouseEnabled:env.WMS_RUNTIME_ENABLED==='true', hubEnabled:hubOperationsEnabled(env), hubCommerceEnabled:hubOperationsEnabled(env)&&env.OXSTEED_HUB_COMMERCE_ENABLED==='true', strict });
  for (const problem of problems) console.error(`tls-posture: FAIL ${problem}`);
  if (problems.length) return 1;
  console.log(`tls-posture: ok${strict ? ' (strict)' : ''}`);
  return 0;
}

if (require.main === module) {
  process.exitCode = main();
}

module.exports = { evaluatePosture, main };
