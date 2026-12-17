'use strict';

// 2026-12-16 consultant slice A, items 1-3 (D-2284): admin
// reassignment carries a status guard and withdraws the prior
// consultant's open proposals; draft edits, sends, and approvals
// re-verify assignment, status, conflict, and eligibility against
// locked rows inside their transactions. Non-DB unit tests: pg is the
// mock from ./setup; the grant gate and cut floor are mocked.

const { mockQuery, resetMocks } = require('./setup');

jest.mock('../services/access/flags', () => ({
  consultantEnforcement: jest.fn().mockReturnValue('enforce'),
  requestsEnabled: jest.fn().mockReturnValue(true),
}));
jest.mock('../services/access/consultantGate', () => ({
  checkPayingAccess: jest.fn(),
  bookingDenial: jest.fn((decision) => ({ error: 'denied', decision })),
}));
jest.mock('../services/consultantCutService', () => {
  const actual = jest.requireActual('../services/consultantCutService');
  return { ...actual, getCutFloorBps: jest.fn().mockResolvedValue(1000) };
});
jest.mock('../services/notificationService', () => ({
  sendNotification: jest.fn().mockResolvedValue({ success: true }),
}));
jest.mock('../utils/email', () => ({
  sendEmail: jest.fn().mockResolvedValue({ success: true }),
  sendEmailOrThrow: jest.fn().mockResolvedValue({ success: true }),
}));
jest.mock('../utils/emailTemplate', () => ({
  renderOxSteedEmail: jest.fn().mockReturnValue({ html: '<p>hi</p>', text: 'hi' }),
}));
jest.mock('../middleware/adminAuth', () => ({
  hasGlobalGrant: jest.fn(),
}));

const { checkPayingAccess } = require('../services/access/consultantGate');
const businessLaunch = require('../controllers/businessLaunchController');
const proposalCtrl = require('../controllers/consultantProposalController');

const CLIENT_ID = '11111111-1111-4111-8111-111111111111';
const CONSULTANT_ID = '22222222-2222-4222-8222-222222222222';
const OTHER_CONSULTANT_ID = '55555555-5555-4555-8555-555555555555';
const ADMIN_ID = '33333333-3333-4333-8333-333333333333';
const REQUEST_ID = '44444444-4444-4444-8444-444444444444';

function mockRes() {
  const res = { statusCode: 200 };
  res.status = jest.fn((c) => { res.statusCode = c; return res; });
  res.json = jest.fn((b) => { res.body = b; return res; });
  return res;
}

const approvedProfile = {
  user_id: CONSULTANT_ID, approval_status: 'approved', is_active: true,
  accepts_new_referrals: true, active_referral_limit: 5,
  minimum_package_price_cents: 0, default_oxsteed_cut_bps: 2000,
  cut_below_floor_approved_bps: null, first_name: 'Carmen', last_name: 'Consult',
  email: 'consultant@example.invalid',
};

beforeEach(() => {
  resetMocks();
  jest.clearAllMocks();
  checkPayingAccess.mockResolvedValue({ allowed: true });
});

function sqlCalls() {
  return mockQuery.mock.calls.map(([sql]) => String(sql));
}

// ─── Item 1: reassignment guard ───────────────────────────────────────

