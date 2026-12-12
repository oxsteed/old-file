'use strict';

/**
 * Group 6 audit fix slice S2, finding 2 (HIGH): the legacy
 * DELETE /api/businesses/:id/members/:memberId (revokeMember) removed an
 * ACTIVE member with no offboarding blocker check, while the dedicated
 * POST .../memberships/:membershipId/remove 409s with remove_blocked
 * unless override_blockers is confirmed (G5-R30 / D-1832). The client
 * only calls the legacy route to cancel a non-active invite
 * (BusinessHubPage handleRevokeMember), so the legacy route stays, but
 * an active removal through it now runs the same blocker gate, the same
 * override, the same audit metadata, and the same self-remove refusal
 * as the dedicated path. Cancelling a pending invite is unchanged and
 * never consults the blockers.
 *
 * Non-DB suite: pool, transaction, offboarding, preview and notification
 * legs are mocked; the controller logic under test is real.
 */

const { mockQuery, resetMocks } = require('./setup');

const mockLeavePreview = jest.fn();
const mockApplyOffboarding = jest.fn();
const mockLogBusinessAction = jest.fn();
const mockClientQuery = jest.fn();

jest.mock('../services/businessOwner/workLeaveService', () => ({
  leavePreview: (...args) => mockLeavePreview(...args),
}));
jest.mock('../services/staffOffboarding', () => ({
  applyStaffOffboarding: (...args) => mockApplyOffboarding(...args),
}));
jest.mock('../services/businessAuditLog', () => ({
  logBusinessAction: (...args) => mockLogBusinessAction(...args),
}));
jest.mock('../services/access/accessService', () => ({
  bumpProjection: jest.fn(async () => {}),
}));
jest.mock('../services/permissionsService', () => ({
  invalidateCache: jest.fn(),
}));
jest.mock('../services/restaurantWorkforceScope', () => ({
  context: jest.fn(async () => ({ scope: { mode: 'all' } })),
  staffClause: jest.fn(() => ''),
}));
jest.mock('../utils/businessOwnership', () => ({
  ownedBusiness: jest.fn(async () => null),
  canAccessBusinessTeam: jest.fn(async () => null),
}));
jest.mock('../utils/businessListRestaurantEnrichment', () => ({
  enrichBusinessesWithRestaurantFields: jest.fn(async (rows) => rows),
}));
jest.mock('../utils/transaction', () => ({
  withTransaction: async (_pool, fn) => fn({ query: mockClientQuery }),
}));
jest.mock('../utils/directQuote', () => ({ maskEmail: (email) => email }));
jest.mock('../services/team/membership', () => ({}));
jest.mock('../services/notificationService', () => ({
  prefAllows: () => true,
  deriveIdempotencyKey: () => 'delivery-key-1',
}));

const { revokeMember } = require('../controllers/businessMembersController');

const OWNER_ID = 'owner-1';
const MEMBER_USER_ID = 'member-user-1';

function makeReq({ body = {}, memberId = '42' } = {}) {
  return {
    user: { id: OWNER_ID },
    params: { id: '7', memberId },
    body,
    business: { id: 7, business_name: 'Biz', owner_id: OWNER_ID },
    headers: {},
  };
}

function makeRes() {
  const res = { statusCode: 200, body: null };
  res.status = (code) => { res.statusCode = code; return res; };
  res.json = (body) => { res.body = body; return res; };
  return res;
}

function memberRow(status, memberId = MEMBER_USER_ID) {
  return { member_id: memberId, role: 'employee', status };
}

