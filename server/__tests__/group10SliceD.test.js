'use strict';

// Group 10 audit cycle, slice D (Dec 6, 2026): items 13, 16, 17, 18, 19,
// 20, 21. Non-DB unit tests over the mocked pg pool (see __tests__/setup):
// revenue SUMs, the add-milestone endpoint, the follow-up window, the
// archived exclusions, earnings currency, the profile floor/cap clamp,
// and the consultant-provided meeting link at booking time.

const { mockQuery, resetMocks } = require('./setup');

jest.mock('../services/consultingPaymentService', () => ({
  isScheduledSessionPaid: jest.fn().mockResolvedValue(true),
}));
jest.mock('../utils/emailTemplate', () => ({
  renderOxSteedEmail: jest.fn().mockReturnValue({ html: '<p>hi</p>', text: 'hi' }),
}));
jest.mock('../services/notificationService', () => ({
  sendNotification: jest.fn().mockResolvedValue({ success: true }),
}));
jest.mock('../services/access/flags', () => ({
  consultantEnforcement: jest.fn().mockReturnValue('off'),
  requestsEnabled: jest.fn().mockReturnValue(true),
}));
jest.mock('../services/access/consultantGate', () => ({
  checkPayingAccess: jest.fn().mockResolvedValue({ allowed: true }),
  bookingDenial: jest.fn((decision) => ({ error: 'denied', decision })),
}));
jest.mock('../services/platformSettingsCache', () => ({
  readSettingRaw: jest.fn(async (key) => {
    if (key === 'consultant_minimum_package_price_floor_cents') return '10000';
    if (key === 'consultant_active_referral_limit_cap') return '12';
    return null;
  }),
}));

const { sendNotification } = require('../services/notificationService');
const { getConsultantRevenue } = require('../controllers/consultingAnalyticsController');
const { addDeliverable } = require('../controllers/consultantDeliverableController');
const { listMyFollowUps } = require('../controllers/consultantCloseoutController');
const { getUserConsultingSessions } = require('../controllers/consultingController');
const { listSessions } = require('../controllers/adminConsultingController');
const { getEarnings } = require('../controllers/consultantPracticeController');
const { upsertMyConsultantProfile, listPublicConsultants } = require('../controllers/consultantNetworkController');
const { bookTimeSlot } = require('../controllers/consultantSchedulingController');

beforeEach(() => {
  resetMocks();
  jest.clearAllMocks();
});

function res() {
  return { status: jest.fn().mockReturnThis(), json: jest.fn() };
}

function sqlOf(call) {
  return String(call[0]);
}

