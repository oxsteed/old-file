'use strict';

const crypto = require('crypto');
const fs = require('fs');
const net = require('net');
const tls = require('tls');

const POSTGRES_PROTOCOLS = new Set(['postgres:', 'postgresql:']);
const POSTGRES_SSL_MODES = new Set(['disable', 'require', 'verify-ca', 'verify-full']);

// pg-connection-string applies ?host before the authority and ?ssl*
// after explicit Pool/Client options. One authoritative host and TLS
// policy must serve both the posture check and actual connector.
function validateDatabaseQuery(parsed) {
  const modes = parsed.searchParams.getAll('sslmode');
  if (modes.length > 1 || (modes.length && !POSTGRES_SSL_MODES.has(modes[0]))) {
    throw new Error('DATABASE_URL must have at most one supported sslmode (disable, require, verify-ca, verify-full).');
  }
  for (const key of parsed.searchParams.keys()) {
    const normalized = key.toLowerCase();
    if (['host', 'hostaddr', 'path', 'port'].includes(normalized)) {
      throw new Error('DATABASE_URL must specify the connection target in the URL authority, not a host/path/port query override.');
    }
    if ((normalized.startsWith('ssl') && key !== 'sslmode') || normalized === 'uselibpqcompat') {
      throw new Error('DATABASE_URL TLS options must use sslmode and DATABASE_SSL_CA/PGSSLROOTCERT, not other URL TLS overrides.');
    }
  }
}

function unbracketHost(hostname) {
  return String(hostname || '').toLowerCase().replace(/^\[|\]$/g, '');
}
function validConnectionHost(hostname) {
  const host = unbracketHost(hostname);
  return Boolean(net.isIP(host) || /^[a-z0-9_][a-z0-9_.-]*$/i.test(host));
}

// The global Node bypass applies to provider HTTPS traffic, not only DB
// connections. The named, dependency-specific legacy opt-outs may never
// turn off verification for every TLS connection in a production process.
function assertSecureTlsEnvironment(nodeEnv, env = process.env, requireTls = false) {
  if (((nodeEnv || 'production') === 'production' || requireTls) && String(env.NODE_TLS_REJECT_UNAUTHORIZED || '').trim() === '0') {
    throw new Error('NODE_TLS_REJECT_UNAUTHORIZED=0 is forbidden in production or required-TLS mode.');
  }
}

// Explicitly keep the stronger process default if TLS 1.3 is required;
// otherwise close any process-default downgrade below TLS 1.2.
function requiredTlsMinVersion() {
  return tls.DEFAULT_MIN_VERSION === 'TLSv1.3' ? 'TLSv1.3' : 'TLSv1.2';
}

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
  if (!parsed.hostname || !validConnectionHost(parsed.hostname)) throw new Error('DATABASE_URL must include a valid database host in its authority');
  if (!parsed.username) throw new Error('DATABASE_URL must include a database user');
  validateDatabaseQuery(parsed);
  return parsed;
}

function envFlag(name, env = process.env) {
  return /^(1|true|yes|on)$/i.test(String(env[name] || '').trim());
}

/**
 * Private-network database hosts (D-2439): Compose/Coolify service names
 * (single label, no dot), .internal/.local names, loopback, and RFC1918 /
 * link-local / ULA addresses. These names are conventional private-network
 * deployment targets (the operator verifies topology at cutover), and the bundled Postgres image serves no TLS
 * listener, so forcing verified TLS there crash-loops production
 * (2026-12-21 outage: D-2430 verified-by-default against the internal
 * Coolify Postgres, schema preparation refused, site 503).
 */
function isPrivateDatabaseHost(hostname) {
  const host = unbracketHost(String(hostname || '').trim());
  if (!validConnectionHost(host)) return false;
  if (host === 'localhost' || host === '::1') return true;
  const ipVersion = net.isIP(host);
  if (ipVersion === 4) {
    const [a, b] = host.split('.').map(Number);
    return a === 10 || a === 127 || (a === 172 && b >= 16 && b <= 31)
      || (a === 192 && b === 168) || (a === 169 && b === 254);
  }
  if (ipVersion === 6) {
    const first = Number.parseInt(host.split(':')[0], 16);
    return (first >= 0xfc00 && first <= 0xfdff) || (first >= 0xfe80 && first <= 0xfebf);
  }
  if (!host.includes('.') && !host.includes(':')) {
    // Numeric shorthand can resolve to a public IPv4 address even
    // though a URI parser sees one label, not an address.
    return !/^(?:\d+|0x[0-9a-f]+)$/i.test(host);
  }
  return host.endsWith('.internal') || host.endsWith('.local');
}

/**
 * Validate CA material (D-2451): one PEM, or a bundle of PEMs during CA
 * rotation (old + new CA, so either leaf verifies). Every block must be a
 * parseable X.509 certificate inside its validity window; anything else
 * fails closed at boot with the reason named, instead of surfacing later
 * as an opaque TLS handshake failure. Returns the certificates' expiry
 * dates (ISO) for posture reporting. Never logs the PEM itself.
 */
