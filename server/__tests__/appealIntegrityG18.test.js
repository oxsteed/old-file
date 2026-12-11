'use strict';

// Group 18 slice S2 (D-1952..D-1954): appeal integrity.
// G18R-B1 decided enforcement appeals are final and both outcomes audit;
// G18R-B2 admin fanout filters by grant in SQL; G18-B2 independent
// reviewer on both appeal limbs; G18-B3 the 30-day resubmit rule is
// enforced server-side; G18-B4 profile-visibility appeals are fileable
// by the owner, an approved appeal lifts the hold, and the appellant is
// notified of the outcome.

const { mockQuery, resetMocks } = require('./setup');

const mockSendNotification = jest.fn().mockResolvedValue({ success: true });
jest.mock('../services/notificationService', () => ({
  sendNotification: (...args) => mockSendNotification(...args),
}));
const mockNotifyOwner = jest.fn().mockResolvedValue({ delivered: true });
jest.mock('../services/profileVisibilityNotifications', () => ({
  notifyOwnerOfVisibilityChange: (...args) => mockNotifyOwner(...args),
  resolveOwner: jest.fn().mockResolvedValue(null),
}));

const enforcement = require('../controllers/enforcementPolicyController');
const profileVisibility = require('../controllers/profileVisibilityController');
const { listAdminsWithGlobalGrant } = require('../services/adminGrantFanout');

const OWNER = '11111111-1111-4111-8111-111111111111';
const ADMIN = '22222222-2222-4222-8222-222222222222';
const OTHER_ADMIN = '33333333-3333-4333-8333-333333333333';
const APPEAL_ID = '44444444-4444-4444-8444-444444444444';

function reqDouble(overrides = {}) {
  return { body: {}, query: {}, params: {}, headers: {}, user: { id: ADMIN }, ...overrides };
}
function resDouble() {
  return {
    statusCode: null,
    payload: null,
    status(code) { this.statusCode = code; return this; },
    json(payload) { this.payload = payload; return this; },
  };
}
async function call(handler, req) {
  const res = resDouble();
  let nextError = null;
  await handler(req, res, (err) => { nextError = err; });
  return { res, nextError };
}
function auditActions() {
  return mockQuery.mock.calls
    .filter(([sql]) => /INSERT INTO admin_audit_log/.test(sql))
    .map(([, params]) => params[1]);
}

beforeEach(() => {
  resetMocks();
  mockSendNotification.mockClear();
  mockNotifyOwner.mockClear();
});

// ─── G18R-B1 + G18-B2: enforcement reviewAppeal ─────────────────────────────

describe('enforcement reviewAppeal integrity', () => {
  function mockReview({ status = 'pending', issuedBy = OTHER_ADMIN } = {}) {
    mockQuery.mockImplementation(async (sql) => {
      if (/FROM enforcement_appeals a/.test(sql)) {
        return { rows: [{ id: 9, user_id: OWNER, enforcement_id: 42, status, enforcement_issued_by: issuedBy }] };
      }
      if (/UPDATE enforcement_appeals/.test(sql)) {
        return { rows: [{ id: 9, user_id: OWNER, enforcement_id: 42, status: 'denied' }] };
      }
      if (/SELECT action_type, user_id FROM enforcement_actions/.test(sql)) {
        return { rows: [{ action_type: 'restriction', user_id: OWNER }] };
      }
      return { rows: [] };
    });
  }

  test('a decided appeal cannot be re-decided (409, no update)', async () => {
    mockReview({ status: 'approved' });
    const { nextError } = await call(enforcement.reviewAppeal, reqDouble({
      params: { appealId: '9' }, body: { decision: 'denied' },
    }));
    expect(nextError.status).toBe(409);
    expect(nextError.code).toBe('appeal_already_decided');
    expect(mockQuery.mock.calls.some(([sql]) => /UPDATE enforcement_appeals/.test(sql))).toBe(false);
  });

  test('the issuing admin cannot decide the appeal of their own action', async () => {
    mockReview({ issuedBy: ADMIN });
    const { nextError } = await call(enforcement.reviewAppeal, reqDouble({
      params: { appealId: '9' }, body: { decision: 'approved' },
    }));
    expect(nextError.status).toBe(409);
    expect(nextError.code).toBe('appeal_self_decision_forbidden');
    expect(mockQuery.mock.calls.some(([sql]) => /UPDATE enforcement_appeals/.test(sql))).toBe(false);
  });

  test('a denial writes an audit row and lifts nothing', async () => {
    mockReview();
    const { res, nextError } = await call(enforcement.reviewAppeal, reqDouble({
      params: { appealId: '9' }, body: { decision: 'denied', adminNotes: 'No.' },
    }));
    expect(nextError).toBeNull();
    expect(res.payload.success).toBe(true);
    expect(auditActions()).toEqual(['enforcement_appeal_denied']);
    expect(mockQuery.mock.calls.some(([sql]) => /UPDATE user_restrictions/.test(sql))).toBe(false);
  });

  test('an approval still lifts and audits as approved', async () => {
    mockReview();
    const { nextError } = await call(enforcement.reviewAppeal, reqDouble({
      params: { appealId: '9' }, body: { decision: 'approved' },
    }));
    expect(nextError).toBeNull();
    expect(auditActions()).toEqual(['enforcement_appeal_approved']);
    expect(mockQuery.mock.calls.some(([sql]) => /UPDATE user_restrictions/.test(sql))).toBe(true);
  });
});

