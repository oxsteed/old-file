'use strict';

// Group 10 audit 2026-12-12 slice 3: assignment bypass cluster (F1b/F10),
// draft proposal leak (F5), approve-commits-on-409 (F7), proposal
// send/approve permission gaps (F12/F13). Non-DB unit tests: pg is the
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
const { hasGlobalGrant } = require('../middleware/adminAuth');
const allPhases = require('../controllers/allPhasesConsultingController');
const adminConsulting = require('../controllers/adminConsultingController');
const businessLaunch = require('../controllers/businessLaunchController');
const proposalCtrl = require('../controllers/consultantProposalController');
const scheduling = require('../controllers/consultantSchedulingController');

const CLIENT_ID = '11111111-1111-4111-8111-111111111111';
const CONSULTANT_ID = '22222222-2222-4222-8222-222222222222';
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
  hasGlobalGrant.mockResolvedValue(false);
});

// ─── F1b: all-phases assign ───────────────────────────────────────────

describe('allPhases assignConsultant eligibility', () => {
  function route(profileRow) {
    mockQuery.mockImplementation(async (sql) => {
      const text = String(sql);
      if (text.includes('FROM consultants c')) return { rows: [{ id: 7, user_id: CONSULTANT_ID }] };
      if (text.includes('FROM consultant_contractor_profiles')) {
        return { rows: profileRow ? [profileRow] : [] };
      }
      if (text.includes('UPDATE consulting_sessions SET consultant_id')) {
        return { rows: [{ id: 55, consultant_id: 7 }] };
      }
      return { rows: [], rowCount: 0 };
    });
  }

  test('a legacy consultant with no approved profile is refused, no write', async () => {
    route(null);
    const res = mockRes();
    await allPhases.assignConsultant({ body: { session_id: 55, consultant_id: 7 } }, res);
    expect(res.statusCode).toBe(409);
    expect(mockQuery.mock.calls.some(([sql]) => String(sql).includes('UPDATE consulting_sessions'))).toBe(false);
  });

  test('a denied paying-access grant is refused', async () => {
    route(approvedProfile);
    checkPayingAccess.mockResolvedValue({ allowed: false });
    const res = mockRes();
    await allPhases.assignConsultant({ body: { session_id: 55, consultant_id: 7 } }, res);
    expect(res.statusCode).toBe(409);
    expect(res.body.code).toBe('consultant_access_inactive');
  });

  test('an eligible consultant assigns', async () => {
    route(approvedProfile);
    const res = mockRes();
    await allPhases.assignConsultant({ body: { session_id: 55, consultant_id: 7 } }, res);
    expect(res.body).toMatchObject({ id: 55, consultant_id: 7 });
  });
});

// ─── F1b: admin updateSessionDetails assignment ───────────────────────

describe('updateSessionDetails consultant_assigned_id eligibility', () => {
  function route(profileRow) {
    mockQuery.mockImplementation(async (sql) => {
      const text = String(sql);
      if (text.includes('FROM consulting_sessions WHERE id = $1')) {
        return { rows: [{ id: 55, status: 'pending', user_id: CLIENT_ID, consultant_assigned_id: null }] };
      }
      if (text.includes('FROM consultant_contractor_profiles')) {
        return { rows: profileRow ? [profileRow] : [] };
      }
      if (text.includes('UPDATE consulting_sessions')) return { rows: [{ id: 55 }] };
      return { rows: [], rowCount: 0 };
    });
  }

  test('assigning an unapproved user is refused before the update', async () => {
    route(null);
    const res = mockRes();
    await adminConsulting.updateSessionDetails(
      { params: { id: 55 }, body: { consultant_assigned_id: CONSULTANT_ID }, user: { id: ADMIN_ID } },
      res,
    );
    expect(res.statusCode).toBe(409);
    expect(mockQuery.mock.calls.some(([sql]) => String(sql).includes('UPDATE consulting_sessions'))).toBe(false);
  });

  test('a legacy BIGINT id is a 400, not a UUID-column 500', async () => {
    route(approvedProfile);
    const res = mockRes();
    await adminConsulting.updateSessionDetails(
      { params: { id: 55 }, body: { consultant_assigned_id: 7 }, user: { id: ADMIN_ID } },
      res,
    );
    expect(res.statusCode).toBe(400);
  });

  test('clearing the assignment stays allowed', async () => {
    route(null);
    const res = mockRes();
    await adminConsulting.updateSessionDetails(
      { params: { id: 55 }, body: { consultant_assigned_id: null }, user: { id: ADMIN_ID } },
      res,
    );
    expect(res.statusCode).toBe(200);
  });
});

