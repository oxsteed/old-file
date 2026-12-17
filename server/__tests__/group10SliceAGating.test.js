'use strict';

// Group 10 Dec 6 Slice A: approval/grant gating for consultant assignment
// and public surfaces (G10-2, G10-3, G10-10, G10-17). Non-DB unit tests:
// the DB is the pg mock from ./setup and the grant gate is mocked, so
// these run without STATEMENT_TEST_DATABASE_URL.

const { mockQuery, resetMocks } = require('./setup');

jest.mock('../services/access/flags', () => ({
  consultantEnforcement: jest.fn().mockReturnValue('enforce'),
  requestsEnabled: jest.fn().mockReturnValue(true),
}));
jest.mock('../services/access/consultantGate', () => ({
  checkPayingAccess: jest.fn(),
  bookingDenial: jest.fn((decision) => ({ error: 'denied', decision })),
}));
jest.mock('../services/consultantCutService', () => ({
  getCutFloorBps: jest.fn().mockResolvedValue(1000),
  effectiveCutBps: jest.fn((storedBps) => storedBps),
  clampCutBps: jest.fn((value) => value),
}));
jest.mock('../services/notificationService', () => ({
  sendNotification: jest.fn().mockResolvedValue({ success: true }),
}));
jest.mock('../utils/emailTemplate', () => ({
  renderOxSteedEmail: jest.fn().mockReturnValue({ html: '<p>hi</p>', text: 'hi' }),
}));
jest.mock('../services/consultingPaymentService', () => ({
  isScheduledSessionPaid: jest.fn().mockResolvedValue(true),
}));

const { consultantEnforcement } = require('../services/access/flags');
const { checkPayingAccess } = require('../services/access/consultantGate');
const { assignConsultant, getMatchedConsultants } = require('../controllers/businessLaunchController');
const { getPublicConsultantProfile } = require('../controllers/consultantNetworkController');
const { assignConsultantToRequest } = require('../controllers/adminConsultingController');
const { getAvailableSlots } = require('../controllers/consultantSchedulingController');

function mockRes() {
  const res = {};
  res.status = jest.fn().mockReturnValue(res);
  res.json = jest.fn().mockReturnValue(res);
  return res;
}

beforeEach(() => {
  resetMocks();
  jest.clearAllMocks();
  consultantEnforcement.mockReturnValue('enforce');
});

// ─── G10-2: business-launch assignment requires an approved profile ─────────