// ─── G18-B3 + G18R-B2: enforcement submitAppeal ─────────────────────────────

describe('enforcement submitAppeal', () => {
  const APPEAL_TEXT = 'This restriction is incorrect because the cancellation was caused by an emergency.';

  function mockSubmit({ recentDenied = [] } = {}) {
    mockQuery.mockImplementation(async (sql) => {
      if (/FROM enforcement_actions\s+WHERE id = \$1 AND user_id/.test(sql)) {
        return { rows: [{ id: 42, action_type: 'restriction', reason: 'Too many cancellations' }] };
      }
      if (/status IN \('pending', 'under_review'\)/.test(sql)) return { rows: [] };
      if (/status = 'denied'/.test(sql)) return { rows: recentDenied };
      if (/INSERT INTO enforcement_appeals/.test(sql)) {
        return { rows: [{ id: 9, enforcement_id: 42, user_id: OWNER, status: 'pending' }] };
      }
      if (/FROM users u/.test(sql)) {
        return { rows: [{ id: ADMIN, role: 'admin' }, { id: OTHER_ADMIN, role: 'super_admin' }] };
      }
      return { rows: [] };
    });
  }

  test('resubmitting within 30 days of a denial is refused with the lift date', async () => {
    const reviewedAt = new Date(Date.now() - 5 * 24 * 60 * 60 * 1000);
    mockSubmit({ recentDenied: [{ reviewed_at: reviewedAt }] });
    const { nextError } = await call(enforcement.submitAppeal, reqDouble({
      user: { id: OWNER, first_name: 'A', last_name: 'B' },
      body: { enforcementId: 42, appealText: APPEAL_TEXT },
    }));
    expect(nextError.status).toBe(409);
    expect(nextError.code).toBe('appeal_resubmit_too_soon');
    expect(new Date(nextError.fields.resubmitAfter).getTime())
      .toBe(reviewedAt.getTime() + 30 * 24 * 60 * 60 * 1000);
    expect(mockQuery.mock.calls.some(([sql]) => /INSERT INTO enforcement_appeals/.test(sql))).toBe(false);
  });

  test('fanout filters by grant in SQL and notifies every eligible admin', async () => {
    mockSubmit();
    const { res, nextError } = await call(enforcement.submitAppeal, reqDouble({
      user: { id: OWNER, first_name: 'A', last_name: 'B' },
      body: { enforcementId: 42, appealText: APPEAL_TEXT },
    }));
    expect(nextError).toBeNull();
    expect(res.statusCode).toBe(201);
    const fanout = mockQuery.mock.calls.find(([sql]) => /FROM users u/.test(sql));
    expect(fanout[0]).toMatch(/admin_permission_grants/);
    expect(fanout[0]).toMatch(/delegation_grants/);
    expect(fanout[0]).not.toMatch(/LIMIT 5/);
    expect(fanout[1][0]).toBe('manage_disputes');
    expect(mockSendNotification.mock.calls.map(([p]) => p.userId)).toEqual([ADMIN, OTHER_ADMIN]);
  });

  test('listAdminsWithGlobalGrant bounds the fanout', async () => {
    mockQuery.mockResolvedValue({ rows: [] });
    await listAdminsWithGlobalGrant('manage_disputes', { limit: 100000 });
    expect(mockQuery.mock.calls[0][1]).toEqual(['manage_disputes', 100]);
  });
});