function validateCaBundle(pem, sourceName) {
  const blocks = String(pem || '').match(
    /-----BEGIN CERTIFICATE-----[\s\S]*?-----END CERTIFICATE-----/g,
  ) || [];
  if (!blocks.length) {
    throw new Error(`${sourceName} is set but does not contain a PEM certificate`);
  }
  const now = Date.now();
  return blocks.map((block) => {
    let cert;
    try {
      cert = new crypto.X509Certificate(block);
    } catch {
      throw new Error(`${sourceName} contains a PEM block that is not a valid X.509 certificate`);
    }
    const validFrom = Date.parse(cert.validFrom);
    const validTo = Date.parse(cert.validTo);
    if (Number.isFinite(validFrom) && now < validFrom) {
      throw new Error(`${sourceName} certificate is not valid until ${cert.validFrom}`);
    }
    if (Number.isFinite(validTo) && now > validTo) {
      throw new Error(`${sourceName} certificate expired on ${cert.validTo}; rotate the CA (docs/postgres-redis-tls-runbook.md)`);
    }
    return new Date(validTo).toISOString();
  });
}

function readConfiguredCa(env = process.env) {
  const inlineCa = String(env.DATABASE_SSL_CA || '').trim();
  const rootCert = String(env.PGSSLROOTCERT || env.DATABASE_SSL_CA_PATH || '').trim();
  if (inlineCa) return { ca: inlineCa, source: 'DATABASE_SSL_CA' };
  if (rootCert) {
    let ca;
    try {
      ca = fs.readFileSync(rootCert, 'utf8');
    } catch {
      throw new Error(`DATABASE_SSL CA file could not be read: ${rootCert}`);
    }
    // An explicitly mounted empty file is a broken CA configuration,
    // not consent to system roots or the private plaintext bridge.
    if (!ca.trim()) throw new Error('DATABASE_SSL CA file is empty');
    return { ca, source: rootCert };
  }
  return { ca: null, source: null };
}

/**
 * Database TLS posture (D-2430, topology refinement D-2439, D-2451):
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
 *   A bundle (old + new CA) is accepted for rotation; every certificate
 *   must parse and be inside its validity window (D-2451).
 * - DATABASE_SSL_REQUIRE_TLS=true is the post-cutover kill switch for the
 *   D-2439 plaintext bridge (D-2451): once Postgres serves TLS with a
 *   certificate for its service name (docs/postgres-redis-tls-runbook.md),
 *   the operator sets it and production then refuses plaintext on ANY
 *   host, private included, and refuses the skip-verify opt-out.
 *   Contradictory flags (REQUIRE_TLS with ALLOW_PLAINTEXT or
 *   INSECURE_SKIP_VERIFY) refuse to boot naming both, never guess.
 *   Deleting the bridge entirely is the follow-up once REQUIRE_TLS has
 *   run in production; deleting it before certs exist repeats the
 *   2026-12-21 outage.
 */
function getDatabaseSslConfig(databaseUrl = process.env.DATABASE_URL, nodeEnv = process.env.NODE_ENV, env = process.env) {
  const requireTls = envFlag('DATABASE_SSL_REQUIRE_TLS', env);
  assertSecureTlsEnvironment(nodeEnv, env, requireTls);
  const value = String(databaseUrl || '').trim();
  // Preserve the optional local development defaults only. Production
  // and strict cutover must not fall through to PGHOST or implicit socket.
  if (!value && ((nodeEnv || 'production') === 'production' || requireTls)) throw new Error('DATABASE_URL is required for production or required TLS');
  const parsed = value ? parseDatabaseUrl(value) : null;
  const sslMode = parsed?.searchParams.get('sslmode') || null;
  const privateHost = isPrivateDatabaseHost(parsed?.hostname);
  if (requireTls && envFlag('DATABASE_SSL_ALLOW_PLAINTEXT', env)) {
    throw new Error('DATABASE_SSL_REQUIRE_TLS and DATABASE_SSL_ALLOW_PLAINTEXT are both true; remove one.');
  }
  if (requireTls && envFlag('DATABASE_SSL_INSECURE_SKIP_VERIFY', env)) {
    throw new Error('DATABASE_SSL_REQUIRE_TLS and DATABASE_SSL_INSECURE_SKIP_VERIFY are both true; remove one.');
  }

  if (sslMode === 'disable') {
    if (requireTls) {
      throw new Error(
        'DATABASE_URL sets sslmode=disable but DATABASE_SSL_REQUIRE_TLS=true. '
        + 'Use sslmode=verify-full with DATABASE_SSL_CA or PGSSLROOTCERT.',
      );
    }
    if ((nodeEnv || 'production') === 'production' && !privateHost && !envFlag('DATABASE_SSL_ALLOW_PLAINTEXT', env)) {
      throw new Error(
        'DATABASE_URL sets sslmode=disable in production. Provide TLS (sslmode=verify-full with '
        + 'DATABASE_SSL_CA or PGSSLROOTCERT), or set DATABASE_SSL_ALLOW_PLAINTEXT=true to accept '
        + 'plaintext on a private network explicitly.',
      );
    }
    return false;
  }
  const explicitSsl = ['require', 'verify-ca', 'verify-full'].includes(sslMode);
  const { ca, source } = readConfiguredCa(env);
  const needsSsl = explicitSsl || Boolean(ca) || requireTls
    || ((nodeEnv || 'production') === 'production' && !privateHost);
  if (!needsSsl) return false;

  const mustVerify = sslMode === 'verify-ca' || sslMode === 'verify-full' || requireTls;
  const insecureOptOut = envFlag('DATABASE_SSL_INSECURE_SKIP_VERIFY', env) && !mustVerify;
  const rejectUnauthorized = !insecureOptOut;

  // Required-TLS is a permanent transport policy, not a dependence on
  // mutable Node process defaults (e.g. --tls-min-v1.1). Staged bridge
  // behavior remains untouched until the operator enables this gate.
  const ssl = { rejectUnauthorized, ...(requireTls ? { minVersion: requiredTlsMinVersion() } : {}) };
  // Pin SNI / hostname verification to the DATABASE_URL host so a
  // certificate issued for the Postgres service name verifies
  // deterministically (verify-full semantics). IPs are not valid SNI.
  const hostname = unbracketHost(parsed?.hostname);
  if (hostname && !net.isIP(hostname)) {
    ssl.servername = hostname;
  } else if (hostname) {
    // pg upgrades a preconnected TCP socket. Node's direct-IP connect
    // path does not populate socket._host, so the default TLS name
    // check could use localhost instead of the configured target.
    // Keep SNI disabled for IPs and require the exact target IP SAN.
    ssl.checkServerIdentity = (_defaultName, cert) => tls.checkServerIdentity(hostname, cert);
  }
  if (ca) {
    validateCaBundle(ca, source === 'DATABASE_SSL_CA' ? source : 'DATABASE_SSL CA file');
    ssl.ca = ca;
  }
  return ssl;
}