describe('assignConsultant reassignment guard (D-2284)', () => {
  function routeAssign({ status, assignedId = OTHER_CONSULTANT_ID, withdrawn = [{ id: 9 }] }) {
    mockQuery.mockImplementation(async (sql) => {
      const text = String(sql);
      if (text.includes('FROM consulting_requests WHERE id = $1 FOR UPDATE')) {
        return {
          rows: [{
            id: REQUEST_ID, package_price: 1500, first_name: 'Client',
            last_name: 'Fixture', operating_country: 'US',
            operating_state: 'OH', package_selected: 'launch',
            consultant_assignment_status: status,
            consultant_assigned_id: assignedId,
          }],
        };
      }
      if (text.includes('FROM consultant_contractor_profiles')) return { rows: [approvedProfile] };
      if (text.includes('COUNT(*)::int AS active_referrals')) return { rows: [{ active_referrals: 0 }] };
      if (text.includes('FROM consultant_availability')) {
        return { rows: [{ day_of_week: new Date().getUTCDay(), is_active: true }] };
      }
      if (text.includes('UPDATE consulting_engagement_proposals')) return { rows: withdrawn };
      if (text.includes('UPDATE consulting_requests')) {
        return { rows: [{ id: REQUEST_ID, consultant_assignment_status: 'assigned' }] };
      }
      return { rows: [], rowCount: 0 };
    });
  }

  test.each(['engaged', 'won', 'completed', 'proposal_sent', 'paused', 'lost'])(
    'reassigning a %s referral is a 409 with no writes',
    async (status) => {
      routeAssign({ status });
      const res = mockRes();
      await businessLaunch.assignConsultant(
        { params: { id: REQUEST_ID }, body: { consultant_user_id: CONSULTANT_ID }, user: { id: ADMIN_ID } },
        res,
      );
      expect(res.statusCode).toBe(409);
      expect(res.body).toMatchObject({ code: 'referral_not_reassignable', status });
      expect(sqlCalls().some((sql) => sql.includes('UPDATE consulting_requests'))).toBe(false);
      expect(sqlCalls().some((sql) => sql.includes('UPDATE consulting_engagement_proposals'))).toBe(false);
    },
  );

  test.each(['unassigned', 'assigned', 'intro_pending', 'intro_sent', 'discovery_scheduled', 'declined'])(
    'reassigning a %s referral to a different consultant withdraws open proposals',
    async (status) => {
      routeAssign({ status });
      const res = mockRes();
      await businessLaunch.assignConsultant(
        { params: { id: REQUEST_ID }, body: { consultant_user_id: CONSULTANT_ID }, user: { id: ADMIN_ID } },
        res,
      );
      expect(res.statusCode).toBe(200);
      const withdraw = mockQuery.mock.calls.find(
        ([sql]) => String(sql).includes('UPDATE consulting_engagement_proposals'),
      );
      expect(withdraw).toBeDefined();
      expect(String(withdraw[0])).toContain("status IN ('draft', 'sent')");
      expect(String(withdraw[0])).toContain("status = 'withdrawn'");
      const update = mockQuery.mock.calls.find(
        ([sql]) => String(sql).includes('UPDATE consulting_requests'),
      );
      // Status-guarded write: the locked status is a bound predicate.
      expect(String(update[0])).toContain('consultant_assignment_status = $10::varchar');
      expect(update[1][9]).toBe(status);
      expect(update[1][8]).toBe('assigned');
    },
  );

  test('a same-consultant reprice mid-discovery keeps the stage and the draft', async () => {
    routeAssign({ status: 'discovery_scheduled', assignedId: CONSULTANT_ID });
    const res = mockRes();
    await businessLaunch.assignConsultant(
      {
        params: { id: REQUEST_ID },
        body: { consultant_user_id: CONSULTANT_ID, assigned_oxsteed_cut_bps: 2500 },
        user: { id: ADMIN_ID },
      },
      res,
    );
    expect(res.statusCode).toBe(200);
    expect(sqlCalls().some((sql) => sql.includes('UPDATE consulting_engagement_proposals'))).toBe(false);
    const update = mockQuery.mock.calls.find(
      ([sql]) => String(sql).includes('UPDATE consulting_requests'),
    );
    expect(update[1][8]).toBe('discovery_scheduled');
  });
});

// ─── Items 2-3: proposal write gates inside the transaction ──────────

