'use strict';

/** WP-009: invitation acceptance stays bound to the intended account. */

jest.mock('../db', () => ({ query: jest.fn() }));
jest.mock('../services/businessAuditLog', () => ({ logBusinessAction: jest.fn().mockResolvedValue(undefined) }));
jest.mock('../services/permissionsService', () => ({ invalidateCache: jest.fn() }));
jest.mock('../services/access/accessService', () => ({ bumpProjection: jest.fn().mockResolvedValue(undefined) }));
jest.mock('../services/access/signupIntent', () => ({ consumeIntent: jest.fn().mockResolvedValue(undefined) }));
jest.mock('../utils/transaction', () => ({
  withTransaction: jest.fn(async (db, callback) => callback({ query: db.query })),
}));

const pool = require('../db');
const { acceptInvitation } = require('../controllers/businessMembersController');
const { bumpProjection } = require('../services/access/accessService');

function response() {
  const res = {};
  res.status = jest.fn().mockReturnValue(res);
  res.json = jest.fn().mockReturnValue(res);
  return res;
}

beforeEach(() => jest.clearAllMocks());

describe('invitation acceptance account binding', () => {
  test('wrong account cannot consume a pending invite', async () => {
    pool.query
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] });
    const res = response();

    await acceptInvitation({
      user: { id: 'wrong-user', email: 'wrong@example.invalid' },
      params: { id: '42' },
    }, res, jest.fn());

    expect(res.status).toHaveBeenCalledWith(404);
    const update = pool.query.mock.calls[0];
    expect(update[0]).toContain("(member_id = $1 OR invite_email = $3)");
    expect(update[0]).toContain("status    = 'pending'");
    expect(update[0]).toContain('(expires_at IS NULL OR expires_at > NOW())');
    expect(update[1]).toEqual(['wrong-user', '42', 'wrong@example.invalid']);
  });

  test('BT-6: a manager invitation needs the invitee Didit identity; other roles do not', async () => {
    pool.query
      .mockResolvedValueOnce({ rows: [{ id: 42, business_id: 7, member_id: 'invitee', role: 'manager' }] })
      .mockResolvedValueOnce({ rows: [{ didit_status: 'pending' }] });
    const refused = response();
    await acceptInvitation({
      user: { id: 'invitee', email: 'invitee@example.invalid' },
      params: { id: '42' },
    }, refused, jest.fn());
    expect(refused.status).toHaveBeenCalledWith(403);
    expect(refused.json.mock.calls[0][0]).toMatchObject({ code: 'identity_verification_required', next: '/verify-identity' });
    expect(bumpProjection).not.toHaveBeenCalled();

    pool.query
      .mockResolvedValueOnce({ rows: [{ id: 43, business_id: 7, member_id: 'invitee', role: 'manager' }] })
      .mockResolvedValueOnce({ rows: [{ didit_status: 'verified' }] })
      .mockResolvedValueOnce({ rows: [] });
    const allowed = response();
    await acceptInvitation({
      user: { id: 'invitee', email: 'invitee@example.invalid' },
      params: { id: '43' },
    }, allowed, jest.fn());
    expect(allowed.status).not.toHaveBeenCalledWith(403);
    expect(bumpProjection).toHaveBeenCalledTimes(1);
  });

  test('an expired invite is reported without changing membership', async () => {
    pool.query
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [{ id: 42 }] });
    const res = response();

    await acceptInvitation({
      user: { id: 'invitee', email: 'invitee@example.invalid' },
      params: { id: '42' },
    }, res, jest.fn());

    expect(res.status).toHaveBeenCalledWith(410);
    expect(pool.query).toHaveBeenCalledTimes(2);
    expect(pool.query.mock.calls[1][0]).toContain('expires_at IS NOT NULL AND expires_at <= NOW()');
  });

  test('the membership transition is one conditional update in one transaction, so revoke/expiry races cannot double-accept', async () => {
    pool.query
      .mockResolvedValueOnce({
        rows: [{ id: 42, business_id: 7, member_id: 'invitee', role: 'representative' }],
      })
      // 306/309 (D-961): the same transaction activates any pending
      // property invite for the accepter. None is pending here.
      .mockResolvedValueOnce({ rows: [] });
    const res = response();

    await acceptInvitation({
      user: { id: 'invitee', email: 'invitee@example.invalid' },
      params: { id: '42' },
    }, res, jest.fn());

    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ ok: true }));
    // Acceptance runs in one transaction: the membership transition is a
    // single conditional UPDATE, and the property activation is a second
    // statement in the same transaction, not a pool-level query outside it.
    expect(pool.query).toHaveBeenCalledTimes(2);
    expect(pool.query.mock.calls[0][0]).toContain("SET status      = 'active'");
    expect(pool.query.mock.calls[0][0]).toContain("status    = 'pending'");
    expect(pool.query.mock.calls[1][0]).toContain('UPDATE property_staff_assignments');
    expect(bumpProjection).toHaveBeenCalledWith(expect.objectContaining({ query: pool.query }), 'invitee');
  });
});
