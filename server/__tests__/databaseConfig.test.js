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

test('uses TLS verification in production with explicit opt-out', () => {
  const saved = process.env.DATABASE_SSL_INSECURE_SKIP_VERIFY;
  try {
    delete process.env.DATABASE_SSL_INSECURE_SKIP_VERIFY;
    delete process.env.DATABASE_SSL_ALLOW_PLAINTEXT;
    expect(() => getDatabaseSslConfig('postgresql://user:pass@postgres/db?sslmode=disable', 'production'))
      .toThrow(/DATABASE_SSL_ALLOW_PLAINTEXT/);
    process.env.DATABASE_SSL_ALLOW_PLAINTEXT = 'true';
    expect(getDatabaseSslConfig('postgresql://user:pass@postgres/db?sslmode=disable', 'production')).toBe(false);
    delete process.env.DATABASE_SSL_ALLOW_PLAINTEXT;
    expect(getDatabaseSslConfig('postgresql://user:pass@postgres/db', 'production')).toEqual({ rejectUnauthorized: true });
    process.env.DATABASE_SSL_INSECURE_SKIP_VERIFY = 'true';
    expect(getDatabaseSslConfig('postgresql://user:pass@postgres/db', 'production')).toEqual({ rejectUnauthorized: false });
    expect(getDatabaseSslConfig('postgresql://user:pass@localhost/db', 'test')).toBe(false);
  } finally {
    if (saved === undefined) delete process.env.DATABASE_SSL_INSECURE_SKIP_VERIFY;
    else process.env.DATABASE_SSL_INSECURE_SKIP_VERIFY = saved;
  }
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