// ─── G18-B4: profile-visibility appeal filing ───────────────────────────────

describe('profile-visibility appeal filing', () => {
  function mockFiling({ ownerId = OWNER, hidden = true, pending = [] } = {}) {
    mockQuery.mockImplementation(async (sql) => {
      if (/FROM businesses b\s+WHERE b\.id::text/.test(sql)) {
        return { rows: [{
          profile_id: '42', owner_id: ownerId, is_hidden_by_admin: hidden,
          hidden_reason: 'non_compliance', hidden_at: new Date(), hidden_by: OTHER_ADMIN,
          display_name: 'Top Plumbing',
        }] };
      }
      if (/FROM profile_visibility_appeals\s+WHERE profile_type/.test(sql)) return { rows: pending };
      if (/FROM admin_audit_log/.test(sql)) return { rows: [{ id: 77 }] };
      if (/INSERT INTO profile_visibility_appeals/.test(sql)) {
        return { rows: [{ id: APPEAL_ID, profile_type: 'business', profile_id: '42', message: 'x', status: 'pending' }] };
      }
      if (/FROM users u/.test(sql)) return { rows: [{ id: ADMIN, role: 'admin' }] };
      return { rows: [] };
    });
  }
  const filingReq = (overrides = {}) => reqDouble({
    user: { id: OWNER },
    body: { profile_type: 'business', profile_id: '42', message: 'We fixed the compliance issue last week.' },
    ...overrides,
  });

  test('the owner of a hidden business can file; admins are notified', async () => {
    mockFiling();
    const { res } = await call(profileVisibility.submitAppeal, filingReq());
    expect(res.statusCode).toBe(201);
    expect(res.payload.appeal.profile_id).toBe('42');
    const insert = mockQuery.mock.calls.find(([sql]) => /INSERT INTO profile_visibility_appeals/.test(sql));
    expect(insert[1]).toEqual(['business', '42', 77, OWNER, 'We fixed the compliance issue last week.']);
    expect(mockSendNotification).toHaveBeenCalledWith(expect.objectContaining({
      userId: ADMIN, type: 'profile_visibility_appeal_submitted',
    }));
  });

  test('a non-owner gets the same 404 as a missing profile', async () => {
    mockFiling({ ownerId: OTHER_ADMIN });
    const { res } = await call(profileVisibility.submitAppeal, filingReq());
    expect(res.statusCode).toBe(404);
    expect(res.payload.code).toBe('profile_not_found');
    expect(mockQuery.mock.calls.some(([sql]) => /INSERT INTO profile_visibility_appeals/.test(sql))).toBe(false);
  });

  test('a profile that is not hidden cannot be appealed', async () => {
    mockFiling({ hidden: false });
    const { res } = await call(profileVisibility.submitAppeal, filingReq());
    expect(res.statusCode).toBe(409);
    expect(res.payload.code).toBe('profile_not_hidden');
  });

  test('a second pending appeal is refused', async () => {
    mockFiling({ pending: [{ id: APPEAL_ID }] });
    const { res } = await call(profileVisibility.submitAppeal, filingReq());
    expect(res.statusCode).toBe(409);
    expect(res.payload.code).toBe('appeal_already_pending');
  });

  test('a too-short message is refused before any query', async () => {
    const { res } = await call(profileVisibility.submitAppeal, filingReq({
      body: { profile_type: 'business', profile_id: '42', message: 'short' },
    }));
    expect(res.statusCode).toBe(400);
    expect(mockQuery).not.toHaveBeenCalled();
  });

  test('my-profiles merges the latest appeal onto each held profile', async () => {
    mockQuery.mockImplementation(async (sql) => {
      if (/FROM helper_profiles hp JOIN users/.test(sql)) {
        return { rows: [{ profile_type: 'business', profile_id: '42', display_name: 'Top Plumbing', is_hidden_by_admin: true, hidden_reason: 'non_compliance', hidden_at: null }] };
      }
      if (/FROM profile_visibility_appeals\s+WHERE appellant_id/.test(sql)) {
        return { rows: [
          { id: APPEAL_ID, profile_type: 'business', profile_id: '42', status: 'pending' },
          { id: 'old', profile_type: 'business', profile_id: '42', status: 'denied' },
        ] };
      }
      return { rows: [] };
    });
    const { res } = await call(profileVisibility.listMyProfiles, reqDouble({ user: { id: OWNER } }));
    expect(res.payload.profiles).toHaveLength(1);
    expect(res.payload.profiles[0].latest_appeal.status).toBe('pending');
  });
});

