'use strict';

const fs = require('fs');

const POSTGRES_PROTOCOLS = new Set(['postgres:', 'postgresql:']);

function parseDatabaseUrl(databaseUrl) {
  const value = String(databaseUrl || '').trim();
  if (!value) throw new Error('DATABASE_URL is empty');

  let parsed;
  try {
    parsed = new URL(value);
  } catch {
    throw new Error('DATABASE_URL is not a valid URL');
  }

  if (!POSTGRES_PROTOCOLS.has(parsed.protocol)) {
    throw new Error('DATABASE_URL must use the postgres or postgresql scheme');
  }
  if (!parsed.hostname) throw new Error('DATABASE_URL must include a database host');
  if (!parsed.username) throw new Error('DATABASE_URL must include a database user');
  return parsed;
}

function envFlag(name) {
  return /^(1|true|yes|on)$/i.test(String(process.env[name] || '').trim());
}

/**
 * Database TLS posture (D-2430):
 * - Production verifies certificates by default.
 * - sslmode=disable in production is refused unless the operator sets the
 *   named opt-out DATABASE_SSL_ALLOW_PLAINTEXT=true (private-network DB
 *   with no TLS listener). Plaintext is never silent.
 * - DATABASE_SSL_INSECURE_SKIP_VERIFY=true downgrades verification only
 *   when the URL did not explicitly demand verify-ca/verify-full; an
 *   explicit verify mode in the URL cannot be silently weakened by env.
 * - CA material comes from DATABASE_SSL_CA (inline PEM, for hosts where
 *   mounting a file is awkward) or PGSSLROOTCERT / DATABASE_SSL_CA_PATH.
 *   A configured-but-unreadable CA fails closed instead of being ignored.
 */
function getDatabaseSslConfig(databaseUrl = process.env.DATABASE_URL, nodeEnv = process.env.NODE_ENV) {
  const value = String(databaseUrl || '');
  const sslMode = (() => {
    try {
      return new URL(value).searchParams.get('sslmode');
    } catch {
      return null;
    }
  })();

  if (sslMode === 'disable') {
    if (nodeEnv === 'production' && !envFlag('DATABASE_SSL_ALLOW_PLAINTEXT')) {
      throw new Error(
        'DATABASE_URL sets sslmode=disable in production. Provide TLS (sslmode=verify-full with '
        + 'DATABASE_SSL_CA or PGSSLROOTCERT), or set DATABASE_SSL_ALLOW_PLAINTEXT=true to accept '
        + 'plaintext on a private network explicitly.',
      );
    }
    return false;
  }
  const needsSsl = nodeEnv === 'production' || ['require', 'verify-ca', 'verify-full'].includes(sslMode);
  if (!needsSsl) return false;

  const mustVerify = sslMode === 'verify-ca' || sslMode === 'verify-full';
  const insecureOptOut = envFlag('DATABASE_SSL_INSECURE_SKIP_VERIFY') && !mustVerify;
  const rejectUnauthorized = !insecureOptOut;

  const ssl = { rejectUnauthorized };
  const inlineCa = String(process.env.DATABASE_SSL_CA || '').trim();
  const rootCert = String(process.env.PGSSLROOTCERT || process.env.DATABASE_SSL_CA_PATH || '').trim();
  if (inlineCa) {
    if (!inlineCa.includes('BEGIN CERTIFICATE')) {
      throw new Error('DATABASE_SSL_CA is set but does not contain a PEM certificate');
    }
    ssl.ca = inlineCa;
  } else if (rootCert) {
    try {
      ssl.ca = fs.readFileSync(rootCert, 'utf8');
    } catch {
      throw new Error(`DATABASE_SSL CA file could not be read: ${rootCert}`);
    }
  }
  return ssl;
}

function describeDatabaseTarget(databaseUrl) {
  try {
    const parsed = parseDatabaseUrl(databaseUrl);
    return {
      host: parsed.hostname,
      port: parsed.port || '5432',
      database: decodeURIComponent(parsed.pathname.replace(/^\//, '')) || '(default)',
      user: decodeURIComponent(parsed.username),
    };
  } catch {
    return { host: '(unparseable)', port: '(unknown)', database: '(unknown)', user: '(unknown)' };
  }
}

function classifyDatabaseError(error) {
  const code = error?.code || null;
  const message = String(error?.message || '');
  if (code === '28P01' || /password authentication failed/i.test(message)) {
    return {
      category: 'authentication',
      hint: 'PostgreSQL rejected the password. In Coolify, make DATABASE_URL use the same user and password configured on the PostgreSQL service, URL-encoding special password characters.',
    };
  }
  if (code === '3D000' || /database .* does not exist/i.test(message)) {
    return {
      category: 'database_not_found',
      hint: 'The database name in DATABASE_URL does not exist on the configured PostgreSQL service.',
    };
  }
  if (code === 'ECONNREFUSED' || /connection refused/i.test(message)) {
    return {
      category: 'connection_refused',
      hint: 'PostgreSQL is not accepting connections at the DATABASE_URL host and port, or the service is not on the application network.',
    };
  }
  if (code === 'ENOTFOUND' || /getaddrinfo.*not found/i.test(message)) {
    return {
      category: 'host_not_found',
      hint: 'The DATABASE_URL host could not be resolved from the application container; verify the Coolify database service hostname and network.',
    };
  }
  return {
    category: 'database_connection',
    hint: 'Verify DATABASE_URL, database service health, credentials, and network membership before restarting the application.',
  };
}

module.exports = {
  parseDatabaseUrl,
  getDatabaseSslConfig,
  describeDatabaseTarget,
  classifyDatabaseError,
};
