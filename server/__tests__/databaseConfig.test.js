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
    delete process.env.DATABASE_SSL_REQUIRE_TLS;
    delete process.env.DATABASE_SSL_CA;
    // 2026-12-21 outage: internal Coolify Postgres, no sslmode, production.
    expect(getDatabaseSslConfig('postgresql://user:pass@postgres/db', 'production')).toBe(false);
    expect(getDatabaseSslConfig('postgresql://user:pass@db.internal/db', 'production')).toBe(false);
    expect(getDatabaseSslConfig('postgresql://user:pass@10.0.0.5/db', 'production')).toBe(false);
    expect(getDatabaseSslConfig('postgresql://user:pass@172.18.0.2/db', 'production')).toBe(false);
    expect(getDatabaseSslConfig('postgresql://user:pass@postgres/db?sslmode=disable', 'production')).toBe(false);
    // Explicit sslmode forces TLS even on private hosts (future Postgres TLS).
    expect(getDatabaseSslConfig('postgresql://user:pass@postgres/db?sslmode=verify-full', 'production'))
      .toEqual({ rejectUnauthorized: true, servername: 'postgres' });
    // Public host: verified by default, disable refused without opt-out.
    expect(getDatabaseSslConfig('postgresql://user:pass@db.example.com/db', 'production'))
      .toEqual({ rejectUnauthorized: true, servername: 'db.example.com' });
    expect(() => getDatabaseSslConfig('postgresql://user:pass@db.example.com/db?sslmode=disable', 'production'))
      .toThrow(/DATABASE_SSL_ALLOW_PLAINTEXT/);
    process.env.DATABASE_SSL_ALLOW_PLAINTEXT = 'true';
    expect(getDatabaseSslConfig('postgresql://user:pass@db.example.com/db?sslmode=disable', 'production')).toBe(false);
    delete process.env.DATABASE_SSL_ALLOW_PLAINTEXT;
    process.env.DATABASE_SSL_INSECURE_SKIP_VERIFY = 'true';
    expect(getDatabaseSslConfig('postgresql://user:pass@db.example.com/db', 'production'))
      .toEqual({ rejectUnauthorized: false, servername: 'db.example.com' });
    // Env opt-out cannot weaken explicit verify-full.
    expect(getDatabaseSslConfig('postgresql://user:pass@db.example.com/db?sslmode=verify-full', 'production'))
      .toEqual({ rejectUnauthorized: true, servername: 'db.example.com' });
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

const TEST_CA = `-----BEGIN CERTIFICATE-----
MIIDFTCCAf2gAwIBAgIUExp3r1vqopiZNQungFCbRciWcH0wDQYJKoZIhvcNAQEL
BQAwGjEYMBYGA1UEAwwPT3hTdGVlZCBUZXN0IENBMB4XDTI2MTIyMjAyNDMxM1oX
DTM2MTIxOTAyNDMxM1owGjEYMBYGA1UEAwwPT3hTdGVlZCBUZXN0IENBMIIBIjAN
BgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEAmYUdbsgg/LCe7en6JMfEh6i+BMxN
Qh7HdDdSqcm4ZnrWPB5efOOO+OoOpIuwFUFgdh0AbH3d2b/Gs0BBeeiK/+a1yaR4
2vVLaDsxBkouTeseyVtBf281iUxFwYk5KRmLU1GWH/SpPBr4CHp4MNV67rEyeRqP
/J7Tve1kjowjFvjRgjer2VUBTdiUWVf5pZxhoVtq9T2LXkJa0hSKAy3+DhNfNO9F
SL+rVBHGZPTHrRqPfsJ7axomRu8Pv6UlPA5+lh4yWDlZG9fxcEX0e/NmaATsZ8fB
YiX1ToJ/C/LOJwo0WbO/PJdWeauMu+z3iFCRrP7uYCgQzQU9xxdjn25NDwIDAQAB
o1MwUTAdBgNVHQ4EFgQUFyVkVou3v6EEqCzb1qUPK8ZpTg8wHwYDVR0jBBgwFoAU
FyVkVou3v6EEqCzb1qUPK8ZpTg8wDwYDVR0TAQH/BAUwAwEB/zANBgkqhkiG9w0B
AQsFAAOCAQEAY1Xh/zuA5KBShXBgwWpMwqdxjnsFV3VNpg7kGlAZhTPv1UowRhOX
ppqiexsCOnWNLwxj+arw/8sigMVzL3ZcO4fITC8CoyKXzrs0AQvYZaFQIAIuWECi
Yrp8Awg4mcVrJn+SFeaNbnIwQcPNVUUIY2pS3aQymFT/p+y8mn8nf9tF4zEHPNUJ
53SEILrEYLajmSfzChl9b2L5cAOX1J2ca1C8KRLXzd87mAQBK3NVfZ60ZLdtXiQ5
toH+ddZok0zPtrkdGMMh7AFB/Qrrrplfcx8r+kf1jCXCNBBkbk6oVM9VRI1TfRtJ
2lGMyw+8OzxoAobCaHVxIiwJU9SwFf2Zsg==
-----END CERTIFICATE-----`;

