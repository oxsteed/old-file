'use strict';

/**
 * Control-state slice 2 (D-1237/D-1239/D-1240): identity gate, Didit
 * summary and email-age flag against the real database.
 *   - the registry gate denies a granted invite-only feature without
 *     Didit, allows it with a fresh verified Didit, denies it stale;
 *   - the admin summary endpoint returns only the allowed fields;
 *   - the email-age flag reads our own first-seen date (users + invites)
 *     and never blocks.
 *
 * Skips unless ACCESS_TEST_DATABASE_URL is a loopback disposable database
 * (credit_statement_test or pa_tN) that has been migrated.
 */

process.env.OTP_HMAC_SECRET = process.env.OTP_HMAC_SECRET || 'slice2-test-secret-please-change';

jest.unmock('pg');

const crypto = require('crypto');

const RAW_URL = process.env.ACCESS_TEST_DATABASE_URL || '';
function isDisposableDb(value) {
  try {
    const url = new URL(value);
    return ['postgres:', 'postgresql:'].includes(url.protocol)
      && ['127.0.0.1', 'localhost', '::1', '[::1]'].includes(url.hostname)
      && /^\/(credit_statement_test|pa_t\d+)$/.test(url.pathname);
  } catch { return false; }
}
if (RAW_URL && !isDisposableDb(RAW_URL)) throw new Error('Slice 2 DB tests require a loopback disposable database');
const CAN_RUN_DB = isDisposableDb(RAW_URL);
const ddescribe = CAN_RUN_DB ? describe : describe.skip;

if (CAN_RUN_DB) {
  process.env.DATABASE_URL = RAW_URL;
  process.env.LOG_LEVEL = 'error';
}

jest.mock('../utils/email', () => ({
  sendEmail: jest.fn(async () => ({ success: true })),
  sendOTPEmail: jest.fn(async () => ({ success: true })),
}));

jest.setTimeout(120000);

const emailFor = (label) => `slice2-${label}-${crypto.randomUUID()}@example.invalid`;

function stubRes() {
  const res = {};
  res.status = jest.fn().mockReturnValue(res);
  res.json = jest.fn().mockReturnValue(res);
  res.set = jest.fn().mockReturnValue(res);
  return res;
}

