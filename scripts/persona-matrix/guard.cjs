'use strict';

/**
 * Target safety guards for the persona matrix.
 *
 * Seeding and cleanup are destructive by design, so they fail closed:
 * every condition below must hold or the command refuses before opening
 * a connection. The runner is read-only by default and refuses
 * production hosts unless the operator explicitly opts into a live
 * read-only pass (seeded personas do not exist in production, so a
 * live pass can only ever exercise guest/denial scenarios).
 */

const DISPOSABLE_DB_NAME = /(test|persona|matrix|disposable|ci)/i;
const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '::1', '[::1]']);

// D-2532: exact local hosts only. The earlier substring rule treated
// any public host containing "test" (test.example.com, contest.example)
// and any mDNS ".local" name as local, which would have let seed,
// cleanup, and mutation scenarios target a real remote host. Reserved
// ".test" (RFC 2606) and ".localhost" names can never resolve publicly.
function isLocalHost(hostname) {
  const host = String(hostname || '').toLowerCase().replace(/\.$/, '');
  return LOCAL_HOSTS.has(host)
    || host.endsWith('.test')
    || host === 'localhost'
    || host.endsWith('.localhost');
}

function parseUrl(raw, label) {
  if (!raw) throw new Error(`${label} is required`);
  let url;
  try {
    url = new URL(raw);
  } catch {
    throw new Error(`${label} is not a valid URL`);
  }
  return url;
}

/**
 * Refuse anything that could be a real database. Returns a redacted
 * summary (never the password) for receipts.
 */
function assertDisposableDatabase(rawUrl, env = process.env) {
  if (env.NODE_ENV === 'production') {
    throw new Error('persona-matrix seed/cleanup refuses NODE_ENV=production');
  }
  if (env.PERSONA_MATRIX_ALLOW_SEED !== '1') {
    throw new Error('persona-matrix seed/cleanup requires PERSONA_MATRIX_ALLOW_SEED=1');
  }
  const url = parseUrl(rawUrl, 'DATABASE_URL');
  if (!['postgres:', 'postgresql:'].includes(url.protocol)) {
    throw new Error(`persona-matrix DATABASE_URL must be postgres, got: ${url.protocol}`);
  }
  const host = url.hostname.toLowerCase();
  if (host.includes('oxsteed.com')) {
    throw new Error(`persona-matrix refuses production host: ${host}`);
  }
  if (!isLocalHost(host)) {
    throw new Error(`persona-matrix seed/cleanup only runs against a local/test database host, got: ${host}`);
  }
  const dbName = decodeURIComponent(url.pathname.replace(/^\//, ''));
  if (!DISPOSABLE_DB_NAME.test(dbName)) {
    throw new Error(
      `persona-matrix seed/cleanup requires a disposable database name matching ${DISPOSABLE_DB_NAME}, got: ${dbName || '(none)'}`,
    );
  }
  return { host, port: url.port || '5432', database: dbName };
}

/**
 * Runner target guard. Local/test targets always pass. A public host
 * needs PERSONA_MATRIX_ALLOW_LIVE_READONLY=1 and a read-only run;
 * mutation scenarios can never target a public host.
 */
function assertSafeBaseUrl(rawUrl, { env = process.env, allowMutations = false } = {}) {
  const url = parseUrl(rawUrl, 'base URL');
  if (!['http:', 'https:'].includes(url.protocol)) {
    throw new Error(`persona-matrix base URL must be http(s), got: ${url.protocol}`);
  }
  if (url.username || url.password) {
    throw new Error('persona-matrix base URL must not embed credentials');
  }
  const host = url.hostname.toLowerCase();
  if (isLocalHost(host)) return { host, live: false };
  if (allowMutations) {
    throw new Error(`persona-matrix mutation scenarios never run against a public host: ${host}`);
  }
  if (env.PERSONA_MATRIX_ALLOW_LIVE_READONLY !== '1') {
    throw new Error(
      `persona-matrix refuses public host ${host} without PERSONA_MATRIX_ALLOW_LIVE_READONLY=1`,
    );
  }
  return { host, live: true };
}

module.exports = { assertDisposableDatabase, assertSafeBaseUrl, isLocalHost };