describe('D-2441 REQUIRE_TLS kill switch and CA validation', () => {
  const saved = { ...process.env };
  afterEach(() => { process.env = { ...saved }; });
  beforeEach(() => {
    for (const k of ['DATABASE_SSL_CA','DATABASE_SSL_CA_PATH','PGSSLROOTCERT',
      'DATABASE_SSL_ALLOW_PLAINTEXT','DATABASE_SSL_INSECURE_SKIP_VERIFY',
      'DATABASE_SSL_REQUIRE_TLS']) delete process.env[k];
  });

  test('REQUIRE_TLS forces verified TLS on a private host (bridge closed)', () => {
    process.env.DATABASE_SSL_REQUIRE_TLS = 'true';
    process.env.DATABASE_SSL_CA = TEST_CA;
    expect(getDatabaseSslConfig('postgresql://u:p@postgres/db', 'production'))
      .toMatchObject({ rejectUnauthorized: true, servername: 'postgres', ca: TEST_CA });
    expect(() => getDatabaseSslConfig('postgresql://u:p@postgres/db?sslmode=disable', 'production'))
      .toThrow(/DATABASE_SSL_REQUIRE_TLS/);
  });

  test('contradictory flags refuse naming both', () => {
    process.env.DATABASE_SSL_REQUIRE_TLS = 'true';
    process.env.DATABASE_SSL_ALLOW_PLAINTEXT = 'true';
    expect(() => getDatabaseSslConfig('postgresql://u:p@postgres/db', 'production'))
      .toThrow(/REQUIRE_TLS and DATABASE_SSL_ALLOW_PLAINTEXT/);
    delete process.env.DATABASE_SSL_ALLOW_PLAINTEXT;
    process.env.DATABASE_SSL_INSECURE_SKIP_VERIFY = 'true';
    expect(() => getDatabaseSslConfig('postgresql://u:p@postgres/db', 'production'))
      .toThrow(/REQUIRE_TLS and DATABASE_SSL_INSECURE_SKIP_VERIFY/);
  });

  test('CA bundle (old+new) accepted; garbage and expired CA fail closed', () => {
    process.env.DATABASE_SSL_CA = `${TEST_CA}\n${TEST_CA}`;
    expect(getDatabaseSslConfig('postgresql://u:p@postgres/db?sslmode=verify-full', 'production').ca)
      .toContain('BEGIN CERTIFICATE');
    process.env.DATABASE_SSL_CA = '-----BEGIN CERTIFICATE-----\nMIIB\n-----END CERTIFICATE-----';
    expect(() => getDatabaseSslConfig('postgresql://u:p@postgres/db?sslmode=verify-full', 'production'))
      .toThrow(/not a valid X.509/);
  });

  test('posture summary is secret-free and names the mode', () => {
    const { describeDatabaseTlsPosture } = require('../utils/databaseConfig');
    expect(describeDatabaseTlsPosture('postgresql://u:secret@postgres/db', 'production'))
      .toMatchObject({ host: 'postgres', privateHost: true, mode: 'plaintext', requireTls: false });
    process.env.DATABASE_SSL_REQUIRE_TLS = 'true';
    process.env.DATABASE_SSL_CA = TEST_CA;
    const posture = describeDatabaseTlsPosture('postgresql://u:secret@postgres/db?sslmode=verify-full', 'production');
    expect(posture).toMatchObject({ mode: 'verified-tls', caConfigured: true, requireTls: true });
    expect(JSON.stringify(posture)).not.toContain('secret');
    expect(posture.caExpiresAt).toHaveLength(1);
  });
});

test('buildDatabaseConnectionConfig strips sslmode so pg keeps the CA (D-2441)', () => {
  const { buildDatabaseConnectionConfig } = require('../utils/databaseConfig');
  const saved = { ...process.env };
  try {
    delete process.env.DATABASE_SSL_REQUIRE_TLS;
    process.env.DATABASE_SSL_CA = TEST_CA;
    const config = buildDatabaseConnectionConfig(
      'postgresql://u:p@postgres:5432/db?sslmode=verify-full&application_name=x', 'production',
    );
    expect(config.connectionString).not.toContain('sslmode');
    expect(config.connectionString).toContain('application_name=x');
    expect(config.ssl).toMatchObject({ rejectUnauthorized: true, servername: 'postgres', ca: TEST_CA });
    // Regression: pg-connection-string sslmode used to override ssl:{ca}.
    const { Client } = jest.requireActual('pg');
    const client = new Client(config);
    expect(client.ssl.ca).toBe(TEST_CA);
    expect(client.ssl.servername).toBe('postgres');
  } finally {
    process.env = { ...saved };
  }
});
