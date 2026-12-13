'use strict';

// G14-A6 (D-2095): a minted evidence download link never outlives the
// auditor grant that authorized it.
// SWEEP14C-1 (D-2096): bare account-details/limits calls derive the
// currency from the existing wallet (then verified country in the
// controller) and fail closed when none is known; never USD by default.

const crypto = require('crypto');
const express = require('express');
const request = require('supertest');
const { mockQuery, resetMocks } = require('./setup');
const { errorHandler } = require('../middleware/errorHandler');

const controller = require('../controllers/oxsteedCreditController');
const credit = require('../services/oxsteedCreditService');
const artifacts = require('../services/statementArtifactService');

const CUSTOMER_ID = '11111111-1111-4111-8111-111111111111';
const ARTIFACT_ID = '22222222-2222-4222-8222-222222222222';

beforeEach(() => {
  resetMocks();
  process.env.STATEMENT_ARTIFACT_BUCKET = 'statement-test-bucket';
});

function createApp() {
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    req.user = { id: CUSTOMER_ID, role: 'customer' };
    next();
  });
  app.get('/limits', controller.getMyCreditLimits);
  app.get('/account-details', controller.getMyAccountDetails);
  app.use(errorHandler);
  return app;
}

const walletRow = (currency, balance, createdAt = '2026-01-01T00:00:00.000Z') => ({
  id: 7,
  account_type: 'customer_wallet',
  customer_id: CUSTOMER_ID,
  partner_id: null,
  currency_code: currency,
  balance_cents: balance,
  reserved_cents: 0,
  status: 'active',
  account_number: '8000000008',
  created_at: createdAt,
});

// Route every query by shape. `wallets` is what the account list returns.
function mockDb({ wallets = [] } = {}) {
  mockQuery.mockImplementation(async (sql, params = []) => {
    const text = String(sql);
    if (text.includes('ORDER BY currency_code ASC')) return { rows: wallets, rowCount: wallets.length };
    if (text.includes('FROM oxsteed_credit_accounts a')) {
      const rows = wallets.filter((w) => w.currency_code === params[1]);
      return { rows, rowCount: rows.length };
    }
    if (text.includes('purchase_usage')) {
      return { rows: [{ resets_at: null, spend_count: 0, spend_cents: '0', transfer_count: 0, transfer_cents: '0' }], rowCount: 1 };
    }
    if (text.includes('SELECT id, account_number')) {
      const rows = wallets.filter((w) => w.currency_code === params[1])
        .map((w) => ({ id: w.id, account_number: w.account_number }));
      return { rows, rowCount: rows.length };
    }
    if (text.includes('oxsteed_credit_member_codes')) return { rows: [{ member_code: '12345678' }], rowCount: 1 };
    if (text.includes('account_number')) return { rows: [{ account_number: '8000000008' }], rowCount: 1 };
    if (text.includes('member_code')) return { rows: [{ member_code: '12345678' }], rowCount: 1 };
    if (text.includes('FROM users')) return { rows: [{ id: CUSTOMER_ID, role: 'customer', first_name: 'A', last_name: 'B' }], rowCount: 1 };
    return { rows: [], rowCount: 0 };
  });
}

describe('SWEEP14C-1 (D-2096) bare currency derivation', () => {
  test('limits with no currency derive from the funded-first non-USD wallet', async () => {
    mockDb({ wallets: [walletRow('EUR', 100), walletRow('HTG', 5000)] });
    const response = await request(createApp()).get('/limits');
    expect(response.status).toBe(200);
    expect(response.body.limits.currencyCode).toBe('HTG');
    const summaryCall = mockQuery.mock.calls.find(([sql]) => String(sql).includes('purchase_usage'));
    expect(summaryCall[1]).toEqual([CUSTOMER_ID, 'HTG']);
  });

  test('account-details with no currency derive from the existing non-USD wallet', async () => {
    mockDb({ wallets: [walletRow('HTG', 5000)] });
    const response = await request(createApp()).get('/account-details');
    expect(response.status).toBe(200);
    expect(response.body.details.currencyCode).toBe('HTG');
  });

  test('limits with no wallet and no known currency fail closed, not USD', async () => {
    mockDb({ wallets: [] });
    const response = await request(createApp()).get('/limits');
    expect(response.status).toBe(400);
    expect(response.body.code).toBe('credit_currency_required');
    expect(mockQuery.mock.calls.some(([sql]) => String(sql).includes('purchase_usage'))).toBe(false);
  });

  test('account-details with no wallet and no known currency fail closed, not USD', async () => {
    mockDb({ wallets: [] });
    const response = await request(createApp()).get('/account-details');
    expect(response.status).toBe(400);
    expect(response.body.code).toBe('credit_currency_required');
  });

  test('service layer also refuses a missing currency with no wallet', async () => {
    mockDb({ wallets: [] });
    await expect(credit.getCustomerCreditAccountDetails(CUSTOMER_ID, {}))
      .rejects.toMatchObject({ statusCode: 400, code: 'credit_currency_required' });
    await expect(credit.getCustomerCreditLimitSummary(CUSTOMER_ID))
      .rejects.toMatchObject({ statusCode: 400, code: 'credit_currency_required' });
  });

  test('equal balances resolve to the oldest wallet, not alphabetically or USD', async () => {
    mockDb({ wallets: [
      walletRow('EUR', 0, '2026-06-01T00:00:00.000Z'),
      walletRow('HTG', 0, '2026-01-01T00:00:00.000Z'),
      walletRow('USD', 0, '2026-03-01T00:00:00.000Z'),
    ] });
    const response = await request(createApp()).get('/limits');
    expect(response.status).toBe(200);
    expect(response.body.limits.currencyCode).toBe('HTG');
  });

  test('explicit currency still wins over the wallet currency', async () => {
    mockDb({ wallets: [walletRow('HTG', 5000)] });
    const response = await request(createApp()).get('/limits?currencyCode=EUR');
    expect(response.status).toBe(200);
    expect(response.body.limits.currencyCode).toBe('EUR');
  });
});