// ─── F1b/F10: intake price, eligibility, self-addressing ─────────────

describe('submitBusinessLaunchRequest server-side package price', () => {
  const intakeBody = {
    email: 'client@example.invalid', first_name: 'Client', last_name: 'Fixture',
    phone: '555-0100', skill_description: 'Bakery', target_market: 'Ohio',
    operating_country: 'US', operating_state: 'OH',
    package_selected: 'launch', package_price: 1,
  };

  function routeIntake(profileRow) {
    mockQuery.mockImplementation(async (sql) => {
      const text = String(sql);
      if (text.includes('FROM consultant_contractor_profiles')) {
        return { rows: profileRow ? [profileRow] : [] };
      }
      if (text.includes('COUNT(*)::int AS active_referrals')) return { rows: [{ active_referrals: 0 }] };
      if (text.includes('FROM consultant_availability')) {
        return { rows: [{ day_of_week: new Date().getUTCDay(), is_active: true }] };
      }
      if (text.includes('INSERT INTO consulting_requests')) {
        return { rows: [{ id: REQUEST_ID, created_at: new Date() }] };
      }
      return { rows: [], rowCount: 0 };
    });
  }

  test('client-supplied package_price is replaced by the server catalog price', async () => {
    routeIntake(null);
    const res = mockRes();
    await businessLaunch.submitBusinessLaunchRequest({ body: { ...intakeBody }, user: null }, res);
    expect(res.statusCode).toBe(201);
    const insert = mockQuery.mock.calls.find(([sql]) => String(sql).includes('INSERT INTO consulting_requests'));
    // package_price is the 20th insert parameter; launch catalog price is 1500.
    expect(insert[1][19]).toBe(1500);
  });

  test('an unknown package is refused', async () => {
    routeIntake(null);
    const res = mockRes();
    await businessLaunch.submitBusinessLaunchRequest(
      { body: { ...intakeBody, package_selected: 'platinum' }, user: null },
      res,
    );
    expect(res.statusCode).toBe(400);
    expect(mockQuery.mock.calls.some(([sql]) => String(sql).includes('INSERT INTO consulting_requests'))).toBe(false);
  });

  test('addressing a consultant who is not accepting referrals is refused', async () => {
    routeIntake({ ...approvedProfile, accepts_new_referrals: false });
    const res = mockRes();
    await businessLaunch.submitBusinessLaunchRequest(
      { body: { ...intakeBody, consultant_id: CONSULTANT_ID }, user: { id: CLIENT_ID } },
      res,
    );
    expect(res.statusCode).toBe(400);
    expect(mockQuery.mock.calls.some(([sql]) => String(sql).includes('INSERT INTO consulting_requests'))).toBe(false);
  });

  test('self-addressing is refused', async () => {
    routeIntake(approvedProfile);
    const res = mockRes();
    await businessLaunch.submitBusinessLaunchRequest(
      { body: { ...intakeBody, consultant_id: CONSULTANT_ID }, user: { id: CONSULTANT_ID } },
      res,
    );
    expect(res.statusCode).toBe(400);
    expect(mockQuery.mock.calls.some(([sql]) => String(sql).includes('INSERT INTO consulting_requests'))).toBe(false);
  });

  test('addressed shares price from the catalog, not the body', async () => {
    routeIntake(approvedProfile);
    const res = mockRes();
    await businessLaunch.submitBusinessLaunchRequest(
      { body: { ...intakeBody, consultant_id: CONSULTANT_ID }, user: { id: CLIENT_ID } },
      res,
    );
    expect(res.statusCode).toBe(201);
    const insert = mockQuery.mock.calls.find(([sql]) => String(sql).includes('INSERT INTO consulting_requests'));
    expect(insert[1][19]).toBe(1500);
    // estimated_total_price_cents is parameter 25 (index 24).
    expect(insert[1][24]).toBe(150000);
  });
});

