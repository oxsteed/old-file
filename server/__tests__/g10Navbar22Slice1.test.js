'use strict';

/**
 * Audit auto-fix 2026-12-12 group 10 slice 1 (findings 1, 4-part, 5, 7, 8):
 * referral transition allowlist + decline clearing, consultant profile
 * self-decision block, mandatory conflict declaration with append-only
 * history, declined reapply / approved revoke, directory grant predicate.
 */

const fs = require('fs');
const path = require('path');
const { mockQuery, resetMocks } = require('./setup');

jest.mock('../services/auditService', () => ({
  logAdminAction: jest.fn().mockResolvedValue(undefined),
}));
jest.mock('../services/notificationService', () => ({
  sendNotification: jest.fn().mockResolvedValue({ success: true }),
}));
jest.mock('../utils/email', () => ({
  sendEmail: jest.fn().mockResolvedValue({ success: true }),
}));
jest.mock('../utils/emailTemplate', () => ({
  renderOxSteedEmail: jest.fn().mockReturnValue({ html: '<p>hi</p>', text: 'hi' }),
}));
jest.mock('../services/access/consultantGate', () => ({
  checkPayingAccess: jest.fn().mockResolvedValue({ allowed: true }),
}));
jest.mock('../services/supportNotificationService', () => ({
  notifySupportStaff: jest.fn().mockResolvedValue(undefined),
}));

const { logAdminAction } = require('../services/auditService');
const { sendEmail } = require('../utils/email');
const { notifySupportStaff } = require('../services/supportNotificationService');
const network = require('../controllers/consultantNetworkController');
const screening = require('../controllers/consultantScreeningController');

const CONSULTANT = '11111111-1111-4111-8111-111111111111';
const ADMIN = '22222222-2222-4222-8222-222222222222';
const REQUEST = '33333333-3333-4333-8333-333333333333';

function res() {
  const r = { statusCode: 200 };
  r.status = jest.fn((c) => { r.statusCode = c; return r; });
  r.json = jest.fn((b) => { r.body = b; return r; });
  return r;
}

beforeEach(() => {
  resetMocks();
  jest.clearAllMocks();
});

// Route the mocked pg queries for updateMyReferral. `declaration` is the
// conflict row (null = none on file).
function routeReferral({ current, declaration = { has_conflict: false } }) {
  mockQuery.mockImplementation(async (sql, params) => {
    const t = String(sql);
    if (['BEGIN', 'COMMIT', 'ROLLBACK'].includes(t)) return { rows: [] };
    if (t.includes('FROM consulting_requests') && t.includes('FOR UPDATE')) {
      return { rows: [{ consultant_assignment_status: current }] };
    }
    if (t.includes('FROM consulting_request_conflicts')) {
      return { rows: declaration ? [declaration] : [] };
    }
    if (t.includes('FROM consulting_request_referral_log')) {
      return { rows: [{ previous_status: 'discovery_scheduled' }] };
    }
    if (t.includes('UPDATE consulting_requests')) {
      return { rows: [{ id: REQUEST, consultant_assignment_status: params[0] }] };
    }
    if (t.includes('SELECT email, first_name, last_name FROM consulting_requests')) {
      return { rows: [{ email: 'client@example.invalid', first_name: 'Ana', last_name: 'Client' }] };
    }
    if (t.includes('FROM consultant_contractor_profiles p')) {
      return { rows: [{ home_city: 'Springfield', specialties: ['Ops'], first_name: 'Carmen', last_name: 'Consultant' }] };
    }
    return { rows: [] };
  });
}

async function patchReferral(status) {
  const r = res();
  await network.updateMyReferral(
    { params: { requestId: REQUEST }, body: { consultant_assignment_status: status }, user: { id: CONSULTANT, role: 'consultant' } },
    r,
  );
  return r;
}

function referralUpdates() {
  return mockQuery.mock.calls.filter(([sql]) => String(sql).includes('UPDATE consulting_requests'));
}