ddescribe('control-state slice 2 identity gate (real database)', () => {
  let pool;
  let registry;
  let identitySummary;
  let accessControlController;

  async function newUser(label, { diditStatus = 'pending', diditVerifiedAt = null, hash = null } = {}) {
    const id = crypto.randomUUID();
    const email = emailFor(label);
    await pool.query(
      `INSERT INTO users (id, email, password_hash, first_name, last_name, role, email_verified, is_active,
                          didit_status, didit_verified_at, didit_identity_hash)
       VALUES ($1, $2, 'x', $3, 'Fixture', 'customer', TRUE, TRUE, $4, $5, $6)`,
      [id, email, label, diditStatus, diditVerifiedAt, hash],
    );
    return { id, email };
  }

  async function grantFeature(userId, featureKey = 'franchise') {
    await pool.query(
      `INSERT INTO platform_feature_grants (feature_key, user_id, source)
       VALUES ($1, $2, 'invite') ON CONFLICT DO NOTHING`,
      [featureKey, userId],
    );
  }

  beforeAll(async () => {
    pool = require('../db');
    registry = require('../services/access/featureRegistry');
    identitySummary = require('../services/access/identitySummary');
    accessControlController = require('../controllers/accessControlController');
    delete process.env.FRANCHISE_ENABLED;
  });

  beforeEach(() => { jest.clearAllMocks(); registry._resetForTests(); });

  test('grant alone does not open an invite-only feature; fresh Didit does; stale Didit does not', async () => {
    const user = await newUser('gate');
    await grantFeature(user.id);
    const asUser = { id: user.id, role: 'customer' };

    expect(await registry.resolveAccess('franchise', asUser)).toMatchObject({
      allowed: false, reason: 'identity_verification_required',
    });

    await pool.query(
      `UPDATE users SET didit_status = 'verified', didit_verified_at = NOW() WHERE id = $1`,
      [user.id],
    );
    registry._resetForTests();
    expect(await registry.resolveAccess('franchise', asUser)).toMatchObject({
      allowed: true, reason: 'ok', audience: 'invited',
    });

    await pool.query(
      `UPDATE users SET didit_verified_at = '2020-01-01T00:00:00.000Z' WHERE id = $1`,
      [user.id],
    );
    registry._resetForTests();
    expect(await registry.resolveAccess('franchise', asUser)).toMatchObject({
      allowed: false, reason: 'identity_verification_stale',
    });
  });

  test('admin summary returns only allowed fields, with name match and freshness', async () => {
    const user = await newUser('summary', {
      diditStatus: 'verified',
      diditVerifiedAt: new Date().toISOString(),
      // Unique per run: the users table has a unique index on the hash.
      hash: crypto.createHash('sha256').update(`doc-123:1990-01-01:${crypto.randomUUID()}`).digest('hex'),
    });
    await pool.query(
      `INSERT INTO identity_verifications (user_id, status, verified_name, document_type, didit_session_id)
       VALUES ($1, 'verified', $2, 'passport', $3)`,
      [user.id, 'summary Fixture', crypto.randomUUID()],
    );

    const summary = await identitySummary.getDiditSummary(pool, user.id);
    expect(summary).toMatchObject({
      userId: user.id,
      status: 'verified',
      freshness: 'fresh',
      nameMatchesAccount: true,
      documentType: 'passport',
      warnings: 'not_available',
      duplicate: false,
    });
    const keys = Object.keys(summary);
    for (const forbidden of ['document_number', 'national_id', 'address', 'payload', 'verified_name', 'didit_identity_hash']) {
      expect(keys).not.toContain(forbidden);
    }

    // The admin endpoint serves the same shape, plus the email-age flag.
    const req = { params: { userId: user.id }, user: { id: user.id, role: 'super_admin' } };
    const res = stubRes();
    await accessControlController.getIdentitySummary(req, res);
    expect(res.status).not.toHaveBeenCalledWith(404);
    const body = res.json.mock.calls[0][0];
    expect(body.didit).toMatchObject({ userId: user.id, status: 'verified', freshness: 'fresh' });
    expect(body.emailAge).toMatchObject({ email: user.email, breach: 'not_available', disposable: 'not_available' });
    expect(JSON.stringify(body)).not.toMatch(/document_number|national_id|didit_identity_hash/i);

    const missing = stubRes();
    await accessControlController.getIdentitySummary(
      { params: { userId: crypto.randomUUID() }, user: { id: user.id } },
      missing,
    );
    expect(missing.status).toHaveBeenCalledWith(404);
  });

  test('email-age flag reads the earliest in-house record and never blocks', async () => {
    const user = await newUser('emailage', {
      diditStatus: 'verified',
      diditVerifiedAt: new Date().toISOString(),
    });
    // An invite addressed to this email predates the account by years.
    await pool.query(
      `INSERT INTO platform_feature_invites (feature_key, email, code_hash, status, expires_at, created_by, created_at)
       VALUES ('templates', $1, $2, 'sent', NOW() + interval '14 days', $3, '2021-03-15T00:00:00.000Z')`,
      [user.email, crypto.createHash('sha256').update(user.email).digest('hex'), user.id],
    );
    const flag = await identitySummary.getEmailAgeFlag(pool, user.email, {
      whoisLookup: async () => new Date('2020-06-01T00:00:00.000Z'),
    });
    expect(new Date(flag.firstSeenAt).toISOString()).toBe('2021-03-15T00:00:00.000Z');
    expect(flag.firstSeenDaysAgo).toBeGreaterThan(1000);
    expect(flag.breach).toBe('not_available');
    expect(flag.disposable).toBe('not_available');
    expect(typeof flag.domainAgeDays).toBe('number');

    // And the gate still allows this user: the flag is informational only.
    await grantFeature(user.id);
    registry._resetForTests();
    expect(await registry.resolveAccess('franchise', { id: user.id, role: 'customer' }))
      .toMatchObject({ allowed: true, audience: 'invited' });
  });
});
