'use strict';

/**
 * Group 6 audit fix slice S4 (2026-12-12): findings 7-10 + R39 + C-1.
 * Mock/unit only, no DB.
 */

const fs = require('fs');
const path = require('path');
const { mockQuery, resetMocks } = require('./setup');

jest.mock('../services/restaurantWorkforceScope', () => ({
  ...jest.requireActual('../services/restaurantWorkforceScope'),
  context: jest.fn(async () => null),
}));
jest.mock('../services/notificationService', () => ({
  sendNotification: jest.fn().mockResolvedValue({ success: true }),
}));

const { sendNotification } = require('../services/notificationService');
const workOutcomes = require('../services/businessOwner/workOutcomesService');
const policyService = require('../services/businessOwner/policyService');
const ctrl = require('../controllers/businessStaffScheduleController');
const { applyStaffOffboarding } = require('../services/staffOffboarding');

const BIZ = 7;
const EMP = '11111111-1111-4111-8111-111111111111';
const MGR = '22222222-2222-4222-8222-222222222222';
const OTHER = '33333333-3333-4333-8333-333333333333';

function mockRes() {
  const res = { statusCode: 200, body: undefined };
  res.status = jest.fn((code) => { res.statusCode = code; return res; });
  res.json = jest.fn((body) => { res.body = body; return res; });
  return res;
}

beforeEach(() => {
  resetMocks();
  jest.clearAllMocks();
  mockQuery.mockReset();
  mockQuery.mockResolvedValue({ rows: [], rowCount: 0 });
});

// ── Finding 7: feedback routing is not lazy ──────────────────────────────
describe('finding 7: low-rating feedback routes at submission time', () => {
  test('syncFeedback sources booking feedback and routes + notifies once', async () => {
    let inserts = 0;
    mockQuery.mockImplementation(async (sql) => {
      const s = String(sql);
      if (s.includes('INSERT INTO business_feedback_followups')) {
        inserts += 1;
        return inserts === 1
          ? { rows: [{ id: 5, business_id: BIZ, appointment_id: 'a1', rating: 2, staff_id: EMP }] }
          : { rows: [] };
      }
      if (s.includes('business_service_location_members')) return { rows: [] };
      if (s.includes("role='manager'")) return { rows: [{ member_id: MGR }] };
      return { rows: [], rowCount: 0 };
    });

    const created = await workOutcomes.syncFeedback(BIZ);
    expect(created).toBe(1);
    const insertSql = String(mockQuery.mock.calls.find((c) => String(c[0]).includes('INSERT INTO business_feedback_followups'))[0]);
    // The customer submission path writes booking_recipient_feedback; the
    // routing sweep must read it (via the linked business appointment).
    expect(insertSql).toContain('booking_recipient_feedback');
    expect(insertSql).toContain('ON CONFLICT (appointment_id) DO NOTHING');
    const types = sendNotification.mock.calls.map((c) => c[0].type);
    expect(types).toContain('business_feedback_follow_up');
    expect(types).toContain('business_feedback_for_you');

    // Queue GET re-running the sweep creates no duplicate and re-notifies nobody.
    sendNotification.mockClear();
    expect(await workOutcomes.syncFeedback(BIZ)).toBe(0);
    expect(sendNotification).not.toHaveBeenCalled();
  });

  test('the feedback submission handler triggers routing on write', () => {
    const src = fs.readFileSync(path.join(__dirname, '..', 'controllers', 'bookingRecipientController.js'), 'utf8');
    const doFeedback = src.slice(src.indexOf('async function doFeedback'), src.indexOf('exports.submitFeedback'));
    expect(doFeedback).toContain('syncFeedback');
    expect(doFeedback).toMatch(/rating\s*<=\s*3|rating\s*<\s*4/);
  });
});