describe('item 16: admin consultant revenue SUMs payments', () => {
  function routeRevenue() {
    mockQuery.mockImplementation(async (sql) => {
      const text = String(sql);
      if (text.includes('WITH scoped_payments AS')) {
        return { rows: [{
          completed_payments: 2, total_revenue_cents: '50000',
          pending_payments: 1, pending_revenue_cents: '10000',
          refunded_payments: 1, refunded_revenue_cents: '5000',
          currency: 'USD',
        }] };
      }
      // G10-1 (D-1449): the monthly query groups on css.updated_at, the
      // completion timestamp; completed_at does not exist on the row.
      if (text.includes("DATE_TRUNC('month', css.updated_at)")) {
        return { rows: [{ month: '2026-11-01', sessions_count: 2, service_tier: 'initial', by_currency: [{ currency: 'USD', completed_payments: 2, gross_cents: '50000' }] }] };
      }
      return { rows: [{ service_tier: 'initial', count: '2' }] };
    });
  }

  test('returns SUMs of completed/pending/refunded payments, not session counts', async () => {
    routeRevenue();
    const r = res();
    await getConsultantRevenue({ params: { consultantId: 'consultant-1' } }, r);
    expect(r.json).toHaveBeenCalledTimes(1);
    const body = r.json.mock.calls[0][0];
    expect(body.totals).toMatchObject({
      completed_payments: 2,
      total_revenue_cents: 50000,
      pending_payments: 1,
      pending_revenue_cents: 10000,
      refunded_payments: 1,
      refunded_revenue_cents: 5000,
    });
    expect(body.currency).toBe('USD');
    expect(body.currencies).toEqual(['USD']);
    expect(body.monthly_revenue[0]).toMatchObject({ gross_cents: 50000 });
    const totalsSql = mockQuery.mock.calls.find(([sql]) => sqlOf([sql]).includes('WITH scoped_payments AS'));
    expect(totalsSql[0]).toContain('SUM(amount_cents::numeric)');
    expect(totalsSql[0]).toContain('GROUP BY currency');
    expect(totalsSql[0]).toContain('consulting_payments');
  });

  test('mixed currencies report currency null plus the list, never an assumed USD', async () => {
    mockQuery.mockImplementation(async (sql) => {
      const text = String(sql);
      if (text.includes('WITH scoped_payments AS')) {
        return { rows: [{
          currency: 'EUR', completed_payments: 1, total_revenue_cents: '10000',
          pending_payments: 0, pending_revenue_cents: '0',
          refunded_payments: 0, refunded_revenue_cents: '0',
        }, {
          currency: 'USD', completed_payments: 1, total_revenue_cents: '40000',
          pending_payments: 0, pending_revenue_cents: '0',
          refunded_payments: 0, refunded_revenue_cents: '0',
        }] };
      }
      if (text.includes("DATE_TRUNC('month', css.completed_at)")) return { rows: [] };
      return { rows: [] };
    });
    const r = res();
    await getConsultantRevenue({ params: { consultantId: 'consultant-1' } }, r);
    const body = r.json.mock.calls[0][0];
    expect(body.currency).toBeNull();
    expect(body.currencies).toEqual(['EUR', 'USD']);
    expect(body.totals).toMatchObject({ completed_payments: 2, total_revenue_cents: null, pending_revenue_cents: null, refunded_revenue_cents: null });
    expect(body.by_currency).toMatchObject([{ currency: 'EUR', total_revenue_cents: 10000 }, { currency: 'USD', total_revenue_cents: 40000 }]);
  });
});

describe('item 17: consultant-only add-milestone', () => {
  const sessionRow = {
    id: 7, user_id: 'client-1', email: 'client@example.invalid',
    first_name: 'Clara', last_name: 'C', business_name: 'Acme',
    consultant_assigned_id: 'consultant-1', status: 'pending',
    current_phase: 1, referral_id: null, description: null,
    paused_at: null, paused_by: null, pause_reason: null,
    status_before_pause: null, archived_at: null, archived_by: null,
    status_before_archive: null, created_at: new Date(), updated_at: new Date(),
  };

  function routeAddDeliverable(status = 'pending') {
    mockQuery.mockImplementation(async (sql) => {
      const text = String(sql);
      if (text.includes('FROM consulting_sessions WHERE id')) {
        return { rows: [{ ...sessionRow, status }] };
      }
      if (text.includes('INSERT INTO consulting_deliverables')) {
        return { rows: [{ id: 42, session_id: 7, name: 'Launch plan', description: null, deliverable_type: 'other', due_date: null, status: 'pending', created_at: new Date(), updated_at: new Date() }] };
      }
      if (text.includes('FROM consulting_deliverable_documents')) return { rows: [] };
      if (text.includes('FROM consulting_session_feedback')) return { rows: [{ count: 0, latest_rating: null }] };
      return { rows: [] };
    });
  }

  test('creates a pending milestone, writes the history event, notifies the client', async () => {
    routeAddDeliverable();
    const r = res();
    await addDeliverable(
      { params: { sessionId: '7' }, body: { name: 'Launch plan' }, user: { id: 'consultant-1' } },
      r,
    );
    expect(r.status).toHaveBeenCalledWith(201);
    const body = r.json.mock.calls[0][0];
    expect(body.deliverable).toMatchObject({ name: 'Launch plan', status: 'pending' });
    const insert = mockQuery.mock.calls.find(([sql]) => sqlOf([sql]).includes('INSERT INTO consulting_deliverables'));
    expect(insert).toBeDefined();
    expect(insert[1]).toEqual([7, 'Launch plan', null, 'other', null]);
    expect(insert[0]).not.toContain('source_proposal_id');
    const event = mockQuery.mock.calls.find(([sql]) => sqlOf([sql]).includes('INSERT INTO consulting_engagement_events'));
    expect(event).toBeDefined();
    expect(event[1][1]).toBe('milestone_added');
    expect(sendNotification).toHaveBeenCalledWith(expect.objectContaining({
      userId: 'client-1',
      type: 'consulting_milestone_added',
    }));
  });

  test('refuses a non-consultant and a paused engagement', async () => {
    routeAddDeliverable();
    const r = res();
    await addDeliverable(
      { params: { sessionId: '7' }, body: { name: 'Launch plan' }, user: { id: 'client-1' } },
      r,
    );
    expect(r.status).toHaveBeenCalledWith(403);

    routeAddDeliverable('paused');
    const r2 = res();
    await addDeliverable(
      { params: { sessionId: '7' }, body: { name: 'Launch plan' }, user: { id: 'consultant-1' } },
      r2,
    );
    expect(r2.status).toHaveBeenCalledWith(409);
  });

  test('rejects an invalid milestone type', async () => {
    routeAddDeliverable();
    const r = res();
    await addDeliverable(
      { params: { sessionId: '7' }, body: { name: 'Launch plan', deliverable_type: 'teleport' }, user: { id: 'consultant-1' } },
      r,
    );
    expect(r.status).toHaveBeenCalledWith(400);
  });
});

