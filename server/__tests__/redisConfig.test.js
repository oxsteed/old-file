'use strict';

const { getRedisTlsOptions, describeRedisTlsPosture } = require('../utils/redisConfig');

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

describe('Redis TLS posture (D-2441)', () => {
  const saved = { ...process.env };
  afterEach(() => { process.env = { ...saved }; });
  beforeEach(() => {
    for (const k of ['REDIS_SSL_CA', 'REDIS_SSL_CA_PATH', 'REDIS_ALLOW_PLAINTEXT',
      'REDIS_SSL_INSECURE_SKIP_VERIFY', 'REDIS_SSL_REQUIRE_TLS']) delete process.env[k];
  });

  test('private redis:// is the bridge; public redis:// in production refuses', () => {
    expect(getRedisTlsOptions('redis://redis:6379/0', 'production')).toEqual({});
    expect(() => getRedisTlsOptions('redis://cache.example.com:6379/0', 'production'))
      .toThrow(/REDIS_ALLOW_PLAINTEXT/);
    process.env.REDIS_ALLOW_PLAINTEXT = 'true';
    expect(getRedisTlsOptions('redis://cache.example.com:6379/0', 'production')).toEqual({});
  });

  test('rediss:// verifies with CA and pinned servername', () => {
    process.env.REDIS_SSL_CA = TEST_CA;
    expect(getRedisTlsOptions('rediss://redis:6380/0', 'production'))
      .toEqual({ tls: { rejectUnauthorized: true, servername: 'redis', ca: TEST_CA } });
    process.env.REDIS_SSL_CA = 'not-a-pem';
    expect(() => getRedisTlsOptions('rediss://redis:6380/0', 'production')).toThrow(/PEM/);
  });

  test('REQUIRE_TLS closes the bridge and rejects contradictory flags', () => {
    process.env.REDIS_SSL_REQUIRE_TLS = 'true';
    expect(() => getRedisTlsOptions('redis://redis:6379/0', 'production'))
      .toThrow(/REDIS_SSL_REQUIRE_TLS/);
    process.env.REDIS_SSL_INSECURE_SKIP_VERIFY = 'true';
    expect(() => getRedisTlsOptions('rediss://redis:6380/0', 'production'))
      .toThrow(/REQUIRE_TLS and REDIS_SSL_INSECURE_SKIP_VERIFY/);
  });

  test('posture summary is secret-free', () => {
    const posture = describeRedisTlsPosture('redis://:secret@redis:6379/0', 'production');
    expect(posture).toMatchObject({ configured: true, mode: 'plaintext', privateHost: true });
    expect(JSON.stringify(posture)).not.toContain('secret');
    expect(describeRedisTlsPosture('', 'production')).toEqual({ configured: false, mode: 'unconfigured' });
  });
});