// ── Finding 8: offboarding punch close is capped ─────────────────────────
describe('finding 8: offboarding closes an open punch at the closeout bound', () => {
  function fakeClient(punch) {
    const calls = [];
    const query = jest.fn(async (sql, params) => {
      const s = String(sql);
      calls.push({ sql: s, params });
      if (s.includes('SELECT 1 FROM business_members')) return { rows: [{ '?column?': 1 }], rowCount: 1 };
      if (s.includes('FROM business_time_entries') && s.includes('clock_out_at IS NULL') && s.trimStart().startsWith('SELECT')) {
        return { rows: punch ? [punch] : [], rowCount: punch ? 1 : 0 };
      }
      if (s.includes('UPDATE business_time_entries')) return { rows: [{ id: punch?.id }], rowCount: 1 };
      if (s.includes('INSERT INTO staff_offboarding_records')) return { rows: [{ id: 99 }], rowCount: 1 };
      return { rows: [], rowCount: 0 };
    });
    return { query, calls };
  }

  afterEach(() => jest.useRealTimers());

  test('offboarding cap matches the closeout sweep cap', () => {
    const { PUNCH_AUTO_CLOSE_CAP_HOURS } = require('../services/staffOffboarding');
    const { AUTO_CLOSE_CAP_HOURS } = require('../services/restaurantPunchCloseout');
    expect(PUNCH_AUTO_CLOSE_CAP_HOURS).toBe(AUTO_CLOSE_CAP_HOURS);
  });

  test('stale Friday punch removed Monday closes at Friday shift end, not Monday', async () => {
    jest.useFakeTimers();
    jest.setSystemTime(new Date('2026-12-14T09:00:00.000Z')); // Monday
    const punch = {
      id: 41, business_id: BIZ, user_id: EMP, entry_date: '2026-12-11',
      clock_in_at: '2026-12-11T09:00:00.000Z', clock_out_at: null, breaks: [],
      containing_close_at: '2026-12-11T17:00:00.000Z', fallback_close_at: '2026-12-11T17:00:00.000Z',
    };
    const client = fakeClient(punch);
    const counts = await applyStaffOffboarding(client, {
      businessId: BIZ, userId: EMP, removedBy: MGR, reassignToUserId: MGR,
    });
    expect(counts.timeEntriesClosed).toBe(1);
    const update = client.calls.find((c) => c.sql.includes('UPDATE business_time_entries'));
    expect(update).toBeTruthy();
    expect(update.sql).not.toMatch(/clock_out_at\s*=\s*NOW\(\)/);
    const flat = JSON.stringify(update.params);
    expect(flat).toContain('2026-12-11T17:00:00.000Z');
    expect(update.params).toContain(8); // 09:00-17:00, not ~72h
    const edit = client.calls.find((c) => c.sql.includes('INSERT INTO business_time_entry_edits'));
    expect(edit).toBeTruthy();
    expect(JSON.stringify(edit.params)).toContain('2026-12-11T17:00:00.000Z');
  });

  test('no published shift: stale punch caps at clock-in + 12h', async () => {
    jest.useFakeTimers();
    jest.setSystemTime(new Date('2026-12-14T09:00:00.000Z'));
    const punch = {
      id: 42, business_id: BIZ, user_id: EMP, entry_date: '2026-12-11',
      clock_in_at: '2026-12-11T09:00:00.000Z', clock_out_at: null, breaks: [],
      containing_close_at: null, fallback_close_at: null,
    };
    const client = fakeClient(punch);
    await applyStaffOffboarding(client, { businessId: BIZ, userId: EMP, removedBy: MGR, reassignToUserId: MGR });
    const update = client.calls.find((c) => c.sql.includes('UPDATE business_time_entries'));
    expect(JSON.stringify(update.params)).toContain('2026-12-11T21:00:00.000Z');
    expect(update.params).toContain(12);
  });

  test('normal in-shift punch removed mid-shift closes at removal time', async () => {
    jest.useFakeTimers();
    jest.setSystemTime(new Date('2026-12-14T11:00:00.000Z'));
    const punch = {
      id: 43, business_id: BIZ, user_id: EMP, entry_date: '2026-12-14',
      clock_in_at: '2026-12-14T09:00:00.000Z', clock_out_at: null, breaks: [],
      containing_close_at: '2026-12-14T17:00:00.000Z', fallback_close_at: '2026-12-14T17:00:00.000Z',
    };
    const client = fakeClient(punch);
    await applyStaffOffboarding(client, { businessId: BIZ, userId: EMP, removedBy: MGR, reassignToUserId: MGR });
    const update = client.calls.find((c) => c.sql.includes('UPDATE business_time_entries'));
    expect(JSON.stringify(update.params)).toContain('2026-12-14T11:00:00.000Z');
    expect(update.params).toContain(2);
  });
});