describe('finding 1 referral transition allowlist', () => {
  test.each([
    ['assigned', 'engaged'],
    ['assigned', 'won'],
    ['assigned', 'completed'],
    ['assigned', 'proposal_sent'],
    ['proposal_sent', 'engaged'],
    ['completed', 'assigned'],
    ['lost', 'engaged'],
    ['declined', 'intro_pending'],
    ['intro_pending', 'completed'],
  ])('%s -> %s is refused 409 and writes nothing', async (current, next) => {
    routeReferral({ current });
    const r = await patchReferral(next);
    expect(r.statusCode).toBe(409);
    expect(r.body.code).toBe('invalid_referral_transition');
    expect(referralUpdates()).toHaveLength(0);
  });

  test.each([
    ['assigned', 'intro_pending'],
    ['intro_pending', 'intro_sent'],
    ['intro_sent', 'discovery_scheduled'],
    ['engaged', 'won'],
    ['won', 'completed'],
    ['engaged', 'completed'],
    ['intro_sent', 'paused'],
    ['intro_sent', 'lost'],
  ])('%s -> %s is allowed with a clear declaration', async (current, next) => {
    routeReferral({ current });
    const r = await patchReferral(next);
    expect(r.statusCode).toBe(200);
    expect(referralUpdates()).toHaveLength(1);
  });

  test('same-status note save stays allowed from a terminal state', async () => {
    routeReferral({ current: 'completed', declaration: null });
    const r = await patchReferral('completed');
    expect(r.statusCode).toBe(200);
  });

  test('paused resumes only to the stage it paused from', async () => {
    routeReferral({ current: 'paused' });
    const ok = await patchReferral('discovery_scheduled');
    expect(ok.statusCode).toBe(200);
    routeReferral({ current: 'paused' });
    const bad = await patchReferral('engaged');
    expect(bad.statusCode).toBe(409);
    expect(bad.body.code).toBe('invalid_referral_transition');
  });

  test('decline clears assignment and shares and tells the client and staff', async () => {
    routeReferral({ current: 'assigned', declaration: null });
    const r = await patchReferral('declined');
    expect(r.statusCode).toBe(200);
    const [sql] = referralUpdates()[0];
    expect(sql).toContain('consultant_assigned_id = CASE WHEN $7::boolean THEN NULL');
    expect(sql).toContain('estimated_consultant_share_cents = CASE WHEN $7::boolean THEN NULL');
    expect(sql).toContain('estimated_oxsteed_share_cents = CASE WHEN $7::boolean THEN NULL');
    expect(notifySupportStaff).toHaveBeenCalledWith(expect.objectContaining({
      type: 'consulting_referral_declined',
    }));
    expect(sendEmail).toHaveBeenCalledWith(expect.objectContaining({
      to: 'client@example.invalid',
    }));
  });
});

describe('finding 5 mandatory conflict declaration (D-2065)', () => {
  test('accepting without a declaration on file is refused fail-closed', async () => {
    routeReferral({ current: 'assigned', declaration: null });
    const r = await patchReferral('intro_pending');
    expect(r.statusCode).toBe(409);
    expect(r.body.code).toBe('conflict_declaration_required');
    expect(referralUpdates()).toHaveLength(0);
  });

  test('an open conflict blocks forward moves', async () => {
    routeReferral({ current: 'intro_sent', declaration: { has_conflict: true } });
    const r = await patchReferral('discovery_scheduled');
    expect(r.statusCode).toBe(409);
    expect(r.body.code).toBe('conflict_declared');
  });

  test('declining needs no declaration', async () => {
    routeReferral({ current: 'assigned', declaration: null });
    const r = await patchReferral('declined');
    expect(r.statusCode).toBe(200);
  });

  test('shared helper distinguishes missing, open, and clear', async () => {
    const clientFor = (row) => ({ query: jest.fn().mockResolvedValue({ rows: row ? [row] : [] }) });
    await expect(screening.requireClearConflictDeclaration(clientFor(null), REQUEST, CONSULTANT))
      .resolves.toMatchObject({ ok: false, code: 'conflict_declaration_required' });
    await expect(screening.requireClearConflictDeclaration(clientFor({ has_conflict: true }), REQUEST, CONSULTANT))
      .resolves.toMatchObject({ ok: false, code: 'conflict_declared' });
    await expect(screening.requireClearConflictDeclaration(clientFor({ has_conflict: false }), REQUEST, CONSULTANT))
      .resolves.toMatchObject({ ok: true });
  });

  function routeConflict({ existing }) {
    mockQuery.mockImplementation(async (sql, params) => {
      const t = String(sql);
      if (['BEGIN', 'COMMIT', 'ROLLBACK'].includes(t)) return { rows: [] };
      if (t.includes('FROM consulting_requests WHERE id')) {
        return { rows: [{ id: REQUEST, consultant_assigned_id: CONSULTANT, consultant_assignment_status: 'intro_sent', email: 'c@example.invalid' }] };
      }
      if (t.includes('FROM consulting_request_conflicts') && t.includes('FOR UPDATE')) {
        return { rows: existing ? [existing] : [] };
      }
      if (t.includes('INSERT INTO consulting_request_conflicts')) {
        return { rows: [{ has_conflict: params[2], description: params[3] }] };
      }
      return { rows: [] };
    });
  }

  async function postConflict(body) {
    const r = res();
    await screening.upsertConflictDeclaration(
      { params: { requestId: REQUEST }, body, user: { id: CONSULTANT, role: 'consultant' } },
      r,
    );
    return r;
  }

  test('clearing an open conflict without a reason is refused', async () => {
    routeConflict({ existing: { has_conflict: true, description: 'Competing client in same market' } });
    const r = await postConflict({ has_conflict: false, description: '' });
    expect(r.statusCode).toBe(400);
    expect(r.body.code).toBe('conflict_clearance_reason_required');
    expect(mockQuery.mock.calls.some(([sql]) => String(sql).includes('INSERT INTO consulting_request_conflicts'))).toBe(false);
  });

  test('clearing with a reason writes append-only history with who and why', async () => {
    routeConflict({ existing: { has_conflict: true, description: 'Competing client in same market' } });
    const r = await postConflict({
      has_conflict: false,
      description: '',
      clearance_reason: 'The competing engagement ended last week',
    });
    expect(r.statusCode).toBe(200);
    const history = mockQuery.mock.calls.find(([sql]) => String(sql).includes('INSERT INTO consulting_request_conflict_history'));
    expect(history).toBeDefined();
    expect(history[1]).toEqual(expect.arrayContaining([
      REQUEST, CONSULTANT, CONSULTANT, true, false, 'The competing engagement ended last week',
    ]));
  });

  test('a first clear declaration also lands in history', async () => {
    routeConflict({ existing: null });
    const r = await postConflict({ has_conflict: false });
    expect(r.statusCode).toBe(200);
    expect(mockQuery.mock.calls.some(([sql]) => String(sql).includes('INSERT INTO consulting_request_conflict_history'))).toBe(true);
  });
});