describe('item 19: follow-up due window', () => {
  test('due_before filters the list; due_within_days is not read', async () => {
    mockQuery.mockImplementation(async () => ({ rows: [] }));
    const r = res();
    await listMyFollowUps(
      { query: { due_before: '2027-01-05' }, user: { id: 'consultant-1' } },
      r,
    );
    const call = mockQuery.mock.calls.find(([sql]) => sqlOf([sql]).includes('FROM consulting_follow_ups'));
    expect(call).toBeDefined();
    expect(call[0]).toContain('f.due_at <=');
    expect(String(call[1][2])).toMatch(/^2027-01-05/);
    expect(r.json).toHaveBeenCalledWith({ followUps: [] });
  });
});

describe('item 18: archived sessions are hidden by default', () => {
  test('getUserConsultingSessions excludes archived', async () => {
    const r = res();
    await getUserConsultingSessions({ user: { id: 'client-1' } }, r);
    const call = mockQuery.mock.calls.find(([sql]) => sqlOf([sql]).includes('FROM consulting_sessions'));
    expect(call).toBeDefined();
    expect(call[0]).toContain("status <> 'archived'");
  });

  test('admin listSessions excludes archived by default, includes them on request', async () => {
    mockQuery.mockImplementation(async (sql) => {
      if (String(sql).includes('COUNT(*)')) return { rows: [{ total: '0' }] };
      return { rows: [] };
    });
    const r = res();
    await listSessions({ query: {}, user: { id: 'admin-1' } }, r);
    const countSql = mockQuery.mock.calls.find(([sql]) => sqlOf([sql]).includes('COUNT(*)'));
    expect(countSql[0]).toContain("status <> 'archived'");

    resetMocks();
    mockQuery.mockImplementation(async (sql) => {
      if (String(sql).includes('COUNT(*)')) return { rows: [{ total: '0' }] };
      return { rows: [] };
    });
    const r2 = res();
    await listSessions({ query: { include_archived: 'true' }, user: { id: 'admin-1' } }, r2);
    const countSql2 = mockQuery.mock.calls.find(([sql]) => sqlOf([sql]).includes('COUNT(*)'));
    expect(countSql2[0]).not.toContain('archived');

    resetMocks();
    mockQuery.mockImplementation(async (sql) => {
      if (String(sql).includes('COUNT(*)')) return { rows: [{ total: '0' }] };
      return { rows: [] };
    });
    const r3 = res();
    await listSessions({ query: { status: 'archived' }, user: { id: 'admin-1' } }, r3);
    const countSql3 = mockQuery.mock.calls.find(([sql]) => sqlOf([sql]).includes('COUNT(*)'));
    expect(countSql3[0]).toContain('status = $1');
  });
});

