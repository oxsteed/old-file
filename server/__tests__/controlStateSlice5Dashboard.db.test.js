'use strict';

/**
 * Control-state slice 5 (D-1275): the invite-request list carries
 * has_active_grant so the unified dashboard can tell a granted-but-
 * unverified requester apart from a first-time requester. A granted user
 * who files a request gets a pending row instead of granted (fail-closed);
 * the dashboard offers re-verification for such rows instead of another
 * invite. The flag is true only while an unrevoked grant exists for the
 * same feature and user, and false once that grant is revoked.
 *
 * Skips unless ACCESS_TEST_DATABASE_URL is a loopback disposable database
 * (credit_statement_test or pa_tN) that has been migrated.
 */

process.env.OTP_HMAC_SECRET = 'test-only-otp-secret-for-slice5';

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
if (RAW_URL && !isDisposableDb(RAW_URL)) throw new Error('Slice 5 DB tests require a loopback disposable database');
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

const emailFor = (label) => `slice5-${label}-${crypto.randomUUID()}@example.invalid`;

ddescribe('control-state slice 5 dashboard has_active_grant (real database)', () => {
  let pool;
  let registry;
  let service;

  async function newUser(label) {
    const id = crypto.randomUUID();
    const email = emailFor(label);
    await pool.query(
      `INSERT INTO users (id, email, password_hash, first_name, last_name, role, email_verified, is_active)
       VALUES ($1, $2, 'x', $3, 'Fixture', 'customer', TRUE, TRUE)`,
      [id, email, label],
    );
    return { id, email };
  }

  async function newRequest(userId, featureKey = 'franchise') {
    const { rows } = await pool.query(
      `INSERT INTO platform_feature_invite_requests (feature_key, user_id, note)
       VALUES ($1, $2, 'please let me in') RETURNING id`,
      [featureKey, userId],
    );
    return rows[0].id;
  }

  async function newGrant(userId, featureKey = 'franchise') {
    const { rows } = await pool.query(
      `INSERT INTO platform_feature_grants (feature_key, user_id, source)
       VALUES ($1, $2, 'invite') RETURNING id`,
      [featureKey, userId],
    );
    return rows[0].id;
  }

  beforeAll(async () => {
    pool = require('../db');
    registry = require('../services/access/featureRegistry');
    service = require('../services/access/featureAccessService');
  });

  afterAll(async () => { if (pool) await pool.end(); });

  beforeEach(() => { jest.clearAllMocks(); registry._resetForTests(); });

  test('listRequests marks a granted requester and clears the flag on revoke', async () => {
    const granted = await newUser('granted');
    const fresh = await newUser('fresh');
    const grantId = await newGrant(granted.id);
    await newRequest(granted.id);
    await newRequest(fresh.id);

    const rows = await service.listRequests({ status: 'pending' });
    const byUser = new Map(rows.map((r) => [r.user_id, r]));
    expect(byUser.get(granted.id).has_active_grant).toBe(true);
    expect(byUser.get(fresh.id).has_active_grant).toBe(false);

    await pool.query('UPDATE platform_feature_grants SET revoked_at = NOW() WHERE id = $1', [grantId]);
    const after = await service.listRequests({ status: 'pending' });
    expect(new Map(after.map((r) => [r.user_id, r])).get(granted.id).has_active_grant).toBe(false);
  });

  test('a grant for another feature does not mark the request', async () => {
    const user = await newUser('other-feature');
    await newGrant(user.id, 'lender');
    await newRequest(user.id, 'franchise');

    const rows = await service.listRequests({ featureKey: 'franchise', status: 'pending' });
    const row = rows.find((r) => r.user_id === user.id);
    expect(row).toBeTruthy();
    expect(row.has_active_grant).toBe(false);
  });
});