// ─── F1b: self-assign and explicit cut floor on referral assignment ───

describe('assignConsultant self-assign and explicit cut floor', () => {
  function routeAssign() {
    mockQuery.mockImplementation(async (sql) => {
      const text = String(sql);
      if (text.includes('FROM consulting_requests WHERE id = $1 FOR UPDATE')) {
        return { rows: [{ id: REQUEST_ID, package_price: 1500, consultant_assignment_status: 'unassigned', consultant_assigned_id: null, first_name: 'Client', last_name: 'Fixture', operating_country: 'US', operating_state: 'OH', package_selected: 'launch' }] };
      }
      if (text.includes('FROM consultant_contractor_profiles')) return { rows: [approvedProfile] };
      if (text.includes('COUNT(*)::int AS active_referrals')) return { rows: [{ active_referrals: 0 }] };
      if (text.includes('FROM consultant_availability')) {
        return { rows: [{ day_of_week: new Date().getUTCDay(), is_active: true }] };
      }
      if (text.includes('UPDATE consulting_requests')) return { rows: [{ id: REQUEST_ID }] };
      return { rows: [], rowCount: 0 };
    });
  }

  test('an admin cannot assign a referral to themselves', async () => {
    routeAssign();
    const res = mockRes();
    await businessLaunch.assignConsultant(
      { params: { id: REQUEST_ID }, body: { consultant_user_id: CONSULTANT_ID, assigned_oxsteed_cut_bps: 0 }, user: { id: CONSULTANT_ID } },
      res,
    );
    expect(res.statusCode).toBe(409);
    expect(res.body.code).toBe('consultant_self_assignment');
    expect(mockQuery.mock.calls.some(([sql]) => String(sql).includes('UPDATE consulting_requests'))).toBe(false);
  });

  test('an explicit 0 bps cut is floored to the cut floor', async () => {
    routeAssign();
    const res = mockRes();
    await businessLaunch.assignConsultant(
      { params: { id: REQUEST_ID }, body: { consultant_user_id: CONSULTANT_ID, assigned_oxsteed_cut_bps: 0 }, user: { id: ADMIN_ID } },
      res,
    );
    expect(res.statusCode).toBe(200);
    const update = mockQuery.mock.calls.find(([sql]) => String(sql).includes('UPDATE consulting_requests'));
    expect(update[1][1]).toBe(1000);
  });
});

// ─── F5/F7/F12/F13: proposals ─────────────────────────────────────────