describe('G10-2 assignConsultant', () => {
  const launchRequest = {
    id: 'req-1', package_price: 750, consultant_assignment_status: 'unassigned', consultant_assigned_id: null, first_name: 'Client', last_name: 'Fixture',
    email: 'client@example.invalid', operating_country: 'US', operating_state: 'OH',
  };
  const approvedConsultant = {
    user_id: 'cons-1', is_active: true, approval_status: 'approved',
    accepts_new_referrals: true, active_referral_limit: 5,
    minimum_package_price_cents: 0, default_oxsteed_cut_bps: 2000,
    cut_below_floor_approved_bps: null, first_name: 'Carmen', last_name: 'Consult',
    email: 'consultant@example.invalid', specialties: ['Operations'],
  };

  function routeAssignConsultant(consultantRow) {
    mockQuery.mockImplementation(async (sql) => {
      const text = String(sql);
      if (text.includes('FROM consulting_requests WHERE id = $1 FOR UPDATE')) {
        return { rows: [launchRequest] };
      }
      if (text.includes('FROM consultant_contractor_profiles p')) {
        return { rows: consultantRow ? [consultantRow] : [] };
      }
      if (text.includes('COUNT(*)::int AS active_referrals')) {
        return { rows: [{ active_referrals: 0 }] };
      }
      // D-1444: slice E's D-1429 capacity check reads recurring
      // availability; one active row for today's weekday makes the
      // consultant bookable inside the 14-day window.
      if (text.includes('FROM consultant_availability')) {
        return { rows: [{ day_of_week: new Date().getUTCDay(), is_active: true }] };
      }
      if (text.includes('UPDATE consulting_requests')) {
        return { rows: [{ id: 'req-1', consultant_assigned_id: 'cons-1' }] };
      }
      return { rows: [], rowCount: 0 };
    });
  }

  test('a pending profile misses the lookup and 404s before the grant check', async () => {
    routeAssignConsultant(null);
    checkPayingAccess.mockResolvedValue({ allowed: false });
    const res = mockRes();
    await assignConsultant(
      { params: { id: 'req-1' }, body: { consultant_user_id: 'cons-1' }, user: { id: 'admin-1' } },
      res,
    );
    expect(res.status).toHaveBeenCalledWith(404);
    expect(res.json).toHaveBeenCalledWith(
      expect.objectContaining({ error: 'Consultant profile not found or inactive.' }),
    );
    // The grant gate is never reached for an unapproved profile.
    expect(checkPayingAccess).not.toHaveBeenCalled();
  });

  test('the lookup SQL requires approval_status approved', async () => {
    const seen = [];
    mockQuery.mockImplementation(async (sql) => {
      seen.push(String(sql));
      if (String(sql).includes('FROM consulting_requests WHERE id = $1 FOR UPDATE')) {
        return { rows: [launchRequest] };
      }
      return { rows: [], rowCount: 0 };
    });
    const res = mockRes();
    await assignConsultant(
      { params: { id: 'req-1' }, body: { consultant_user_id: 'cons-1' }, user: { id: 'admin-1' } },
      res,
    );
    const lookup = seen.find((sql) => sql.includes('FROM consultant_contractor_profiles p'));
    expect(lookup).toContain("p.approval_status = 'approved'");
  });

  test('an approved profile with an allowed grant assigns', async () => {
    routeAssignConsultant(approvedConsultant);
    checkPayingAccess.mockResolvedValue({ allowed: true });
    const res = mockRes();
    await assignConsultant(
      { params: { id: 'req-1' }, body: { consultant_user_id: 'cons-1', note_text: 'hi' }, user: { id: 'admin-1' } },
      res,
    );
    expect(res.json).toHaveBeenCalledWith(
      expect.objectContaining({ message: 'Consultant assigned successfully.' }),
    );
  });
});

// ─── G10-3: legacy assignment routes through contractor-profile eligibility ──

describe('G10-3 assignConsultantToRequest', () => {
  const legacyConsultant = { id: 7, user_id: 'user-1', status: 'active' };

  function routeLegacyAssign(profileRow) {
    mockQuery.mockImplementation(async (sql) => {
      const text = String(sql);
      if (text.includes('FROM consultants c')) return { rows: [legacyConsultant] };
      if (text.includes('FROM consultant_contractor_profiles')) {
        return { rows: profileRow ? [profileRow] : [] };
      }
      if (text.includes('UPDATE consulting_sessions SET consultant_id')) {
        return { rows: [{ id: 55, consultant_id: 7, status: 'scheduled' }] };
      }
      if (text.includes('SELECT email FROM users')) {
        return { rows: [{ email: 'client@example.invalid' }] };
      }
      return { rows: [], rowCount: 0 };
    });
  }

  test('a legacy consultant with no contractor profile 409s consultant_profile_not_approved', async () => {
    routeLegacyAssign(null);
    checkPayingAccess.mockResolvedValue({ allowed: true });
    const res = mockRes();
    await assignConsultantToRequest({ body: { session_id: 55, consultant_id: 7 } }, res);
    expect(res.status).toHaveBeenCalledWith(409);
    expect(res.json).toHaveBeenCalledWith(
      expect.objectContaining({ code: 'consultant_profile_not_approved' }),
    );
    expect(checkPayingAccess).not.toHaveBeenCalled();
  });

  test('an approved profile with a denied grant 409s consultant_access_inactive', async () => {
    routeLegacyAssign({ user_id: 'user-1' });
    checkPayingAccess.mockResolvedValue({ allowed: false });
    const res = mockRes();
    await assignConsultantToRequest({ body: { session_id: 55, consultant_id: 7 } }, res);
    expect(checkPayingAccess).toHaveBeenCalledWith('user-1');
    expect(res.status).toHaveBeenCalledWith(409);
    expect(res.json).toHaveBeenCalledWith(
      expect.objectContaining({ code: 'consultant_access_inactive' }),
    );
  });

  test('an approved profile with an allowed grant assigns', async () => {
    routeLegacyAssign({ user_id: 'user-1' });
    checkPayingAccess.mockResolvedValue({ allowed: true });
    const res = mockRes();
    await assignConsultantToRequest({ body: { session_id: 55, consultant_id: 7 } }, res);
    expect(res.json).toHaveBeenCalledWith(
      expect.objectContaining({ id: 55, consultant_id: 7, status: 'scheduled' }),
    );
  });

  test('outside enforce mode the grant leg does not block the assignment', async () => {
    consultantEnforcement.mockReturnValue('off');
    routeLegacyAssign({ user_id: 'user-1' });
    checkPayingAccess.mockResolvedValue({ allowed: false });
    const res = mockRes();
    await assignConsultantToRequest({ body: { session_id: 55, consultant_id: 7 } }, res);
    expect(checkPayingAccess).not.toHaveBeenCalled();
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ id: 55 }));
  });
});

