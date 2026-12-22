'use strict';

const {
  classifyDatabaseError,
  describeDatabaseTarget,
  getDatabaseSslConfig,
  parseDatabaseUrl,
} = require('../utils/databaseConfig');

test('parses PostgreSQL URLs and never includes the password in the target description', () => {
  const url = 'postgresql://oxsteed:p%40ssword@postgres.internal:5433/oxsteed_db?sslmode=require';
  expect(parseDatabaseUrl(url).hostname).toBe('postgres.internal');
  expect(describeDatabaseTarget(url)).toEqual({
    host: 'postgres.internal',
    port: '5433',
    database: 'oxsteed_db',
    user: 'oxsteed',
  });
  expect(JSON.stringify(describeDatabaseTarget(url))).not.toContain('password');
});

test('topology-aware TLS: private host plaintext, public host verified (D-2439 outage regression)', () => {
  const saved = process.env.DATABASE_SSL_INSECURE_SKIP_VERIFY;
  const savedPlain = process.env.DATABASE_SSL_ALLOW_PLAINTEXT;
  try {
    delete process.env.DATABASE_SSL_INSECURE_SKIP_VERIFY;
    delete process.env.DATABASE_SSL_ALLOW_PLAINTEXT;
    // 2026-12-21 outage: internal Coolify Postgres, no sslmode, production.
    expect(getDatabaseSslConfig('postgresql://user:pass@postgres/db', 'production')).toBe(false);
    expect(getDatabaseSslConfig('postgresql://user:pass@db.internal/db', 'production')).toBe(false);
    expect(getDatabaseSslConfig('postgresql://user:pass@10.0.0.5/db', 'production')).toBe(false);
    expect(getDatabaseSslConfig('postgresql://user:pass@172.18.0.2/db', 'production')).toBe(false);
    expect(getDatabaseSslConfig('postgresql://user:pass@postgres/db?sslmode=disable', 'production')).toBe(false);
    // Explicit sslmode forces TLS even on private hosts (future Postgres TLS).
    expect(getDatabaseSslConfig('postgresql://user:pass@postgres/db?sslmode=verify-full', 'production'))
      .toEqual({ rejectUnauthorized: true });
    // Public host: verified by default, disable refused without opt-out.
    expect(getDatabaseSslConfig('postgresql://user:pass@db.example.com/db', 'production'))
      .toEqual({ rejectUnauthorized: true });
    expect(() => getDatabaseSslConfig('postgresql://user:pass@db.example.com/db?sslmode=disable', 'production'))
      .toThrow(/DATABASE_SSL_ALLOW_PLAINTEXT/);
    process.env.DATABASE_SSL_ALLOW_PLAINTEXT = 'true';
    expect(getDatabaseSslConfig('postgresql://user:pass@db.example.com/db?sslmode=disable', 'production')).toBe(false);
    delete process.env.DATABASE_SSL_ALLOW_PLAINTEXT;
    process.env.DATABASE_SSL_INSECURE_SKIP_VERIFY = 'true';
    expect(getDatabaseSslConfig('postgresql://user:pass@db.example.com/db', 'production'))
      .toEqual({ rejectUnauthorized: false });
    // Env opt-out cannot weaken explicit verify-full.
    expect(getDatabaseSslConfig('postgresql://user:pass@db.example.com/db?sslmode=verify-full', 'production'))
      .toEqual({ rejectUnauthorized: true });
    expect(getDatabaseSslConfig('postgresql://user:pass@localhost/db', 'test')).toBe(false);
  } finally {
    if (saved === undefined) delete process.env.DATABASE_SSL_INSECURE_SKIP_VERIFY;
    else process.env.DATABASE_SSL_INSECURE_SKIP_VERIFY = saved;
    if (savedPlain === undefined) delete process.env.DATABASE_SSL_ALLOW_PLAINTEXT;
    else process.env.DATABASE_SSL_ALLOW_PLAINTEXT = savedPlain;
  }
});

test('classifies TLS verification failures', () => {
  const result = classifyDatabaseError({ code: 'DEPTH_ZERO_SELF_SIGNED_CERT', message: 'self-signed certificate' });
  expect(result.category).toBe('tls_verification');
  expect(result.hint).toContain('DATABASE_SSL_CA');
});

test('classifies password authentication failures with a safe Coolify hint', () => {
  const result = classifyDatabaseError({ code: '28P01', message: 'password authentication failed for user "oxsteed"' });
  expect(result.category).toBe('authentication');
  expect(result.hint).toContain('DATABASE_URL');
  expect(result.hint).not.toContain('p%40ssword');
});

test('classifies database network failures', () => {
  expect(classifyDatabaseError({ code: 'ECONNREFUSED', message: 'connect ECONNREFUSED' }).category).toBe('connection_refused');
  expect(classifyDatabaseError({ code: 'ENOTFOUND', message: 'getaddrinfo ENOTFOUND postgres' }).category).toBe('host_not_found');
});