// ── Finding 9: swap self-approval ────────────────────────────────────────
describe('finding 9: a manager cannot decide their own shift swap', () => {
  function swapReq(decider) {
    return {
      params: { businessId: String(BIZ), requestId: '9' },
      body: {},
      user: { id: decider },
      businessRole: 'manager',
      permissions: new Set(['calendar.manage_all']),
    };
  }
  function mockSwap({ requester, target }) {
    mockQuery.mockImplementation(async (sql) => {
      const s = String(sql);
      if (s.includes('FROM business_shift_swap_requests')) {
        return { rows: [{
          id: 9, business_id: BIZ, shift_id: 3, status: 'target_accepted',
          requester_user_id: requester, target_user_id: target,
          assigned_user_id: requester, shift_date: '2027-01-15',
          start_time: '09:00:00', end_time: '17:00:00', location_id: null, restaurant_id: null,
        }] };
      }
      if (s.includes('business_staff_shift_versions')) {
        // D-2602: published shift whose latest version matches its terms.
        const { shiftFingerprint } = require('../services/restaurantPortalSchedulePay');
        const terms = { shift_date: '2027-01-15', start_time: '09:00:00', end_time: '17:00:00', role_label: null, location_id: null };
        return { rows: [{ id: 3, user_id: requester, ...terms, published_at: '2027-01-01T00:00:00Z', cancelled_at: null, version_fingerprint: shiftFingerprint(terms), version_user_id: requester, version_number: 1 }] };
      }
      if (s.includes('AS start_at')) {
        return { rows: [{ start_at: '2027-01-15T14:00:00.000Z', end_at: '2027-01-15T22:00:00.000Z' }] };
      }
      if (s.includes('UPDATE business_shift_swap_requests')) {
        return { rows: [{ id: 9, status: 'approved', requester_user_id: requester, target_user_id: target }] };
      }
      return { rows: [], rowCount: 0 };
    });
  }

  test('requester-manager approving own swap is denied 403', async () => {
    mockSwap({ requester: MGR, target: EMP });
    const res = mockRes();
    await ctrl.approveShiftSwapRequest(swapReq(MGR), res, jest.fn());
    expect(res.statusCode).toBe(403);
    expect(res.body.code).toBe('self_review');
    const sql = mockQuery.mock.calls.map((c) => String(c[0])).join('\n');
    expect(sql).not.toMatch(/UPDATE business_staff_shifts SET user_id/);
  });

  test('target-manager approving a swap into their own shift is denied 403', async () => {
    mockSwap({ requester: EMP, target: MGR });
    const res = mockRes();
    await ctrl.approveShiftSwapRequest(swapReq(MGR), res, jest.fn());
    expect(res.statusCode).toBe(403);
    expect(res.body.code).toBe('self_review');
  });

  test('an uninvolved manager approves', async () => {
    mockSwap({ requester: EMP, target: OTHER });
    const res = mockRes();
    const next = jest.fn();
    await ctrl.approveShiftSwapRequest(swapReq(MGR), res, next);
    expect(next).not.toHaveBeenCalled();
    expect(res.statusCode).toBe(200);
    expect(res.body.request.status).toBe('approved');
  });
});