describe('item 20: earnings carry the payment currency', () => {
  function routeEarnings() {
    mockQuery.mockImplementation(async (sql) => {
      const text = String(sql);
      if (text.includes('FROM consultant_contractor_profiles WHERE user_id')) {
        return { rows: [{ timezone: 'America/New_York', default_oxsteed_cut_bps: 2000, cut_below_floor_approved_bps: null }] };
      }
      if (text.includes('completed_payments')) {
        return { rows: [{
          currency: 'EUR', completed_payments: 1, gross_cents: '10000', consultant_share_cents: '8000',
          oxsteed_share_cents: '2000', refunded_count: 0, refunded_cents: '0',
        }] };
      }
      if (text.includes('GROUP BY cp.status')) return { rows: [{ status: 'completed', count: 1 }] };
      if (text.includes("TO_CHAR(DATE_TRUNC('month'")) {
        return { rows: [{ month: '2026-11', currency: 'EUR', payments: 1, gross_cents: '10000', consultant_share_cents: '8000', oxsteed_share_cents: '2000' }] };
      }
      if (text.includes('cp.id, cp.amount_cents')) {
        return { rows: [{
          id: 5, amount_cents: 10000, service_tier: 'initial', status: 'completed', currency: 'EUR',
          created_at: '2026-11-01', session_scheduled_id: 9, session_id: 55,
          session_business_name: 'Acme', session_first_name: 'Clara', session_last_name: 'C',
          assigned_oxsteed_cut_bps: null,
        }] };
      }
      return { rows: [] };
    });
  }

  test('totals, monthly rows, and payments report EUR from the payment rows', async () => {
    routeEarnings();
    const r = res();
    await getEarnings({ user: { id: 'consultant-1' } }, r);
    expect(r.json).toHaveBeenCalledTimes(1);
    const body = r.json.mock.calls[0][0];
    expect(body.totals.currency).toBe('EUR');
    expect(body.totals.currencies).toEqual(['EUR']);
    expect(body.monthly[0].currency).toBe('EUR');
    expect(body.payments[0].currency).toBe('EUR');
    expect(body.payments[0].consultantShareCents).toBe(8000);
  });
});

describe('item 13: profile floor and cap clamp at save', () => {
  function routeUpsert() {
    mockQuery.mockImplementation(async (sql) => {
      const text = String(sql);
      if (text.includes('FROM users u') && text.includes('LEFT JOIN consultant_contractor_profiles')) {
        return { rows: [{ id: 'consultant-1', first_name: 'Carmen', last_name: 'Consult', email: 'c@example.invalid', default_oxsteed_cut_bps: 2000, cut_below_floor_approved_bps: null, minimum_package_price_cents: 10000, active_referral_limit: 12 }] };
      }
      if (text.includes('INSERT INTO consultant_contractor_profiles')) {
        return { rows: [{ user_id: 'consultant-1', minimum_package_price_cents: 10000, active_referral_limit: 12, default_meeting_link: null }] };
      }
      return { rows: [] };
    });
  }

  test('a below-floor minimum price stores at the floor and an over-cap limit stores at the cap', async () => {
    routeUpsert();
    const r = res();
    await upsertMyConsultantProfile(
      {
        user: { id: 'consultant-1' },
        body: {
          headline: 'Ops help', bio: 'Bio', default_oxsteed_cut_bps: 2000,
          minimum_package_price_cents: 100, active_referral_limit: 99,
        },
      },
      r,
    );
    expect(r.status).toHaveBeenCalledWith(200);
    const insert = mockQuery.mock.calls.find(([sql]) => sqlOf([sql]).includes('INSERT INTO consultant_contractor_profiles'));
    expect(insert).toBeDefined();
    // params: ..., cut, approved, minPackage, minPackageCurrency,
    // referralLimit, meetingLink, ... (D-2291 stored currency)
    expect(insert[1][13]).toBe(10000);
    expect(insert[1][14]).toBe('USD');
    expect(insert[1][15]).toBe(12);
  });

  test('an invalid meeting link is a 400 and stores nothing', async () => {
    routeUpsert();
    const r = res();
    await upsertMyConsultantProfile(
      {
        user: { id: 'consultant-1' },
        body: { headline: 'Ops help', bio: 'Bio', default_meeting_link: 'not-a-url' },
      },
      r,
    );
    expect(r.status).toHaveBeenCalledWith(400);
    expect(r.json).toHaveBeenCalledWith(expect.objectContaining({ code: 'invalid_meeting_link' }));
    expect(mockQuery.mock.calls.some(([sql]) => sqlOf([sql]).includes('INSERT INTO consultant_contractor_profiles'))).toBe(false);
  });
});