beforeEach(() => {
  resetMocks();
  jest.clearAllMocks();
  mockLeavePreview.mockResolvedValue({ blockers: [], counts: {} });
  mockApplyOffboarding.mockResolvedValue({
    pinsDeactivated: 0,
    drawersFlagged: 0,
    teamTasksReassigned: 1,
    bookingsReassigned: 0,
    appointmentsReassigned: 0,
    jobsReassigned: 0,
    reassignedToUserId: OWNER_ID,
  });
  mockLogBusinessAction.mockResolvedValue(undefined);
  mockClientQuery.mockImplementation(async (sql) => {
    if (/UPDATE business_members/.test(sql)) return { rows: [], rowCount: 1 };
    if (/preferred_language/.test(sql)) return { rows: [{ preferred_language: 'en' }], rowCount: 1 };
    if (/INSERT INTO notifications/.test(sql)) return { rows: [{ id: 1 }], rowCount: 1 };
    if (/FROM users/.test(sql)) return { rows: [{ name: 'Owner One' }], rowCount: 1 };
    return { rows: [], rowCount: 0 };
  });
});

describe('legacy DELETE member revoke: offboarding blocker gate', () => {
  test('active member with blockers and no override is 409 remove_blocked and nothing is revoked', async () => {
    mockQuery.mockResolvedValue({ rows: [memberRow('active')], rowCount: 1 });
    mockLeavePreview.mockResolvedValue({
      blockers: ['clocked_in'],
      counts: { open_clock_ins: 1 },
    });
    const res = makeRes();
    await revokeMember(makeReq(), res);
    expect(res.statusCode).toBe(409);
    expect(res.body.code).toBe('remove_blocked');
    expect(res.body.blockers).toEqual(['clocked_in']);
    expect(res.body.counts).toEqual({ open_clock_ins: 1 });
    expect(mockClientQuery).not.toHaveBeenCalled();
    expect(mockApplyOffboarding).not.toHaveBeenCalled();
  });

  test('active member with blockers and explicit override is removed and the override is audited', async () => {
    mockQuery.mockResolvedValue({ rows: [memberRow('active')], rowCount: 1 });
    mockLeavePreview.mockResolvedValue({
      blockers: ['visit_in_progress', 'clocked_in'],
      counts: {},
    });
    const res = makeRes();
    await revokeMember(makeReq({ body: { override_blockers: true } }), res);
    expect(res.statusCode).toBe(200);
    expect(res.body.ok).toBe(true);
    expect(mockApplyOffboarding).toHaveBeenCalledTimes(1);
    expect(mockLogBusinessAction).toHaveBeenCalledTimes(1);
    const audit = mockLogBusinessAction.mock.calls[0][1];
    expect(audit.metadata.blockers_overridden).toEqual(['visit_in_progress', 'clocked_in']);
  });

  test('active member without blockers is removed with no override needed', async () => {
    mockQuery.mockResolvedValue({ rows: [memberRow('active')], rowCount: 1 });
    const res = makeRes();
    await revokeMember(makeReq(), res);
    expect(res.statusCode).toBe(200);
    expect(res.body.ok).toBe(true);
    const audit = mockLogBusinessAction.mock.calls[0][1];
    expect(audit.metadata.blockers_overridden).toBeUndefined();
  });

  test('cancelling a pending invite never consults the blockers', async () => {
    mockQuery.mockResolvedValue({ rows: [memberRow('pending', null)], rowCount: 1 });
    mockLeavePreview.mockResolvedValue({ blockers: ['clocked_in'], counts: {} });
    const res = makeRes();
    await revokeMember(makeReq(), res);
    expect(res.statusCode).toBe(200);
    expect(res.body.ok).toBe(true);
    expect(mockLeavePreview).not.toHaveBeenCalled();
  });

  test('the owner cannot remove their own active membership through the legacy route', async () => {
    mockQuery.mockResolvedValue({
      rows: [{ member_id: OWNER_ID, role: 'owner', status: 'active' }],
      rowCount: 1,
    });
    const res = makeRes();
    await revokeMember(makeReq(), res);
    expect(res.statusCode).toBe(400);
    expect(res.body.code).toBe('cannot_remove_self');
    expect(mockClientQuery).not.toHaveBeenCalled();
  });
});