describe('proposal draft edit / send / approve locked gates', () => {
  const referral = {
    id: REQUEST_ID, user_id: CLIENT_ID, email: 'client@example.invalid',
    consultant_assigned_id: CONSULTANT_ID,
    consultant_assignment_status: 'proposal_sent',
  };
  const draft = {
    id: 2, request_id: REQUEST_ID, consultant_id: CONSULTANT_ID, version: 2,
    status: 'draft', title: 'Draft terms', price_cents: 99900,
    currency: 'USD', scope_summary: 'draft scope',
  };
  const sent = {
    id: 1, request_id: REQUEST_ID, consultant_id: CONSULTANT_ID, version: 1,
    status: 'sent', title: 'Sent terms', price_cents: 50000,
    currency: 'USD', scope_summary: 'sent scope',
  };

  // lockedProposalStatus lets a test make the pre-transaction read see
  // one status and the locked row another: the race the fix closes.
  function routeProposals({
    conflict = false,
    lockedProposal = null,
    lockedReferral = null,
    profile = approvedProfile,
  } = {}) {
    mockQuery.mockImplementation(async (sql, params) => {
      const text = String(sql);
      if (text.includes('FROM consulting_requests WHERE id = $1 FOR UPDATE')) {
        return { rows: [lockedReferral || referral] };
      }
      if (text.includes('FROM consulting_requests WHERE id = $1')) return { rows: [referral] };
      if (text.includes('FROM consulting_engagement_proposals WHERE id = $1 AND request_id = $2 FOR UPDATE')) {
        const row = lockedProposal || [draft, sent].find((p) => p.id === params[0]);
        return { rows: row ? [row] : [] };
      }
      if (text.includes('FROM consulting_engagement_proposals WHERE id = $1')) {
        const row = [draft, sent].find((p) => p.id === params[0]);
        return { rows: row ? [row] : [] };
      }
      if (text.includes('consulting_proposal_deliverables')) return { rows: [{ id: 1, title: 'Plan' }] };
      if (text.includes('consulting_proposal_exclusions')) return { rows: [] };
      if (text.includes('FROM consulting_request_conflicts')) return { rows: [{ has_conflict: conflict }] };
      if (text.includes('FROM consultant_contractor_profiles')) {
        return { rows: profile ? [profile] : [] };
      }
      if (text.includes("SET status = 'approved'")) return { rows: [{ ...sent, status: 'approved' }] };
      if (text.includes("SET status = 'sent'")) return { rows: [{ ...draft, status: 'sent' }] };
      if (text.includes("consultant_assignment_status = 'engaged'")) return { rows: [{ id: REQUEST_ID }] };
      if (text.includes("consultant_assignment_status = 'proposal_sent'")) return { rows: [{ id: REQUEST_ID }] };
      if (text.includes('UPDATE consulting_engagement_proposals')) return { rows: [{ id: 2 }] };
      return { rows: [], rowCount: 0 };
    });
  }

  test('draft edit: a proposal sent concurrently is a 409 and items are untouched', async () => {
    routeProposals({ lockedProposal: { ...draft, status: 'sent' } });
    const res = mockRes();
    await proposalCtrl.updateProposal(
      {
        params: { requestId: REQUEST_ID, proposalId: '2' },
        body: { title: 'New terms', deliverables: [{ title: 'Plan' }], exclusions: [] },
        user: { id: CONSULTANT_ID, role: 'customer' },
      },
      res,
    );
    expect(res.statusCode).toBe(409);
    expect(sqlCalls().some((sql) => sql.includes('DELETE FROM consulting_proposal_deliverables'))).toBe(false);
    expect(sqlCalls().some((sql) => sql.includes('DELETE FROM consulting_proposal_exclusions'))).toBe(false);
  });

  test('draft edit: a reassignment landing first is a 403 and items are untouched', async () => {
    routeProposals({
      lockedReferral: { ...referral, consultant_assigned_id: OTHER_CONSULTANT_ID },
    });
    const res = mockRes();
    await proposalCtrl.updateProposal(
      {
        params: { requestId: REQUEST_ID, proposalId: '2' },
        body: { title: 'New terms', deliverables: [{ title: 'Plan' }], exclusions: [] },
        user: { id: CONSULTANT_ID, role: 'customer' },
      },
      res,
    );
    expect(res.statusCode).toBe(403);
    expect(sqlCalls().some((sql) => sql.includes('DELETE FROM consulting_proposal_deliverables'))).toBe(false);
  });

  test('send: a conflict declared after the pre-read blocks inside the transaction', async () => {
    routeProposals({
      conflict: true,
      lockedReferral: { ...referral, consultant_assignment_status: 'discovery_scheduled' },
    });
    const res = mockRes();
    await proposalCtrl.sendProposal(
      { params: { requestId: REQUEST_ID, proposalId: '2' }, body: {}, user: { id: CONSULTANT_ID, role: 'customer' } },
      res,
    );
    expect(res.statusCode).toBe(409);
    expect(res.body.error).toBe('conflict_declared');
    expect(sqlCalls().some((sql) => sql.includes("SET status = 'sent'"))).toBe(false);
    // The referral row was locked before the gate ran.
    const lockIndex = sqlCalls().findIndex((sql) => sql.includes('FOR UPDATE') && sql.includes('consulting_requests'));
    const conflictIndex = sqlCalls().findIndex((sql) => sql.includes('consulting_request_conflicts'));
    expect(lockIndex).toBeGreaterThanOrEqual(0);
    expect(conflictIndex).toBeGreaterThan(lockIndex);
  });

  test('send: the referral update is status and assignee guarded', async () => {
    routeProposals({
      lockedReferral: { ...referral, consultant_assignment_status: 'discovery_scheduled' },
    });
    const res = mockRes();
    await proposalCtrl.sendProposal(
      { params: { requestId: REQUEST_ID, proposalId: '2' }, body: {}, user: { id: CONSULTANT_ID, role: 'customer' } },
      res,
    );
    expect(res.statusCode).toBe(200);
    const update = mockQuery.mock.calls.find(
      ([sql]) => String(sql).includes("consultant_assignment_status = 'proposal_sent'"),
    );
    expect(String(update[0])).toContain('consultant_assigned_id = $2');
    expect(String(update[0])).toContain('consultant_assignment_status = $3');
    expect(update[1]).toEqual([REQUEST_ID, CONSULTANT_ID, 'discovery_scheduled']);
  });

  test('approve: a grant revoked after send blocks approval (eligibility recheck)', async () => {
    routeProposals();
    checkPayingAccess.mockResolvedValue({ allowed: false });
    const res = mockRes();
    await proposalCtrl.approveProposal(
      {
        params: { requestId: REQUEST_ID, proposalId: '1' },
        body: { version: 1 },
        user: { id: CLIENT_ID, role: 'customer', email: 'client@example.invalid' },
      },
      res,
    );
    expect(res.statusCode).toBe(409);
    expect(res.body.code).toBe('consultant_access_inactive');
    expect(sqlCalls().some((sql) => sql.includes("SET status = 'approved'"))).toBe(false);
  });

  test('approve: a proposal left by a prior consultant is not approvable', async () => {
    routeProposals({
      lockedProposal: { ...sent, consultant_id: OTHER_CONSULTANT_ID },
    });
    const res = mockRes();
    await proposalCtrl.approveProposal(
      {
        params: { requestId: REQUEST_ID, proposalId: '1' },
        body: { version: 1 },
        user: { id: CLIENT_ID, role: 'customer', email: 'client@example.invalid' },
      },
      res,
    );
    expect(res.statusCode).toBe(409);
    expect(sqlCalls().some((sql) => sql.includes("SET status = 'approved'"))).toBe(false);
  });

  test('approve: an eligible consultant with a clear conflict engages', async () => {
    routeProposals();
    const res = mockRes();
    await proposalCtrl.approveProposal(
      {
        params: { requestId: REQUEST_ID, proposalId: '1' },
        body: { version: 1 },
        user: { id: CLIENT_ID, role: 'customer', email: 'client@example.invalid' },
      },
      res,
    );
    expect(res.statusCode).toBe(200);
    const update = mockQuery.mock.calls.find(
      ([sql]) => String(sql).includes("consultant_assignment_status = 'engaged'"),
    );
    expect(String(update[0])).toContain('consultant_assigned_id = $2');
    expect(update[1]).toEqual([REQUEST_ID, CONSULTANT_ID]);
  });
});