/**
 * Secret-free posture summary for the TLS gate script and runbook checks.
 * Throws exactly where getDatabaseSslConfig throws.
 */
function describeDatabaseTlsPosture(databaseUrl = process.env.DATABASE_URL, nodeEnv = process.env.NODE_ENV, env = process.env) {
  const parsed = parseDatabaseUrl(databaseUrl);
  const ssl = getDatabaseSslConfig(databaseUrl, nodeEnv, env);
  const { ca } = readConfiguredCa(env);
  return {
    host: parsed?.hostname || '(unparseable)',
    privateHost: isPrivateDatabaseHost(parsed?.hostname),
    sslmode: parsed?.searchParams.get('sslmode') || null,
    mode: ssl === false
      ? 'plaintext'
      : (ssl.rejectUnauthorized ? 'verified-tls' : 'tls-skip-verify'),
    minVersion: ssl === false ? null : (ssl.minVersion || null),
    caConfigured: Boolean(ca),
    caExpiresAt: ca ? validateCaBundle(ca, 'DATABASE_SSL_CA') : [],
    requireTls: envFlag('DATABASE_SSL_REQUIRE_TLS', env),
    allowPlaintext: envFlag('DATABASE_SSL_ALLOW_PLAINTEXT', env),
    skipVerify: envFlag('DATABASE_SSL_INSECURE_SKIP_VERIFY', env),
  };
}

/**
 * Connection config for pg Pool/Client (D-2451). pg-connection-string
 * turns an sslmode in the URL into its own ssl object and pg lets that
 * override an explicitly passed ssl option, silently dropping the
 * configured CA and servername (verified against pg 8.20: a
 * verify-full URL plus ssl:{ca} yields client.ssl === {}). So the URL
 * handed to pg has sslmode stripped, other TLS overrides refused and the posture
 * computed here is the only TLS input. Every runtime pool/client must
 * build its config through this function.
 */
function buildDatabaseConnectionConfig(databaseUrl = process.env.DATABASE_URL, nodeEnv = process.env.NODE_ENV, env = process.env) {
  const ssl = getDatabaseSslConfig(databaseUrl, nodeEnv, env);
  const value = String(databaseUrl || '').trim();
  let connectionString = value;
  if (value) {
    const parsed = parseDatabaseUrl(value);
    parsed.searchParams.delete('sslmode');
    connectionString = parsed.toString();
  }
  return { connectionString, ssl };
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
      hint: 'PostgreSQL TLS could not be verified. Confirm the database certificate and configured host match, provide DATABASE_SSL_CA/PGSSLROOTCERT, and review the TLS cutover runbook. Do not disable verification to resolve a required-TLS failure.',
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
  validConnectionHost,
  assertSecureTlsEnvironment,
  requiredTlsMinVersion,
  isPrivateDatabaseHost,
  validateCaBundle,
  getDatabaseSslConfig,
  describeDatabaseTlsPosture,
  buildDatabaseConnectionConfig,
  describeDatabaseTarget,
  classifyDatabaseError,
};
