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
 * Private-network database hosts (D-2439): Compose/Coolify service names
 * (single label, no dot), .internal/.local names, loopback, and RFC1918 /
 * link-local / ULA addresses. Traffic to these never leaves the private
 * container network, and the bundled Postgres image serves no TLS
 * listener, so forcing verified TLS there crash-loops production
 * (2026-12-21 outage: D-2430 verified-by-default against the internal
 * Coolify Postgres, schema preparation refused, site 503).
 */
function isPrivateDatabaseHost(hostname) {
  const host = String(hostname || '').trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (!host) return false;
  if (host === 'localhost' || host === '::1') return true;
  if (!host.includes('.') && !host.includes(':')) return true;
  if (host.endsWith('.internal') || host.endsWith('.local')) return true;
  const v4 = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (v4) {
    const [a, b] = [Number(v4[1]), Number(v4[2])];
    return a === 10 || a === 127 || (a === 172 && b >= 16 && b <= 31)
      || (a === 192 && b === 168) || (a === 169 && b === 254);
  }
  return host.startsWith('fc') || host.startsWith('fd') || host.startsWith('fe80:');
}

/**
 * Database TLS posture (D-2430, topology refinement D-2439):
 * - Production verifies certificates by default for public hosts.
 * - Private-network hosts (Compose service name, .internal/.local,
 *   loopback, RFC1918) without an explicit sslmode use plaintext on the
 *   private container network: the bundled Postgres has no TLS listener
 *   and no verifiable certificate exists for a service name. Explicit
 *   sslmode=require/verify-* still forces TLS on private hosts, so
 *   enabling Postgres TLS later is a URL change, not a code change.
 * - sslmode=disable to a public host in production is refused unless the
 *   operator sets DATABASE_SSL_ALLOW_PLAINTEXT=true.
 * - DATABASE_SSL_INSECURE_SKIP_VERIFY=true downgrades verification only
 *   when the URL did not explicitly demand verify-ca/verify-full; an
 *   explicit verify mode in the URL cannot be silently weakened by env.
 * - CA material comes from DATABASE_SSL_CA (inline PEM, for hosts where
 *   mounting a file is awkward) or PGSSLROOTCERT / DATABASE_SSL_CA_PATH.
 *   A configured-but-unreadable CA fails closed instead of being ignored.
 */
function getDatabaseSslConfig(databaseUrl = process.env.DATABASE_URL, nodeEnv = process.env.NODE_ENV) {
  const value = String(databaseUrl || '');
  const parsed = (() => {
    try { return new URL(value); } catch { return null; }
  })();
  const sslMode = parsed?.searchParams.get('sslmode') || null;
  const privateHost = isPrivateDatabaseHost(parsed?.hostname);

  if (sslMode === 'disable') {
    if (nodeEnv === 'production' && !privateHost && !envFlag('DATABASE_SSL_ALLOW_PLAINTEXT')) {
      throw new Error(
        'DATABASE_URL sets sslmode=disable in production. Provide TLS (sslmode=verify-full with '
        + 'DATABASE_SSL_CA or PGSSLROOTCERT), or set DATABASE_SSL_ALLOW_PLAINTEXT=true to accept '
        + 'plaintext on a private network explicitly.',
      );
    }
    return false;
  }
  const explicitSsl = ['require', 'verify-ca', 'verify-full'].includes(sslMode);
  const caConfigured = Boolean(String(process.env.DATABASE_SSL_CA || '').trim()
    || String(process.env.PGSSLROOTCERT || process.env.DATABASE_SSL_CA_PATH || '').trim());
  const needsSsl = explicitSsl || caConfigured || (nodeEnv === 'production' && !privateHost);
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
  if (/self[- ]signed|unable to verify|certificate|ssl|tls/i.test(message)
    || ['DEPTH_ZERO_SELF_SIGNED_CERT', 'SELF_SIGNED_CERT_IN_CHAIN', 'UNABLE_TO_VERIFY_LEAF_SIGNATURE', 'CERT_HAS_EXPIRED'].includes(code)) {
    return {
      category: 'tls_verification',
      hint: 'PostgreSQL TLS could not be verified. For a private-network database leave sslmode unset; for a public database provide DATABASE_SSL_CA/PGSSLROOTCERT or set DATABASE_SSL_INSECURE_SKIP_VERIFY=true explicitly.',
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
  isPrivateDatabaseHost,
  getDatabaseSslConfig,
  describeDatabaseTarget,
  classifyDatabaseError,
};
