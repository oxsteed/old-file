'use strict';

/**
 * Staff offboarding revokes refresh tokens (auth-audit finding 32),
 * business-scoped per G5-32 (D-926).
 *
 * A refresh token is a long-lived credential, not a membership row.
 * applyStaffOffboarding now invalidates only the session rows bound to
 * the removed business inside the same transaction, so a revoked member
 * cannot silently mint new access tokens for that business, while their
 * personal account and other businesses keep working. (Refresh tokens
 * live in the `sessions` table; migration 027 dropped the legacy
 * refresh_tokens table.)
 */

const { applyStaffOffboarding } = require('../services/staffOffboarding');

function fakeClient() {
  const queries = [];
  return {
    queries,
    query: jest.fn(async (sql, params) => {
      queries.push({ sql, params });
      if (/UPDATE sessions SET is_valid = FALSE/i.test(sql)) return { rows: [{ id: 1 }], rowCount: 1 };
      return { rows: [], rowCount: 0 };
    }),
  };
}

describe('finding 32: applyStaffOffboarding refresh-token revocation', () => {
  test('invalidates only this business sessions in the same transaction', async () => {
    const client = fakeClient();
    const result = await applyStaffOffboarding(client, {
      businessId: 7, userId: 'user-9', reason: 'Membership revoked',
    });
    const revokes = client.queries.filter((q) => /UPDATE sessions SET is_valid = FALSE/i.test(q.sql));
    expect(revokes).toHaveLength(1);
    expect(revokes[0].params).toEqual(['user-9', 7]);
    expect(revokes[0].sql).toContain('WHERE user_id = $1 AND business_id = $2');
    expect(result.refreshTokensRevoked).toBe(1);
  });

  test('revokeBusinessSessions false issues no session revocation', async () => {
    const client = fakeClient();
    const result = await applyStaffOffboarding(client, {
      businessId: 7, userId: 'user-9', reason: 'Member left', revokeBusinessSessions: false,
    });
    const revokes = client.queries.filter((q) => /UPDATE sessions SET is_valid = FALSE/i.test(q.sql));
    expect(revokes).toHaveLength(0);
    expect(result.refreshTokensRevoked).toBe(0);
  });

  test('still ends staff sessions and deactivates PINs alongside', async () => {
    const client = fakeClient();
    const result = await applyStaffOffboarding(client, {
      businessId: 7, userId: 'user-9', reason: 'Membership revoked',
    });
    const sqls = client.queries.map((q) => q.sql);
    expect(sqls.some((s) => /restaurant_staff_sessions/i.test(s))).toBe(true);
    expect(sqls.some((s) => /restaurant_staff_pins/i.test(s))).toBe(true);
    expect(result).toMatchObject({ pinsDeactivated: 0, sessionsEnded: 0, refreshTokensRevoked: 1 });
  });

  test('missing args short-circuit without touching the DB', async () => {
    const client = fakeClient();
    const result = await applyStaffOffboarding(client, { businessId: 7, userId: null });
    expect(client.query).not.toHaveBeenCalled();
    expect(result.refreshTokensRevoked).toBe(0);
  });
});
