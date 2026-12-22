'use strict';

/**
 * Regression tests for deep security review 2026-12-21 (H-1, M-*, L-5, L-6).
 */

const { isSignupPasswordValid } = require('../utils/signupValidation');
const { getDatabaseSslConfig } = require('../utils/databaseConfig');
const { malwareScanRequired } = require('../services/fileScanService');
const { serializeDelivery } = require('../services/businessWebhookDispatcher');
const sync = require('../services/businessProductMarketplaceSync');

jest.mock('../db', () => ({ query: jest.fn() }));
const pool = require('../db');

describe('M-4 account password policy', () => {
  test('rejects passwords with only lowercase letters', () => {
    expect(isSignupPasswordValid('password')).toBe(false);
  });
  test('accepts passwords with two character classes', () => {
    expect(isSignupPasswordValid('Password1')).toBe(true);
  });
});

describe('L-8 database TLS defaults', () => {
  const saved = { ...process.env };

  afterEach(() => {
    process.env = { ...saved };
  });

  test('production enables certificate verification by default', () => {
    process.env.NODE_ENV = 'production';
    process.env.DATABASE_URL = 'postgresql://u:p@db.example.com:5432/app';
    delete process.env.DATABASE_SSL_INSECURE_SKIP_VERIFY;
    expect(getDatabaseSslConfig()).toMatchObject({ rejectUnauthorized: true });
  });

  test('allows legacy providers with explicit opt-out', () => {
    process.env.NODE_ENV = 'production';
    process.env.DATABASE_URL = 'postgresql://u:p@db.example.com:5432/app';
    process.env.DATABASE_SSL_INSECURE_SKIP_VERIFY = 'true';
    expect(getDatabaseSslConfig()).toMatchObject({ rejectUnauthorized: false });
  });
});

describe('L-3 production malware scan default', () => {
  const saved = { ...process.env };

  afterEach(() => {
    process.env = { ...saved };
  });

  test('requires scanner in production unless FILE_SCAN_ALLOW_SKIP', () => {
    process.env.NODE_ENV = 'production';
    delete process.env.FILE_SCAN_REQUIRE_MALWARE;
    delete process.env.FILE_SCAN_ALLOW_SKIP;
    expect(malwareScanRequired()).toBe(true);
  });
});

describe('M-2 delivery response_body redaction', () => {
  test('drops response body for SSRF-blocked deliveries', () => {
    const row = serializeDelivery({
      id: 'd1',
      attempt_number: 1,
      error_message: 'blocked by safety check: non_public_ip',
      response_body: 'secret internal html',
      next_retry_at: null,
    });
    expect(row.response_body).toBeNull();
  });
});

describe('M-6 business product business scoping', () => {
  test('unpublish refuses when product is not in the business', async () => {
    pool.query.mockResolvedValueOnce({ rows: [] });
    await expect(
      sync.unpublishBusinessProduct('00000000-0000-0000-0000-000000000001', { businessId: 99 }),
    ).rejects.toThrow(/not found/);
  });
});
describe('supersede blockers: scanner precedence and 503 (D-2425/D-2420)', () => {
  const saved = { ...process.env };
  afterEach(() => { process.env = { ...saved }; });

  test('FILE_SCAN_ALLOW_SKIP wins over the Compose REQUIRE default', () => {
    process.env.NODE_ENV = 'production';
    process.env.FILE_SCAN_REQUIRE_MALWARE = 'true';
    process.env.FILE_SCAN_ALLOW_SKIP = 'true';
    expect(malwareScanRequired()).toBe(false);
  });

  test('unreachable scanner is malware_scan_unavailable (503), not a verdict', async () => {
    const { assertBufferScanClean } = require('../services/fileScanService');
    process.env.CLAMAV_HOST = '127.0.0.1';
    process.env.CLAMAV_PORT = '1';
    process.env.CLAMAV_TIMEOUT_MS = '1000';
    await expect(assertBufferScanClean(Buffer.from('hello')))
      .rejects.toMatchObject({ code: 'malware_scan_unavailable', status: 503 });
  });
});