describe('G14-A6 (D-2095) signed URL grant cap', () => {
  const pdf = Buffer.from('%PDF-1.4 grant-cap-fixture');
  function fakeStorage() {
    return {
      getObjectStream: jest.fn(async () => [pdf]),
      getSignedDownloadUrl: jest.fn(async (key, ttl) => `https://signed.test/${key}?ttl=${ttl}`),
    };
  }
  function mockArtifact() {
    mockQuery.mockImplementation(async (sql) => {
      if (String(sql).includes('FROM statement_artifacts')) {
        return {
          rows: [{
            id: ARTIFACT_ID,
            snapshot_id: null,
            state: 'ready',
            object_key: 'statements/stmt/grant-cap.pdf',
            byte_length: pdf.length,
            sha256: crypto.createHash('sha256').update(pdf).digest('hex'),
            storage_bucket: 'statement-test-bucket',
          }],
          rowCount: 1,
        };
      }
      return { rows: [], rowCount: 0 };
    });
  }

  test('TTL is capped at the grant remaining life, below the 60s floor', async () => {
    mockArtifact();
    const storage = fakeStorage();
    const grantExpiresAt = new Date(Date.now() + 30_000);
    const signed = await artifacts.createSignedUrl({
      artifactId: ARTIFACT_ID, actor: { id: CUSTOMER_ID }, ttlSeconds: 3600,
      maxExpiresAt: grantExpiresAt, storage,
    });
    expect(signed.ttlSeconds).toBeLessThanOrEqual(30);
    expect(signed.ttlSeconds).toBeGreaterThan(0);
    expect(new Date(signed.expiresAt).getTime()).toBeLessThanOrEqual(grantExpiresAt.getTime());
    expect(storage.getSignedDownloadUrl).toHaveBeenCalledWith(
      'statements/stmt/grant-cap.pdf', signed.ttlSeconds);
  });

  test('a grant cap beyond the requested TTL leaves the TTL unchanged', async () => {
    mockArtifact();
    const signed = await artifacts.createSignedUrl({
      artifactId: ARTIFACT_ID, actor: { id: CUSTOMER_ID }, ttlSeconds: 300,
      maxExpiresAt: new Date(Date.now() + 3600_000), storage: fakeStorage(),
    });
    expect(signed.ttlSeconds).toBe(300);
  });

  test('an already-expired grant cap mints nothing', async () => {
    mockArtifact();
    const storage = fakeStorage();
    await expect(artifacts.createSignedUrl({
      artifactId: ARTIFACT_ID, actor: { id: CUSTOMER_ID }, ttlSeconds: 300,
      maxExpiresAt: new Date(Date.now() - 1000), storage,
    })).rejects.toMatchObject({ code: 'statement_signed_url_grant_expired' });
    expect(storage.getSignedDownloadUrl).not.toHaveBeenCalled();
  });

  test('no cap keeps the archive TTL behaviour', async () => {
    mockArtifact();
    const signed = await artifacts.createSignedUrl({
      artifactId: ARTIFACT_ID, actor: { id: CUSTOMER_ID }, ttlSeconds: 99999,
      storage: fakeStorage(),
    });
    expect(signed.ttlSeconds).toBe(3600);
  });
});