// ─── G18-B2 + G18-B4: profile-visibility resolve ────────────────────────────

describe('profile-visibility appeal resolve', () => {
  function mockResolve({ status = 'pending', hiddenBy = OTHER_ADMIN } = {}) {
    mockQuery.mockImplementation(async (sql) => {
      if (/SELECT \* FROM profile_visibility_appeals WHERE id/.test(sql)) {
        return { rows: [{ id: APPEAL_ID, profile_type: 'business', profile_id: '42', appellant_id: OWNER, status }] };
      }
      if (/FROM businesses b\s+WHERE b\.id::text/.test(sql)) {
        return { rows: [{
          profile_id: '42', owner_id: OWNER, is_hidden_by_admin: true,
          hidden_reason: 'non_compliance', hidden_at: new Date(), hidden_by: hiddenBy,
          display_name: 'Top Plumbing',
        }] };
      }
      if (/UPDATE profile_visibility_appeals/.test(sql)) {
        return { rows: [{ id: APPEAL_ID, profile_type: 'business', profile_id: '42', appellant_id: OWNER, status: 'approved' }] };
      }
      if (/UPDATE businesses/.test(sql)) {
        return { rows: [{ is_hidden_by_admin: false, hidden_reason: null, hidden_at: null }] };
      }
      return { rows: [] };
    });
  }
  const resolveReq = (decision) => reqDouble({
    params: { id: APPEAL_ID }, body: { decision, note: 'Reviewed.' },
  });

  test('the hider cannot decide the appeal of their own hide', async () => {
    mockResolve({ hiddenBy: ADMIN });
    const { res } = await call(profileVisibility.resolveAppeal, resolveReq('approved'));
    expect(res.statusCode).toBe(409);
    expect(res.payload.code).toBe('appeal_self_decision_forbidden');
    expect(mockQuery.mock.calls.some(([sql]) => /UPDATE profile_visibility_appeals/.test(sql))).toBe(false);
  });

  test('a decided appeal stays decided', async () => {
    mockResolve({ status: 'denied' });
    const { res } = await call(profileVisibility.resolveAppeal, resolveReq('approved'));
    expect(res.statusCode).toBe(409);
    expect(res.payload.code).toBe('appeal_already_decided');
  });

  test('approval lifts the hold, audits, and notifies the appellant', async () => {
    mockResolve();
    const { res } = await call(profileVisibility.resolveAppeal, resolveReq('approved'));
    expect(res.payload.ok).toBe(true);
    expect(res.payload.restored).toBe(true);
    expect(mockQuery.mock.calls.some(([sql]) => /UPDATE businesses/.test(sql))).toBe(true);
    expect(auditActions()).toContain('profile_visibility_appeal_approved');
    expect(mockSendNotification).toHaveBeenCalledWith(expect.objectContaining({
      userId: OWNER, type: 'profile_visibility_appeal_approved',
    }));
  });

  test('denial keeps the hold and still notifies the appellant', async () => {
    mockResolve();
    const { res } = await call(profileVisibility.resolveAppeal, resolveReq('denied'));
    expect(res.payload.ok).toBe(true);
    expect(res.payload.restored).toBe(false);
    expect(mockQuery.mock.calls.some(([sql]) => /UPDATE businesses/.test(sql))).toBe(false);
    expect(auditActions()).toContain('profile_visibility_appeal_denied');
    expect(mockSendNotification).toHaveBeenCalledWith(expect.objectContaining({
      userId: OWNER, type: 'profile_visibility_appeal_denied',
    }));
  });
});