describe('supersede blockers: DB TLS no silent plaintext (D-2430/D-2439)', () => {
  const saved = { ...process.env };
  afterEach(() => { process.env = { ...saved }; });

  test('sslmode=disable in production throws without the named opt-out', () => {
    delete process.env.DATABASE_SSL_ALLOW_PLAINTEXT;
    delete process.env.DATABASE_SSL_REQUIRE_TLS;
    expect(() => getDatabaseSslConfig('postgresql://u:p@db.example.com/db?sslmode=disable', 'production'))
      .toThrow(/DATABASE_SSL_ALLOW_PLAINTEXT/);
    process.env.DATABASE_SSL_ALLOW_PLAINTEXT = 'true';
    expect(getDatabaseSslConfig('postgresql://u:p@db.example.com/db?sslmode=disable', 'production')).toBe(false);
  });

  test('skip-verify cannot downgrade sslmode=verify-full', () => {
    process.env.DATABASE_SSL_INSECURE_SKIP_VERIFY = 'true';
    delete process.env.DATABASE_SSL_CA;
    delete process.env.PGSSLROOTCERT;
    delete process.env.DATABASE_SSL_CA_PATH;
    expect(getDatabaseSslConfig('postgresql://u:p@h/db?sslmode=verify-full', 'production'))
      .toEqual({ rejectUnauthorized: true, servername: 'h' });
  });

  test('inline CA is used and a non-PEM CA fails closed', () => {
    delete process.env.DATABASE_SSL_INSECURE_SKIP_VERIFY;
    process.env.DATABASE_SSL_CA = `-----BEGIN CERTIFICATE-----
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
    expect(getDatabaseSslConfig('postgresql://u:p@h/db', 'production').ca)
      .toContain('BEGIN CERTIFICATE');
    process.env.DATABASE_SSL_CA = 'not-a-pem';
    expect(() => getDatabaseSslConfig('postgresql://u:p@h/db', 'production'))
      .toThrow(/PEM/);
  });
});

describe('supersede blockers: webhook IP normalization and headers (D-2419)', () => {
  const {
    isPublicIp, sanitizeWebhookHeaders, postWebhookWithPinnedIps,
  } = require('../utils/webhookUrlSafety');

  test.each([
    '::ffff:127.0.0.1', '::ffff:7f00:1', '::ffff:0:7f00:1',
    '64:ff9b::a9fe:a9fe', '64:ff9b:1::1', '2001::1', '2002:7f00:1::1',
    '0.0.0.1', '192.0.0.170', '100::1', 'fec0::1', '10.0.0.1',
  ])('denies non-public %s', (ip) => {
    expect(isPublicIp(ip)).toBe(false);
  });

  test.each(['93.184.216.34', '2606:4700:4700::1111'])('allows public %s', (ip) => {
    expect(isPublicIp(ip)).toBe(true);
  });

  test('strips Host and framing headers case-insensitively', () => {
    expect(sanitizeWebhookHeaders({
      Host: 'internal', 'content-length': '1', 'Transfer-Encoding': 'chunked',
      Connection: 'close', 'X-OxSteed-Event': 'review.received',
    })).toEqual({ 'X-OxSteed-Event': 'review.received' });
  });

  test('refuses non-HTTPS, non-public pins, and oversized payloads', async () => {
    await expect(postWebhookWithPinnedIps('http://hooks.example.test/', {
      headers: {}, body: '{}', ips: ['93.184.216.34'],
    })).rejects.toThrow(/https/);
    await expect(postWebhookWithPinnedIps('https://hooks.example.test/', {
      headers: {}, body: '{}', ips: ['127.0.0.1'],
    })).rejects.toThrow(/non_public_ip/);
    await expect(postWebhookWithPinnedIps('https://hooks.example.test/', {
      headers: {}, body: 'x'.repeat(1024 * 1024 + 1), ips: ['93.184.216.34'],
    })).rejects.toThrow(/too_large/);
  });
});

describe('supersede blockers: A/B ownership L-9 (D-2433)', () => {
  const ABTestController = require('../controllers/ABTestController');
  const resDouble = () => {
    const res = { statusCode: 200, body: null };
    res.status = (code) => { res.statusCode = code; return res; };
    res.json = (body) => { res.body = body; return res; };
    return res;
  };

  test('assignment to another helper\'s test is 404 and inserts nothing', async () => {
    pool.query.mockReset();
    pool.query.mockResolvedValueOnce({ rows: [] }); // ownership lookup
    const res = resDouble();
    await ABTestController.recordAssignment(
      { params: { test_id: 't-other' }, body: { variant_id: 'v1' }, user: { id: 'me' } },
      res,
    );
    expect(res.statusCode).toBe(404);
    expect(pool.query).toHaveBeenCalledTimes(1);
  });

  test('body test_id disagreeing with the URL is refused', async () => {
    pool.query.mockReset();
    const res = resDouble();
    await ABTestController.recordAssignment(
      { params: { test_id: 't-mine' }, body: { test_id: 't-other', variant_id: 'v1' }, user: { id: 'me' } },
      res,
    );
    expect(res.statusCode).toBe(400);
    expect(pool.query).not.toHaveBeenCalled();
  });

  test('event on another helper\'s assignment is 404', async () => {
    pool.query.mockReset();
    pool.query
      .mockResolvedValueOnce({ rows: [] }) // owner-scoped update
      .mockResolvedValueOnce({ rows: [] }); // owner-scoped existence check
    const res = resDouble();
    await ABTestController.recordEvent(
      { params: { assignment_id: 'a-other' }, body: { event_type: 'converted', revenue_cents: 500 }, user: { id: 'me' } },
      res,
    );
    expect(res.statusCode).toBe(404);
    const updateSql = pool.query.mock.calls[0][0];
    expect(updateSql).toMatch(/t\.helper_id = \$2/);
    expect(updateSql).toMatch(/converted_at IS NULL/);
  });
});

describe('supersede blockers: product delete cross-scope (D-2423)', () => {
  test('delete of another business\'s product 404s before unpublish', async () => {
    jest.resetModules();
    jest.doMock('../db', () => ({ query: jest.fn().mockResolvedValue({ rows: [] }) }));
    const unpublish = jest.fn();
    jest.doMock('../services/businessProductMarketplaceSync', () => ({
      unpublishBusinessProduct: unpublish,
      publishBusinessProduct: jest.fn(),
      syncStock: jest.fn(),
    }));
    const ctrl = require('../controllers/businessProductsController');
    const next = jest.fn();
    await ctrl.deleteProduct(
      { params: { businessId: 1, productId: 'p-other' } },
      { json: jest.fn() },
      next,
    );
    expect(next).toHaveBeenCalledWith(expect.objectContaining({ status: 404 }));
    expect(unpublish).not.toHaveBeenCalled();
    jest.dontMock('../db');
    jest.dontMock('../services/businessProductMarketplaceSync');
  });
});