function routeProfileDecision({ currentStatus }) {
  mockQuery.mockImplementation(async (sql, params) => {
    const t = String(sql);
    if (['BEGIN', 'COMMIT', 'ROLLBACK'].includes(t)) return { rows: [] };
    if (t.includes('SELECT approval_status FROM consultant_contractor_profiles')) {
      return { rows: currentStatus == null ? [] : [{ approval_status: currentStatus }] };
    }
    if (t.includes('SET approval_status')) {
      return { rows: [{ user_id: CONSULTANT, approval_status: params[1], approval_decided_at: '2026-12-12T00:00:00.000Z' }] };
    }
    if (t.includes('SELECT email, first_name FROM users')) {
      return { rows: [{ email: 'consultant@example.invalid', first_name: 'Carmen' }] };
    }
    return { rows: [] };
  });
}

async function decide(userId, body, actor = ADMIN) {
  const r = res();
  await network.decideConsultantProfileApproval(
    { params: { userId }, body, user: { id: actor, role: 'admin' } },
    r,
  );
  return r;
}

describe('findings 4 and 7 profile decision guards', () => {
  test('an admin cannot approve their own consultant profile', async () => {
    routeProfileDecision({ currentStatus: 'pending' });
    const r = await decide(ADMIN, { action: 'approve' }, ADMIN);
    expect(r.statusCode).toBe(409);
    expect(r.body.code).toBe('consultant_profile_self_decision');
    expect(mockQuery.mock.calls.some(([sql]) => String(sql).includes('SET approval_status'))).toBe(false);
    expect(logAdminAction).toHaveBeenCalledWith(expect.objectContaining({
      action: 'consultant_profile_self_decision_blocked',
    }));
  });

  test('an admin cannot revoke their own approved profile either', async () => {
    routeProfileDecision({ currentStatus: 'approved' });
    const r = await decide(ADMIN, { action: 'revoke', note: 'Stepping back' }, ADMIN);
    expect(r.statusCode).toBe(409);
    expect(r.body.code).toBe('consultant_profile_self_decision');
  });

  test('revoking an approved profile needs a reason', async () => {
    routeProfileDecision({ currentStatus: 'approved' });
    const r = await decide(CONSULTANT, { action: 'revoke' });
    expect(r.statusCode).toBe(400);
    expect(r.body.code).toBe('revoke_reason_required');
  });

  test('revoking an approved profile lands declined with audit and notice', async () => {
    routeProfileDecision({ currentStatus: 'approved' });
    const r = await decide(CONSULTANT, { action: 'revoke', note: 'Credentials could not be verified' });
    expect(r.statusCode).toBe(200);
    expect(r.body.profile.approval_status).toBe('declined');
    expect(logAdminAction).toHaveBeenCalledWith(expect.objectContaining({
      action: 'consultant_profile_revoked',
      before: { approval_status: 'approved' },
      throwOnError: true,
    }));
    expect(sendEmail).toHaveBeenCalledWith(expect.objectContaining({
      to: 'consultant@example.invalid',
      subject: 'Your consultant profile approval was revoked',
    }));
  });

  test('revoking a pending profile is a 409, decline stays the pending path', async () => {
    routeProfileDecision({ currentStatus: 'pending' });
    const r = await decide(CONSULTANT, { action: 'revoke', note: 'No' });
    expect(r.statusCode).toBe(409);
  });
});

