'use strict';

// 2026-12-16 consultant slice A, item 5 (D-2286): banned and suspended
// consultants are invisible on the public directory, profile, and
// slot endpoints; the directory also excludes not-ready,
// not-accepting, and at-capacity consultants; the practice pipeline
// supplies its currency so shares never render as raw minor units.
// Non-DB unit tests over the mocked pg pool: the SQL predicates are
// the behavior, so they are pinned directly.

const fs = require('fs');
const path = require('path');
const { mockQuery, resetMocks } = require('./setup');

jest.mock('../services/access/flags', () => ({
  consultantEnforcement: jest.fn().mockReturnValue('enforce'),
  requestsEnabled: jest.fn().mockReturnValue(true),
}));
jest.mock('../services/access/consultantGate', () => ({
  checkPayingAccess: jest.fn().mockResolvedValue({ allowed: true }),
  bookingDenial: jest.fn((decision) => ({ error: 'denied', decision })),
}));
jest.mock('../services/notificationService', () => ({
  sendNotification: jest.fn().mockResolvedValue({ success: true }),
}));
jest.mock('../utils/emailTemplate', () => ({
  renderOxSteedEmail: jest.fn().mockReturnValue({ html: '<p>hi</p>', text: 'hi' }),
}));

const network = require('../controllers/consultantNetworkController');
const scheduling = require('../controllers/consultantSchedulingController');
const practice = require('../controllers/consultantPracticeController');

const CONSULTANT_ID = '22222222-2222-4222-8222-222222222222';

function mockRes() {
  const res = { statusCode: 200 };
  res.status = jest.fn((c) => { res.statusCode = c; return res; });
  res.json = jest.fn((b) => { res.body = b; return res; });
  return res;
}

beforeEach(() => {
  resetMocks();
  jest.clearAllMocks();
});

const BAN_PREDICATE = 'NOT COALESCE(u.is_banned, FALSE)';
const SUSPENSION_PREDICATE = '(NOT COALESCE(u.is_suspended, FALSE) OR u.suspended_until <= NOW())';

describe('public consultant visibility gates (D-2286)', () => {
  test('the directory excludes banned, suspended, not-ready, not-accepting, and at-capacity consultants', async () => {
    mockQuery.mockResolvedValue({ rows: [] });
    const res = mockRes();
    await network.listPublicConsultants({ query: {} }, res);
    expect(res.statusCode).toBe(200);
    const sql = String(mockQuery.mock.calls[0][0]);
    expect(sql).toContain(BAN_PREDICATE);
    expect(sql).toContain(SUSPENSION_PREDICATE);
    // Not accepting new referrals.
    expect(sql).toContain('COALESCE(p.accepts_new_referrals, TRUE) = TRUE');
    // Readiness, mirroring computeReadiness.
    expect(sql).toContain("COALESCE(TRIM(p.headline), '') <> ''");
    expect(sql).toContain("COALESCE(TRIM(p.bio), '') <> ''");
    expect(sql).toContain('cardinality(p.specialties)');
    expect(sql).toContain('cardinality(p.coverage_countries)');
    expect(sql).toContain('cardinality(p.languages)');
    expect(sql).toContain('COALESCE(p.minimum_package_price_cents, 0) > 0');
    expect(sql).toContain('FROM consultant_availability ca');
    // Capacity: at the active referral limit means not listed.
    expect(sql).toContain('cr.consultant_assignment_status NOT IN');
    expect(sql).toContain('< COALESCE(p.active_referral_limit, 12)');
  });

  test('the direct profile hides banned and suspended consultants but not readiness', async () => {
    mockQuery.mockResolvedValue({ rows: [] });
    const res = mockRes();
    await network.getPublicConsultantProfile({ params: { userId: CONSULTANT_ID } }, res);
    expect(res.statusCode).toBe(404);
    const sql = String(mockQuery.mock.calls[0][0]);
    expect(sql).toContain(BAN_PREDICATE);
    expect(sql).toContain(SUSPENSION_PREDICATE);
    // A not-ready or not-accepting consultant's direct profile stays
    // reachable and honest; only the directory publish gate excludes.
    expect(sql).not.toContain('cardinality(p.specialties)');
    expect(sql).not.toContain('accepts_new_referrals, TRUE) = TRUE');
  });

  test('the slot endpoints expose no availability for banned or suspended consultants', async () => {
    mockQuery.mockResolvedValue({ rows: [] });
    const res = mockRes();
    await scheduling.getAvailableSlots(
      { params: { consultantId: CONSULTANT_ID }, query: { date: '2026-12-20' } },
      res,
    );
    expect(res.statusCode).toBe(404);
    const sql = String(mockQuery.mock.calls[0][0]);
    expect(sql).toContain(BAN_PREDICATE);
    expect(sql).toContain(SUSPENSION_PREDICATE);
  });
});

describe('practice pipeline currency (item 546)', () => {
  test('the pipeline response supplies USD on stages, totals, and referrals', async () => {
    mockQuery.mockImplementation(async (sql) => {
      const text = String(sql);
      if (text.includes('GROUP BY consultant_assignment_status')) {
        return {
          rows: [{
            stage: 'assigned', count: 1,
            consultant_cents: '120000', oxsteed_cents: '30000',
          }],
        };
      }
      if (text.includes('FROM consulting_requests')) {
        return {
          rows: [{
            id: '44444444-4444-4444-8444-444444444444',
            business_name: 'Bakery', first_name: 'Client', last_name: 'Fixture',
            email: 'client@example.invalid',
            consultant_assignment_status: 'assigned', status: 'pending',
            package_selected: 'launch',
            estimated_total_price_cents: 150000,
            estimated_consultant_share_cents: 120000,
            estimated_oxsteed_share_cents: 30000,
            consultant_follow_up_at: null, updated_at: new Date(),
          }],
        };
      }
      return { rows: [] };
    });
    const res = mockRes();
    await practice.getInquiryPipeline({ user: { id: CONSULTANT_ID } }, res);
    expect(res.statusCode).toBe(200);
    expect(res.body.currency).toBe('USD');
    const assigned = res.body.stages.find((stage) => stage.stage === 'assigned');
    expect(assigned).toMatchObject({ estimatedConsultantShareCents: 120000, currency: 'USD' });
    expect(res.body.totals).toMatchObject({ estimatedConsultantShareCents: 120000, currency: 'USD' });
    expect(res.body.referrals[0]).toMatchObject({ estimatedConsultantShareCents: 120000, currency: 'USD' });
  });

  test('the client formats pipeline shares with a currency, never raw minor units', () => {
    const source = fs.readFileSync(
      path.join(__dirname, '..', '..', 'client', 'src', 'components', 'ConsultantPracticeSection.jsx'),
      'utf8',
    );
    expect(source).toContain('money(stage.estimatedConsultantShareCents, stage.currency');
    expect(source).not.toContain('money(stage.estimatedConsultantShareCents)}');
    expect(source).toContain("pipeline?.currency || 'USD'");
  });
});