describe('item 22: public consultant directory', () => {
  test('lists approved consultants with the stored minimum currency, not the home-country label (D-2291)', async () => {
    mockQuery.mockImplementation(async (sql) => {
      if (String(sql).includes("p.approval_status = 'approved'")) {
        return { rows: [{
          user_id: 'consultant-1', first_name: 'Carmen', last_name: 'Consult',
          headline: 'Ops help', bio: null, home_country: 'FR', home_region: null,
          home_city: 'Paris', languages: ['fr'], specialties: ['ops'],
          years_experience: 5, minimum_package_price_cents: 15000, minimum_package_price_currency: 'EUR',
          accepts_new_referrals: true, accepts_virtual_consulting: true, timezone: 'Europe/Paris',
        }] };
      }
      return { rows: [] };
    });
    const r = res();
    await listPublicConsultants({ query: {} }, r);
    const body = r.json.mock.calls[0][0];
    expect(body.consultants).toHaveLength(1);
    expect(body.consultants[0].pricingSummary).toMatchObject({
      minimum_package_price_cents: 15000,
      currency: 'EUR',
    });
    expect(body.consultants[0]).not.toHaveProperty('email');
    expect(body.consultants[0]).not.toHaveProperty('default_oxsteed_cut_bps');
  });
});

describe('item 21: booking uses the consultant meeting link', () => {
  test('a client-supplied link is ignored in favour of the consultant profile link', async () => {
    const date = new Date(Date.now() + 5 * 86400000).toISOString().slice(0, 10);
    mockQuery.mockImplementation(async (sql) => {
      const text = String(sql);
      if (text.includes('FROM consulting_sessions_scheduled css')) {
        return { rows: [{ id: 'sched-1', session_id: 55, consultant_assigned_id: 'consultant-1', user_id: 'client-1', email: 'client@example.invalid', first_name: 'Clara' }] };
      }
      if (text.includes('SELECT id FROM users')) return { rows: [{ id: 'consultant-1' }] };
      if (text.includes('get_consultant_available_slots')) return { rows: [{ 1: 1 }] };
      if (text.includes('FROM consultant_contractor_profiles')) {
        return { rows: [{ default_meeting_link: 'https://meet.example/consultant-room' }] };
      }
      if (text.includes('UPDATE consulting_sessions_scheduled css_target')) {
        return { rows: [{ id: 'sched-1', session_id: 55, scheduled_date: date, scheduled_time: '09:00', status: 'confirmed' }] };
      }
      if (text.includes('SELECT first_name, last_name, email FROM users')) {
        return { rows: [{ first_name: 'Carmen', last_name: 'Consult', email: 'consultant@example.invalid' }] };
      }
      return { rows: [] };
    });
    const r = { status: jest.fn().mockReturnThis(), json: jest.fn() };
    await bookTimeSlot(
      {
        params: { sessionId: 'sched-1' },
        body: {
          consultantId: 'consultant-1', date, startTime: '09:00',
          durationMinutes: 60, timezone: 'America/New_York',
          meetingLink: 'https://evil.example/client-link',
        },
        user: { id: 'client-1', role: 'customer' },
      },
      r,
    );
    expect(r.json).toHaveBeenCalledWith(expect.objectContaining({ status: 'confirmed' }));
    const update = mockQuery.mock.calls.find(([sql]) => sqlOf([sql]).includes('UPDATE consulting_sessions_scheduled css_target'));
    expect(update).toBeDefined();
    expect(update[1][3]).toBe('https://meet.example/consultant-room');
    await new Promise((resolve) => setTimeout(resolve, 25));
  });
});