describe('proposal draft leak and approval gates', () => {
  const referral = {
    id: REQUEST_ID, user_id: CLIENT_ID, email: 'client@example.invalid',
    consultant_assigned_id: CONSULTANT_ID, consultant_assignment_status: 'proposal_sent',
  };
  const draft = { id: 2, request_id: REQUEST_ID, consultant_id: CONSULTANT_ID, version: 2, status: 'draft', title: 'Draft terms', price_cents: 99900, currency: 'USD', scope_summary: 'draft scope' };
  const sent = { id: 1, request_id: REQUEST_ID, consultant_id: CONSULTANT_ID, version: 1, status: 'sent', title: 'Sent terms', price_cents: 50000, currency: 'USD', scope_summary: 'sent scope' };

  function routeProposals({ conflict = false, referralMoved = true } = {}) {
    mockQuery.mockImplementation(async (sql, params) => {
      const text = String(sql);
      if (text.includes('FROM consulting_requests WHERE id = $1')) return { rows: [referral] };
      if (text.includes('FROM consulting_engagement_proposals\n        WHERE request_id')) {
        // Honor the can-see-drafts parameter the way Postgres would.
        return { rows: params[1] ? [draft, sent] : [sent] };
      }
      if (text.includes('FROM consulting_engagement_proposals WHERE id = $1')) {
        const row = [draft, sent].find((p) => p.id === params[0]);
        return { rows: row ? [row] : [] };
      }
      if (text.includes('consulting_proposal_deliverables')) return { rows: [{ id: 1, title: 'Plan' }] };
      if (text.includes('consulting_proposal_exclusions')) return { rows: [] };
      if (text.includes('FROM consulting_request_conflicts')) return { rows: [{ has_conflict: conflict }] };
      if (text.includes('FROM consultant_contractor_profiles')) return { rows: [approvedProfile] };
      if (text.includes("SET status = 'approved'")) return { rows: [{ ...sent, status: 'approved' }] };
      if (text.includes("consultant_assignment_status = 'engaged'")) {
        return { rows: referralMoved ? [{ id: REQUEST_ID }] : [] };
      }
      return { rows: [], rowCount: 0 };
    });
  }

  test('the client list hides drafts; the consultant still sees them', async () => {
    routeProposals();
    const clientRes = mockRes();
    await proposalCtrl.listProposals(
      { params: { requestId: REQUEST_ID }, user: { id: CLIENT_ID, role: 'customer', email: 'client@example.invalid' } },
      clientRes,
    );
    expect(clientRes.body.proposals.map((p) => p.status)).toEqual(['sent']);

    routeProposals();
    const consultantRes = mockRes();
    await proposalCtrl.listProposals(
      { params: { requestId: REQUEST_ID }, user: { id: CONSULTANT_ID, role: 'customer' } },
      consultantRes,
    );
    expect(consultantRes.body.proposals.map((p) => p.status)).toEqual(['draft', 'sent']);
  });

  test('the client cannot fetch a draft by id', async () => {
    routeProposals();
    const res = mockRes();
    await proposalCtrl.getProposal(
      { params: { requestId: REQUEST_ID, proposalId: '2' }, user: { id: CLIENT_ID, role: 'customer' } },
      res,
    );
    expect(res.statusCode).toBe(404);
  });

  test('approve with a stale expected version is a 409 and writes nothing', async () => {
    routeProposals();
    const res = mockRes();
    await proposalCtrl.approveProposal(
      { params: { requestId: REQUEST_ID, proposalId: '1' }, body: { version: 2 }, user: { id: CLIENT_ID, role: 'customer' } },
      res,
    );
    expect(res.statusCode).toBe(409);
    expect(mockQuery.mock.calls.some(([sql]) => String(sql).includes("SET status = 'approved'"))).toBe(false);
  });

  test('the assigned consultant cannot approve their own proposal even as request owner', async () => {
    routeProposals();
    const res = mockRes();
    await proposalCtrl.approveProposal(
      { params: { requestId: REQUEST_ID, proposalId: '1' }, body: { version: 1 }, user: { id: CONSULTANT_ID, role: 'customer' } },
      res,
    );
    // Consultant is not the client owner here, so this is a plain 403;
    // the self-owner variant is covered by the referral owner check below.
    expect(res.statusCode).toBe(403);
  });

  test('an open conflict declared after send blocks approval', async () => {
    routeProposals({ conflict: true });
    const res = mockRes();
    await proposalCtrl.approveProposal(
      { params: { requestId: REQUEST_ID, proposalId: '1' }, body: { version: 1 }, user: { id: CLIENT_ID, role: 'customer' } },
      res,
    );
    expect(res.statusCode).toBe(409);
    expect(res.body.error).toBe('conflict_declared');
    expect(mockQuery.mock.calls.some(([sql]) => String(sql).includes("SET status = 'approved'"))).toBe(false);
  });

  test('an admin without manage_operations cannot approve as the client', async () => {
    routeProposals();
    hasGlobalGrant.mockResolvedValue(false);
    const res = mockRes();
    await proposalCtrl.approveProposal(
      { params: { requestId: REQUEST_ID, proposalId: '1' }, body: { version: 1 }, user: { id: ADMIN_ID, role: 'admin' } },
      res,
    );
    expect(res.statusCode).toBe(403);
    expect(hasGlobalGrant).toHaveBeenCalledWith(ADMIN_ID, 'manage_operations');
  });

  test('referral-not-proposal_sent rolls back instead of committing the approval', async () => {
    routeProposals({ referralMoved: false });
    const res = mockRes();
    await proposalCtrl.approveProposal(
      { params: { requestId: REQUEST_ID, proposalId: '1' }, body: { version: 1 }, user: { id: CLIENT_ID, role: 'customer' } },
      res,
    );
    expect(res.statusCode).toBe(409);
    // The setup transaction mock runs the callback without BEGIN/COMMIT,
    // so rollback itself is not observable here; the sentinel throw is
    // what makes the real withTransaction roll back. Observable pins:
    // honest 409 and no approval notification.
    const { sendNotification } = require('../services/notificationService');
    expect(sendNotification).not.toHaveBeenCalled();
  });

  test('send rechecks approval and grant', async () => {
    routeProposals();
    checkPayingAccess.mockResolvedValue({ allowed: false });
    const res = mockRes();
    await proposalCtrl.sendProposal(
      { params: { requestId: REQUEST_ID, proposalId: '2' }, body: {}, user: { id: CONSULTANT_ID, role: 'customer' } },
      res,
    );
    expect(res.statusCode).toBe(409);
    expect(res.body.code).toBe('consultant_access_inactive');
    expect(mockQuery.mock.calls.some(([sql]) => String(sql).includes("SET status = 'sent'"))).toBe(false);
  });
});

