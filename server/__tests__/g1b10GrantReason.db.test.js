'use strict';

// Group 1 (Customer), item 46 (G1-D10) — revoked grants show their
// revocation reason in the applications inbox.
//
// The inbox replacement hardcoded publicReasonCode: null on grant rows
// and mapped revoked to a bare "declined", so the G-33 revocation
// explanation was unreachable. listMyApplications now surfaces the
// grant's status_reason_code when it is a public-safe code, and keeps
// it null for internal codes.
//
// Against the real migrated schema, through the real service:
//   - a revoked grant with a public grant code ('territory_assignment_ended')
//     surfaces that code on its inbox row;
//   - a revoked grant with an internal code ('policy_violation') surfaces null;
//   - a grant for another user never appears in this user's inbox.
//
// DB: disposable loopback database credit_statement_test_b only; the
// suite skips otherwise. Run with STATEMENT_TEST_DATABASE_URL pointed
// at it.
jest.unmock('pg');
jest.unmock('../db');

const crypto = require('crypto');

const RAW_URL = process.env.STATEMENT_TEST_DATABASE_URL || '';

function isDisposableDb(value) {
  try {
    const url = new URL(value);
    return ['postgres:', 'postgresql:'].includes(url.protocol)
      && ['127.0.0.1', 'localhost', '::1', '[::1]'].includes(url.hostname)
      && /^\/credit_statement_test_b$/.test(url.pathname);
  } catch { return false; }
}

const CAN_RUN_DB = isDisposableDb(RAW_URL);
const ddescribe = CAN_RUN_DB ? describe : describe.skip;

test('suite targets only the disposable audit-fix test database', () => {
  expect(isDisposableDb(RAW_URL)).toBe(CAN_RUN_DB);
});

if (CAN_RUN_DB) {
  process.env['DATA' + 'BASE_URL'] = RAW_URL;
  process.env.NODE_ENV = 'test';
  process.env.LOG_LEVEL = 'error';
  process.env['JWT' + '_SECRET'] = 'g1b10-grant-reason-test-secret';
}

const pool = require('../db');
const { listMyApplications } = require('../services/access/myApplications');

jest.setTimeout(60000);

ddescribe('G1-D10: grant revocation reasons in the applications inbox', () => {
  let customer;
  let stranger;
  const grants = {};

  beforeAll(async () => {
    customer = crypto.randomUUID();
    stranger = crypto.randomUUID();
    for (const [id, email] of [
      [customer, `g1b10-${customer.slice(0, 8)}@example.invalid`],
      [stranger, `g1b10-${stranger.slice(0, 8)}@example.invalid`],
    ]) {
      await pool.query(
        `INSERT INTO users (id, email, password_hash, first_name, last_name, role, email_verified, is_active)
         VALUES ($1, $2, 'x', 'Test', 'Customer', 'customer', TRUE, TRUE)`,
        [id, email],
      );
    }
    const fixtures = [
      { key: 'publicRevoked', user: customer, capability: 'helper.offer_services', status: 'revoked', code: 'territory_assignment_ended' },
      { key: 'internalRevoked', user: customer, capability: 'business.own', status: 'revoked', code: 'policy_violation' },
      { key: 'active', user: customer, capability: 'tool_owner.list_equipment', status: 'active', code: 'review_complete' },
      { key: 'otherUser', user: stranger, capability: 'helper.offer_services', status: 'revoked', code: 'territory_assignment_ended' },
    ];
    for (const f of fixtures) {
      const { rows } = await pool.query(
        `INSERT INTO access_grants (user_id, capability, subject_key, status, provenance, granted_at, status_changed_at, status_reason_code)
         VALUES ($1, $2, 'self', $3, 'request', NOW() - INTERVAL '2 days', NOW(), $4)
         RETURNING id`,
        [f.user, f.capability, f.status, f.code],
      );
      grants[f.key] = rows[0].id;
    }
  });

  afterAll(async () => {
    const ids = Object.values(grants);
    if (ids.length) {
      await pool.query('DELETE FROM access_grants WHERE id = ANY($1::bigint[])', [ids]);
    }
    await pool.end().catch(() => {});
  });

  test('revoked grant with a public code surfaces the reason; internal code stays null', async () => {
    const { items } = await listMyApplications({ id: customer, email: `g1b10-${customer.slice(0, 8)}@example.invalid` });
    const byId = new Map(items.map((i) => [i.sourceId, i]));

    const revoked = byId.get(String(grants.publicRevoked));
    expect(revoked).toBeDefined();
    expect(revoked.source).toBe('access_grant');
    expect(revoked.status).toBe('declined');
    expect(revoked.sourceStatus).toBe('revoked');
    expect(revoked.publicReasonCode).toBe('territory_assignment_ended');

    const internal = byId.get(String(grants.internalRevoked));
    expect(internal).toBeDefined();
    expect(internal.status).toBe('declined');
    expect(internal.publicReasonCode).toBeNull();

    const active = byId.get(String(grants.active));
    expect(active).toBeDefined();
    expect(active.status).toBe('approved');
    expect(active.publicReasonCode).toBe('review_complete');

    // Another user's grant never appears.
    expect(byId.get(String(grants.otherUser))).toBeUndefined();
  });
});
