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
    expect(getDatabaseSslConfig()).toEqual({ rejectUnauthorized: true });
  });

  test('allows legacy providers with explicit opt-out', () => {
    process.env.NODE_ENV = 'production';
    process.env.DATABASE_URL = 'postgresql://u:p@db.example.com:5432/app';
    process.env.DATABASE_SSL_INSECURE_SKIP_VERIFY = 'true';
    expect(getDatabaseSslConfig()).toEqual({ rejectUnauthorized: false });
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