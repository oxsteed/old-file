'use strict';

const fs = require('fs');
const net = require('net');
const { isPrivateDatabaseHost, validConnectionHost, assertSecureTlsEnvironment, requiredTlsMinVersion, validateCaBundle } = require('./databaseConfig');

/**
 * Redis TLS posture (D-2451), mirroring the database rules (D-2430/D-2439):
 * - rediss:// always means TLS with certificate verification. The CA comes
 *   from REDIS_SSL_CA (inline PEM or old+new bundle) or REDIS_SSL_CA_PATH;
 *   a configured-but-unreadable/expired CA fails closed.
 *   REDIS_SSL_INSECURE_SKIP_VERIFY=true is the named opt-out and cannot be
 *   combined with REDIS_SSL_REQUIRE_TLS.
 * - redis:// to a public host in production is refused unless
 *   REDIS_ALLOW_PLAINTEXT=true. redis:// to a private-network host
 *   (Coolify service name, .internal/.local, loopback, RFC1918) is the
 *   current bridge, exactly like Postgres.
 * - REDIS_SSL_REQUIRE_TLS=true is the post-cutover kill switch: redis://
 *   then refuses on any host. Set it only after Redis serves TLS
 *   (docs/postgres-redis-tls-runbook.md); deleting the bridge is the
 *   follow-up once it has run in production.
 * Returns ioredis options to merge: {} for plaintext, { tls: {...} }.
 */
function envFlag(name, env = process.env) {
  return /^(1|true|yes|on)$/i.test(String(env[name] || '').trim());
}

function readRedisCa(env = process.env) {
  const inlineCa = String(env.REDIS_SSL_CA || '').trim();
  const caPath = String(env.REDIS_SSL_CA_PATH || '').trim();
  if (inlineCa) return { ca: inlineCa, source: 'REDIS_SSL_CA' };
  if (caPath) {
    let ca;
    try {
      ca = fs.readFileSync(caPath, 'utf8');
    } catch {
      throw new Error(`REDIS_SSL CA file could not be read: ${caPath}`);
    }
    // Explicitly configured trust material must never fall through to
    // implicit system roots because the mounted certificate file is empty.
    if (!ca.trim()) throw new Error('REDIS_SSL CA file is empty');
    return { ca, source: 'REDIS_SSL CA file' };
  }
  return { ca: null, source: null };
}

function getRedisTlsOptions(redisUrl = process.env.REDIS_URL, nodeEnv = process.env.NODE_ENV, env = process.env) {
  const requireTls = envFlag('REDIS_SSL_REQUIRE_TLS', env);
  assertSecureTlsEnvironment(nodeEnv, env, requireTls);
  const value = String(redisUrl || '').trim();
  if (!value) {
    if (requireTls) throw new Error('REDIS_URL is required when REDIS_SSL_REQUIRE_TLS=true.');
    return {};
  }
  let parsed;
  try {
    parsed = new URL(value);
  } catch {
    throw new Error('REDIS_URL is not a valid URL');
  }
  if (!['redis:', 'rediss:'].includes(parsed.protocol)) {
    throw new Error('REDIS_URL must use the redis or rediss scheme');
  }
  if (!parsed.hostname || !validConnectionHost(parsed.hostname)) {
    throw new Error('REDIS_URL must include a valid Redis host in its authority');
  }
  // ioredis defaults() uses URL options first, so ?tls=false/profile
  // would replace the app's actual CA and verification policy.
  for (const key of parsed.searchParams.keys()) {
    const normalized = key.toLowerCase();
    if (['host','port','path','socket','connector','sentinels','sentinelhost','sentinelport'].includes(normalized)
      || normalized.startsWith('tls') || normalized.startsWith('ssl')
      || ['servername','rejectunauthorized','checkserveridentity','ca','cert','key','pfx','securecontext','minversion','maxversion'].includes(normalized)) {
      throw new Error('REDIS_URL must specify its target in the authority and TLS via rediss:// and REDIS_SSL_CA, not URL transport overrides.');
    }
  }
  if (requireTls && envFlag('REDIS_ALLOW_PLAINTEXT', env)) {
    throw new Error('REDIS_SSL_REQUIRE_TLS and REDIS_ALLOW_PLAINTEXT are both true; remove one.');
  }
  if (requireTls && envFlag('REDIS_SSL_INSECURE_SKIP_VERIFY', env)) {
    throw new Error('REDIS_SSL_REQUIRE_TLS and REDIS_SSL_INSECURE_SKIP_VERIFY are both true; remove one.');
  }

  if (parsed.protocol === 'redis:') {
    if (requireTls) {
      throw new Error('REDIS_URL uses redis:// but REDIS_SSL_REQUIRE_TLS=true. Use rediss:// with REDIS_SSL_CA or REDIS_SSL_CA_PATH.');
    }
    if ((nodeEnv || 'production') === 'production' && !isPrivateDatabaseHost(parsed.hostname)
      && !envFlag('REDIS_ALLOW_PLAINTEXT', env)) {
      throw new Error(
        'REDIS_URL uses plaintext redis:// to a public host in production. '
        + 'Use rediss:// with REDIS_SSL_CA, or set REDIS_ALLOW_PLAINTEXT=true explicitly.',
      );
    }
    return {};
  }

  // Keep strict policy independent of mutable Node TLS defaults.
  const tls = { rejectUnauthorized: !envFlag('REDIS_SSL_INSECURE_SKIP_VERIFY', env),
    ...(requireTls ? { minVersion: requiredTlsMinVersion() } : {}) };
  const hostname = String(parsed.hostname || '').replace(/^\[|\]$/g, '');
  if (hostname && !net.isIP(hostname)) {
    tls.servername = hostname;
  }
  const { ca, source } = readRedisCa(env);
  if (ca) {
    validateCaBundle(ca, source);
    tls.ca = ca;
  }
  return { tls };
}

/** Secret-free posture summary for the TLS gate script. */
function describeRedisTlsPosture(redisUrl = process.env.REDIS_URL, nodeEnv = process.env.NODE_ENV, env = process.env) {
  const value = String(redisUrl || '').trim();
  if (!value) return { configured: false, mode: 'unconfigured' };
  const parsed = (() => {
    try { return new URL(value); } catch { return null; }
  })();
  const options = getRedisTlsOptions(value, nodeEnv, env);
  const { ca } = readRedisCa(env);
  return {
    configured: true,
    host: parsed?.hostname || '(unparseable)',
    privateHost: isPrivateDatabaseHost(parsed?.hostname),
    scheme: parsed?.protocol.replace(':', '') || null,
    mode: options.tls
      ? (options.tls.rejectUnauthorized ? 'verified-tls' : 'tls-skip-verify')
      : 'plaintext',
    minVersion: options.tls?.minVersion || null,
    caConfigured: Boolean(ca),
    caExpiresAt: ca ? validateCaBundle(ca, 'REDIS_SSL_CA') : [],
    requireTls: envFlag('REDIS_SSL_REQUIRE_TLS', env),
    allowPlaintext: envFlag('REDIS_ALLOW_PLAINTEXT', env),
    skipVerify: envFlag('REDIS_SSL_INSECURE_SKIP_VERIFY', env),
  };
}

module.exports = { getRedisTlsOptions, describeRedisTlsPosture };