describe('finding 7 declined reapply on material edit', () => {
  function routeUpsert({ approvalStatus, headline }) {
    mockQuery.mockImplementation(async (sql, params) => {
      const t = String(sql);
      if (['BEGIN', 'COMMIT', 'ROLLBACK'].includes(t)) return { rows: [] };
      if (t.includes('FROM users u') && t.includes('LEFT JOIN consultant_contractor_profiles')) {
        return {
          rows: [{
            id: CONSULTANT, first_name: 'Carmen', last_name: 'Consultant',
            headline, bio: 'Bio', home_country: 'US', home_region: 'OH', home_city: 'Springfield',
            coverage_countries: ['US'], coverage_regions: ['OH'], languages: ['en'],
            specialties: ['Ops'], years_experience: 5, default_oxsteed_cut_bps: 2000,
            cut_below_floor_approved_bps: null, minimum_package_price_cents: 50000,
            active_referral_limit: 12, default_meeting_link: null,
            accepts_new_referrals: true, accepts_virtual_consulting: true, is_active: true,
            timezone: 'America/New_York', approval_status: approvalStatus,
          }],
        };
      }
      if (t.includes('INSERT INTO consultant_contractor_profiles')) {
        const reapply = params[params.length - 1] === true;
        return {
          rows: [{
            user_id: CONSULTANT,
            approval_status: approvalStatus === 'declined' && reapply ? 'pending' : approvalStatus,
          }],
        };
      }
      // Cut floor / price floor / referral cap lookups.
      return { rows: [{ value: null }] };
    });
  }

  const baseBody = {
    headline: 'Ops help', bio: 'Bio', home_country: 'US', home_region: 'OH',
    home_city: 'Springfield', coverage_countries: ['US'], coverage_regions: ['OH'],
    languages: ['en'], specialties: ['Ops'], years_experience: 5,
    default_oxsteed_cut_bps: 2000, minimum_package_price_cents: 50000,
    active_referral_limit: 12, timezone: 'America/New_York',
  };

  test('a material edit after decline returns the profile to pending', async () => {
    routeUpsert({ approvalStatus: 'declined', headline: 'Old headline' });
    const r = res();
    await network.upsertMyConsultantProfile(
      { user: { id: CONSULTANT }, body: { ...baseBody, headline: 'New headline with proof' } },
      r,
    );
    expect(r.statusCode).toBe(200);
    expect(r.body.profile.approval_status).toBe('pending');
    const insert = mockQuery.mock.calls.find(([sql]) => String(sql).includes('INSERT INTO consultant_contractor_profiles'));
    expect(String(insert[0])).toContain("approval_status = 'declined'");
    expect(insert[1][insert[1].length - 1]).toBe(true);
  });

  test('a no-change save after decline does not reapply', async () => {
    routeUpsert({ approvalStatus: 'declined', headline: 'Ops help' });
    const r = res();
    await network.upsertMyConsultantProfile(
      { user: { id: CONSULTANT }, body: { ...baseBody } },
      r,
    );
    expect(r.statusCode).toBe(200);
    expect(r.body.profile.approval_status).toBe('declined');
    const insert = mockQuery.mock.calls.find(([sql]) => String(sql).includes('INSERT INTO consultant_contractor_profiles'));
    expect(insert[1][insert[1].length - 1]).toBe(false);
  });
});

describe('finding 8 directory grant predicate', () => {
  test('listPublicConsultants carries the same grant EXISTS as the single profile', async () => {
    mockQuery.mockResolvedValue({ rows: [] });
    const r = res();
    await network.listPublicConsultants({ query: {} }, r);
    const sql = String(mockQuery.mock.calls[0][0]);
    expect(sql).toContain('EXISTS');
    expect(sql).toContain("ag.capability = 'consultant.accept_paying_clients'");
    expect(sql).toContain("ag.subject_key = 'self' AND ag.status = 'active'");
    expect(sql).toContain('ag.expires_at IS NULL OR ag.expires_at > NOW()');
  });

  test('migration for conflict history is additive and append-only shaped', () => {
    const dir = path.join(__dirname, '..', 'migrations');
    const file = fs.readdirSync(dir).find((name) => name.includes('consultant_conflict_history'));
    expect(file).toBeDefined();
    const sql = fs.readFileSync(path.join(dir, file), 'utf8');
    expect(sql).toContain('CREATE TABLE IF NOT EXISTS consulting_request_conflict_history');
    expect(sql).not.toMatch(/DROP TABLE|ALTER TABLE consulting_request_conflicts\s+DROP/);
  });
});