// ── Finding 10: shift list email leak + view_self scope ──────────────────
describe('finding 10: listShifts scopes view_self and hides emails from non-managers', () => {
  const row = { id: 1, user_id: EMP, user_email: 'emp@example.com', user_name: 'Emp' };

  test('view_self-only employee sees only own shifts and no raw email', async () => {
    mockQuery.mockResolvedValue({ rows: [{ ...row, user_email: null }] });
    const req = {
      params: { businessId: String(BIZ) }, query: {}, user: { id: EMP },
      businessRole: 'employee', permissions: new Set(['calendar.view_self']),
    };
    const res = mockRes();
    await ctrl.listShifts(req, res, jest.fn());
    expect(res.statusCode).toBe(200);
    const [sql, params] = mockQuery.mock.calls[mockQuery.mock.calls.length - 1];
    expect(String(sql)).toMatch(/s\.user_id = \$\d+/);
    expect(params).toContain(EMP);
    // Email column is nulled in SQL for non-managers, never selected raw.
    expect(String(sql)).not.toMatch(/u\.email AS user_email/);
    expect(res.body[0].user_email).toBeNull();
  });

  test('view_all non-manager sees all shifts but still no raw emails', async () => {
    mockQuery.mockResolvedValue({ rows: [{ ...row, user_email: null }] });
    const req = {
      params: { businessId: String(BIZ) }, query: {}, user: { id: EMP },
      businessRole: 'employee', permissions: new Set(['calendar.view_all', 'calendar.view_self']),
    };
    const res = mockRes();
    await ctrl.listShifts(req, res, jest.fn());
    const [sql, params] = mockQuery.mock.calls[mockQuery.mock.calls.length - 1];
    expect(String(sql)).not.toMatch(/s\.user_id = \$\d+/);
    expect(params).not.toContain(EMP);
    expect(String(sql)).not.toMatch(/u\.email AS user_email/);
  });

  test('manager keeps email and full list', async () => {
    mockQuery.mockResolvedValue({ rows: [row] });
    const req = {
      params: { businessId: String(BIZ) }, query: {}, user: { id: MGR },
      businessRole: 'manager', permissions: new Set(['calendar.view_all', 'calendar.manage_all']),
    };
    const res = mockRes();
    await ctrl.listShifts(req, res, jest.fn());
    const [sql] = mockQuery.mock.calls[mockQuery.mock.calls.length - 1];
    expect(String(sql)).toMatch(/u\.email AS user_email/);
    expect(res.body[0].user_email).toBe('emp@example.com');
  });
});

// ── Extra R39: removed member sees the moved-work summary ────────────────
describe('R39: member_removed template carries the moved-work summary', () => {
  test('localized body interpolates the counts in every locale', () => {
    const { tNotif } = require('../utils/i18n');
    for (const lang of ['en', 'es', 'fr', 'ht', 'ar']) {
      const { body } = tNotif('member_removed', lang, {
        businessName: 'Biz', role: 'employee', tasks: 2, bookings: 3, appointments: 4, jobs: 5,
      });
      expect(body).toContain('2');
      expect(body).toContain('3');
      expect(body).toContain('4');
      expect(body).toContain('5');
      expect(body).not.toMatch(/\{(tasks|bookings|appointments|jobs)\}/);
    }
  });

  test('every member_removed caller passes the summary counts as params', () => {
    for (const rel of ['controllers/businessAccessCodesController.js', 'controllers/businessMembersController.js', 'services/businessMembershipExpiry.js']) {
      const src = fs.readFileSync(path.join(__dirname, '..', rel), 'utf8');
      const at = src.indexOf("type: 'member_removed'") >= 0 ? src.indexOf("type: 'member_removed'") : src.indexOf("type:'member_removed'");
      expect(at).toBeGreaterThan(-1);
      const window = src.slice(Math.max(0, at - 900), at + 1600);
      expect(window).toMatch(/tasks:/);
      expect(window).toMatch(/appointments:/);
      // Standalone appointment moves count toward the summary.
      expect(window).toContain('standaloneAppointmentsReassigned');
    }
  });
});

// ── Extra C-1: pending_total predicate matches the pending list ──────────
describe('C-1: pending_total uses the same quote predicate as the list', () => {
  test('count query carries the approved_by limbs', async () => {
    mockQuery.mockImplementation(async (sql) => {
      const s = String(sql);
      if (s.includes('business_operating_policies')) return { rows: [{ quote_approval_cents: 1000 }] };
      if (s.includes('COUNT(*)')) return { rows: [{ n: 1 }] };
      return { rows: [] };
    });
    const out = await policyService.read(BIZ);
    expect(out.pending_total).toBe(1);
    const countSql = String(mockQuery.mock.calls.find((c) => String(c[0]).includes('COUNT(*)'))[0]);
    expect(countSql).toContain('approved_by IS NULL');
    expect(countSql).toContain('approved_by = created_by');
  });
});