// ─── G10-10: public profile and matching require the grant unconditionally ───

describe('G10-10 public profile and matching', () => {
  test('the public profile query requires an active paying-client grant', async () => {
    const seen = [];
    mockQuery.mockImplementation(async (sql) => {
      seen.push(String(sql));
      if (String(sql).includes('FROM consultant_portfolio_items')) return { rows: [] };
      return { rows: [{
        user_id: '11111111-1111-4111-8111-111111111111', first_name: 'Carmen', last_name: 'Consult',
        minimum_package_price_cents: 5000,
      }] };
    });
    const res = mockRes();
    await getPublicConsultantProfile({ params: { userId: '11111111-1111-4111-8111-111111111111' } }, res);
    const profileQuery = seen.find((sql) => sql.includes('FROM users u'));
    expect(profileQuery).toContain('access_grants');
    expect(profileQuery).toContain('consultant.accept_paying_clients');
    expect(profileQuery).toContain("ag.status = 'active'");
    expect(res.json).toHaveBeenCalled();
  });

  test('matching requires the grant even outside enforce mode', async () => {
    consultantEnforcement.mockReturnValue('off');
    const seen = [];
    mockQuery.mockImplementation(async (sql) => {
      seen.push(String(sql));
      return { rows: [] };
    });
    const res = mockRes();
    await getMatchedConsultants(
      { query: { country: 'US', region: 'OH', package_price: '750' } },
      res,
    );
    const matchingQuery = seen.find((sql) => sql.includes('FROM consultant_contractor_profiles p'));
    expect(matchingQuery).toContain('access_grants');
    expect(matchingQuery).toContain('consultant.accept_paying_clients');
    expect(matchingQuery).toContain("p.approval_status = 'approved'");
    expect(res.json).toHaveBeenCalledWith({ consultants: [] });
  });
});

// ─── G10-17: public slot endpoints require an approved contractor profile ───

describe('G10-17 publicConsultantExists via getAvailableSlots', () => {
  test('a consultant with no approved profile 404s the slot endpoint', async () => {
    const seen = [];
    mockQuery.mockImplementation(async (sql) => {
      seen.push(String(sql));
      return { rows: [] };
    });
    const res = mockRes();
    await getAvailableSlots(
      { params: { consultantId: 'cons-1' }, query: { date: '2026-12-14', durationMinutes: 60 } },
      res,
    );
    expect(res.status).toHaveBeenCalledWith(404);
    const existenceQuery = seen.find((sql) => sql.includes('FROM users u'));
    expect(existenceQuery).toContain('consultant_contractor_profiles');
    expect(existenceQuery).toContain("p.approval_status = 'approved'");
  });

  test('an approved profile returns slots', async () => {
    mockQuery.mockImplementation(async (sql) => {
      const text = String(sql);
      if (text.includes('FROM users u')) return { rows: [{ id: 'cons-1' }] };
      if (text.includes('get_consultant_available_slots')) {
        return { rows: [{ slot_start: '09:00:00', slot_end: '10:00:00', is_available: true }] };
      }
      if (text.includes('FROM consulting_sessions_scheduled')) return { rows: [] };
      return { rows: [], rowCount: 0 };
    });
    checkPayingAccess.mockResolvedValue({ allowed: true });
    const res = mockRes();
    await getAvailableSlots(
      { params: { consultantId: 'cons-1' }, query: { date: '2026-12-14', durationMinutes: 60 } },
      res,
    );
    expect(res.json).toHaveBeenCalledWith([
      expect.objectContaining({ slot_start: '09:00:00' }),
    ]);
  });
});
