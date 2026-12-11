'use strict';

/**
 * G19R2-B2 / G19R2-B6: API-key grace windows live on the credential
 * inventory rows (every superseded key keeps its promised 24 hours,
 * even after a second regeneration overwrote the single config slot),
 * and a config-matched key with no inventory row fails closed.
 */

const crypto = require('crypto');
const { mockQuery, resetMocks } = require('./setup');
const { authenticateApiKey, hashApiKey } = require('../middleware/apiKeyAuth');

const KEY = `oxs_live_${'a'.repeat(48)}`;
const OTHER_HASH = hashApiKey(`oxs_live_${'b'.repeat(48)}`);
const PREVIOUS_HASH = hashApiKey(`oxs_live_${'c'.repeat(48)}`);
const HOUR = 60 * 60 * 1000;

function inventoryRow(overrides = {}) {
  return {
    id: '11111111-1111-4111-8111-111111111111',
    business_id: 12,
    credential_type: 'business_api_key',
    key_hash: hashApiKey(KEY),
    key_last4: KEY.slice(-4),
    status: 'active',
    expires_at: null,
    ...overrides,
  };
}

function configRow(config) {
  return { business_id: 12, config_json: config };
}

async function runAuth() {
  const req = { headers: { authorization: `Bearer ${KEY}` } };
  const res = {
    statusCode: null,
    body: null,
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; },
  };
  const next = jest.fn();
  await authenticateApiKey(req, res, next);
  return { req, res, next };
}

beforeEach(() => {
  resetMocks();
});

describe('apiKeyAuth grace + inventory (G19R2-B2/B6)', () => {
  test('older grace key still authenticates after a second regeneration overwrote the config slot', async () => {
    // Config now holds a newer current key and a newer previous slot;
    // the presented key survives only as an inventory grace row.
    mockQuery
      .mockResolvedValueOnce({ rows: [inventoryRow({ expires_at: new Date(Date.now() + 12 * HOUR) })] })
      .mockResolvedValueOnce({
        rows: [configRow({
          api_key_hash: OTHER_HASH,
          api_key_last4: 'bbbb',
          previous_api_key_hash: PREVIOUS_HASH,
          previous_api_key_last4: 'cccc',
          previous_api_key_expires_at: new Date(Date.now() + 23 * HOUR).toISOString(),
        })],
      });

    const { req, res, next } = await runAuth();

    expect(res.statusCode).toBeNull();
    expect(next).toHaveBeenCalledWith();
    expect(req.apiKey.businessId).toBe(12);
    expect(req.apiKey.isGraceKey).toBe(true);
    expect(req.apiKey.keyId).toBe('11111111-1111-4111-8111-111111111111');
  });

  test('current key with an inventory row authenticates as non-grace', async () => {
    mockQuery
      .mockResolvedValueOnce({ rows: [inventoryRow()] })
      .mockResolvedValueOnce({
        rows: [configRow({ api_key_hash: hashApiKey(KEY), api_key_last4: KEY.slice(-4) })],
      });

    const { req, next } = await runAuth();

    expect(next).toHaveBeenCalledWith();
    expect(req.apiKey.isGraceKey).toBe(false);
    expect(req.apiKey.keyId).toBeTruthy();
  });

  test('config-matched key with no inventory row fails closed (G19R2-B6)', async () => {
    mockQuery
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({
        rows: [configRow({ api_key_hash: hashApiKey(KEY), api_key_last4: KEY.slice(-4) })],
      });

    const { req, res, next } = await runAuth();

    expect(res.statusCode).toBe(401);
    expect(res.body.code).toBe('invalid_api_key');
    expect(JSON.stringify(res.body)).not.toContain('12');
    expect(next).not.toHaveBeenCalled();
    expect(req.apiKey).toBeUndefined();
  });

  test('revoked inventory row refuses even a current config match', async () => {
    mockQuery
      .mockResolvedValueOnce({ rows: [inventoryRow({ status: 'revoked' })] })
      .mockResolvedValueOnce({
        rows: [configRow({ api_key_hash: hashApiKey(KEY), api_key_last4: KEY.slice(-4) })],
      });

    const { res, next } = await runAuth();

    expect(res.statusCode).toBe(401);
    expect(next).not.toHaveBeenCalled();
  });

  test('expired grace inventory row refuses after its deadline', async () => {
    mockQuery
      .mockResolvedValueOnce({ rows: [inventoryRow({ expires_at: new Date(Date.now() - HOUR) })] })
      .mockResolvedValueOnce({
        rows: [configRow({
          api_key_hash: OTHER_HASH,
          previous_api_key_hash: hashApiKey(KEY),
          previous_api_key_expires_at: new Date(Date.now() - HOUR).toISOString(),
        })],
      });

    const { res, next } = await runAuth();

    expect(res.statusCode).toBe(401);
    expect(next).not.toHaveBeenCalled();
  });

  test('superseded key with no grace deadline refuses instead of living forever', async () => {
    mockQuery
      .mockResolvedValueOnce({ rows: [inventoryRow({ expires_at: null })] })
      .mockResolvedValueOnce({
        rows: [configRow({ api_key_hash: OTHER_HASH, previous_api_key_hash: PREVIOUS_HASH })],
      });

    const { res, next } = await runAuth();

    expect(res.statusCode).toBe(401);
    expect(next).not.toHaveBeenCalled();
  });

  test('inventory row bound to another business refuses', async () => {
    mockQuery
      .mockResolvedValueOnce({ rows: [inventoryRow({ business_id: 99 })] })
      .mockResolvedValueOnce({
        rows: [configRow({ api_key_hash: hashApiKey(KEY), api_key_last4: KEY.slice(-4) })],
      });

    const { res, next } = await runAuth();

    expect(res.statusCode).toBe(401);
    expect(next).not.toHaveBeenCalled();
  });

  test('hash helper matches sha256 of the presented key', () => {
    expect(hashApiKey(KEY)).toBe(crypto.createHash('sha256').update(KEY).digest('hex'));
  });
});