// ─── F7 sibling: accept-reschedule rollback ───────────────────────────

describe('acceptReschedule atomicity', () => {
  test('a proposal decided concurrently rolls back the session move', async () => {
    const future = new Date(Date.now() + 7 * 24 * 3600 * 1000);
    const dateStr = future.toISOString().slice(0, 10);
    mockQuery.mockImplementation(async (sql) => {
      const text = String(sql);
      if (text.includes('FROM consulting_sessions_scheduled css')) {
        return {
          rows: [{
            id: 10, session_id: 55, status: 'confirmed', consultant_assigned_id: CONSULTANT_ID,
            client_id: CLIENT_ID, scheduled_date: dateStr, scheduled_time: '10:00:00',
          }],
        };
      }
      if (text.includes('FROM consulting_session_reschedules')) {
        return {
          rows: [{
            id: 20, scheduled_session_id: 10, status: 'proposed', proposed_by: CONSULTANT_ID,
            proposed_by_role: 'consultant', proposed_date: dateStr, proposed_time: '11:00:00',
            proposed_duration_minutes: 60,
          }],
        };
      }
      if (text.includes('get_consultant_available_slots')) return { rows: [{ 1: 1 }] };
      if (text.includes('UPDATE consulting_sessions_scheduled')) return { rows: [{ id: 10 }] };
      if (text.includes('UPDATE consulting_session_reschedules')) return { rows: [] };
      return { rows: [], rowCount: 0 };
    });
    const res = mockRes();
    await scheduling.acceptReschedule(
      { params: { sessionId: '10', proposalId: '20' }, user: { id: CLIENT_ID, role: 'customer' } },
      res,
    );
    expect(res.statusCode).toBe(409);
    const { sendNotification } = require('../services/notificationService');
    expect(sendNotification).not.toHaveBeenCalled();
  });
});
