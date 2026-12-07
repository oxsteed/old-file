'use strict';

// Dec 6 Group 10 audit cycle, slice B:
// - G10-19: profile approval decisions get an audit row, a pending-only
//   transition restriction, and a consultant notification (in-app + email).
// - G10-A1: an admin cannot decide their own below-floor cut request.
// - G10-A2: cut decisions notify the consultant with the decision note.

const { mockQuery, resetMocks } = require('./setup');

jest.mock('../services/auditService', () => ({
  logAdminAction: jest.fn().mockResolvedValue(undefined),
}));
jest.mock('../services/notificationService', () => ({
  sendNotification: jest.fn().mockResolvedValue({ success: true }),
}));
jest.mock('../utils/email', () => ({
  sendEmail: jest.fn().mockResolvedValue({}),
}));
jest.mock('../utils/emailTemplate', () => ({
  renderOxSteedEmail: jest.fn().mockReturnValue({ html: '<p>hi</p>', text: 'hi' }),
}));
jest.mock('../services/access/consultantGate', () => ({
  checkPayingAccess: jest.fn().mockResolvedValue({ allowed: true }),
}));

const { logAdminAction } = require('../services/auditService');
const { sendNotification } = require('../services/notificationService');
const { sendEmail } = require('../utils/email');
const {
  decideConsultantProfileApproval,
  decideCutRequest,
} = require('../controllers/consultantNetworkController');

function res() {
  const r = { statusCode: 200 };
  r.status = jest.fn((c) => { r.statusCode = c; return r; });
  r.json = jest.fn((b) => { r.body = b; return r; });
  return r;
}

const CONSULTANT_ID = '11111111-1111-4111-8111-111111111111';
const OTHER_ADMIN = '22222222-2222-4222-8222-222222222222';

beforeEach(() => {
  resetMocks();
  jest.clearAllMocks();
});

function routeProfileDecision({ currentStatus, contact = true }) {
  mockQuery.mockImplementation(async (sql) => {
    const t = String(sql);
    if (t === 'BEGIN' || t === 'COMMIT' || t === 'ROLLBACK') return { rows: [] };
    if (t.includes('SELECT approval_status FROM consultant_contractor_profiles')) {
      return { rows: currentStatus == null ? [] : [{ approval_status: currentStatus }] };
    }
    if (t.includes('SET approval_status')) {
      return { rows: [{ user_id: CONSULTANT_ID, approval_status: 'approved', approval_note: 'Looks good' }] };
    }
    if (t.includes('SELECT email, first_name FROM users')) {
      return { rows: contact ? [{ email: 'consultant@example.invalid', first_name: 'Carmen' }] : [] };
    }
    return { rows: [] };
  });
}

function routeCutDecision({ consultantId, status = 'pending', requestedCutBps = 0 }) {
  mockQuery.mockImplementation(async (sql) => {
    const t = String(sql);
    if (t === 'BEGIN' || t === 'COMMIT' || t === 'ROLLBACK') return { rows: [] };
    if (t.includes('FROM consultant_cut_requests WHERE id')) {
      return { rows: [{ id: 12, consultant_id: consultantId, requested_cut_bps: requestedCutBps, status }] };
    }
    if (t.includes('SELECT default_oxsteed_cut_bps')) {
      return { rows: [{ default_oxsteed_cut_bps: 2000, cut_below_floor_approved_bps: null }] };
    }
    if (t.includes('UPDATE consultant_cut_requests')) {
      return { rows: [{ id: 12, consultant_id: consultantId, requested_cut_bps: requestedCutBps, status: 'approved', decision_note: 'Fair rate' }] };
    }
    if (t.includes('UPDATE consultant_contractor_profiles')) {
      return { rows: [{ user_id: consultantId, default_oxsteed_cut_bps: requestedCutBps }] };
    }
    if (t.includes('INSERT INTO consultant_cut_audit')) return { rows: [] };
    if (t.includes('SELECT email, first_name FROM users')) {
      return { rows: [{ email: 'consultant@example.invalid', first_name: 'Carmen' }] };
    }
    return { rows: [] };
  });
}

describe('decideConsultantProfileApproval (G10-19)', () => {
  test('approving a pending profile audits and notifies the consultant', async () => {
    routeProfileDecision({ currentStatus: 'pending' });
    const r = res();
    await decideConsultantProfileApproval(
      { params: { userId: CONSULTANT_ID }, body: { action: 'approve', note: 'Looks good' }, user: { id: OTHER_ADMIN, role: 'admin' } },
      r,
    );
    expect(r.statusCode).toBe(200);
    expect(r.body).toMatchObject({ profile: expect.objectContaining({ approval_status: 'approved' }) });
    expect(logAdminAction).toHaveBeenCalledWith(expect.objectContaining({
      adminId: OTHER_ADMIN,
      action: 'consultant_profile_approved',
      targetType: 'consultant',
      targetId: CONSULTANT_ID,
      throwOnError: true,
    }));
    expect(logAdminAction.mock.calls[0][0].before).toEqual({ approval_status: 'pending' });
    expect(sendNotification).toHaveBeenCalledWith(expect.objectContaining({
      userId: CONSULTANT_ID,
      type: 'consultant_profile_approved',
      action_url: '/consulting/contractor-dashboard',
      idempotencyKey: `consultant-profile-approve:${CONSULTANT_ID}`,
    }));
    expect(sendEmail).toHaveBeenCalledWith(expect.objectContaining({
      to: 'consultant@example.invalid',
      subject: 'Your consultant profile was approved',
    }));
  });

  test('declining a non-pending profile 409s and notifies nobody', async () => {
    routeProfileDecision({ currentStatus: 'approved' });
    const r = res();
    await decideConsultantProfileApproval(
      { params: { userId: CONSULTANT_ID }, body: { action: 'decline', note: 'No' }, user: { id: OTHER_ADMIN, role: 'admin' } },
      r,
    );
    expect(r.statusCode).toBe(409);
    expect(r.body).toMatchObject({ error: 'Consultant profile is already approved.' });
    expect(logAdminAction).not.toHaveBeenCalled();
    expect(sendNotification).not.toHaveBeenCalled();
    expect(sendEmail).not.toHaveBeenCalled();
  });

  test('a missing profile 404s', async () => {
    routeProfileDecision({ currentStatus: null });
    const r = res();
    await decideConsultantProfileApproval(
      { params: { userId: CONSULTANT_ID }, body: { action: 'approve' }, user: { id: OTHER_ADMIN, role: 'admin' } },
      r,
    );
    expect(r.statusCode).toBe(404);
    expect(sendNotification).not.toHaveBeenCalled();
  });
});

describe('decideCutRequest (G10-A1, G10-A2)', () => {
  test('an admin deciding their own cut request 409s and changes nothing', async () => {
    routeCutDecision({ consultantId: OTHER_ADMIN });
    const r = res();
    await decideCutRequest(
      { params: { requestId: '12' }, body: { action: 'approve', note: 'Mine' }, user: { id: OTHER_ADMIN, role: 'admin' } },
      r,
    );
    expect(r.statusCode).toBe(409);
    expect(r.body).toMatchObject({ error: 'You cannot decide your own cut request.', code: 'cut_self_decision' });
    expect(mockQuery).not.toHaveBeenCalledWith(expect.stringContaining('UPDATE consultant_cut_requests'), expect.anything());
    expect(mockQuery).not.toHaveBeenCalledWith(expect.stringContaining('INSERT INTO consultant_cut_audit'), expect.anything());
    // The blocked attempt itself is audit-visible.
    expect(logAdminAction).toHaveBeenCalledWith(expect.objectContaining({
      action: 'consultant_cut_self_decision_blocked',
      targetId: OTHER_ADMIN,
    }));
    expect(sendNotification).not.toHaveBeenCalled();
    expect(sendEmail).not.toHaveBeenCalled();
  });

  test('another admin approving notifies the consultant with the decision', async () => {
    routeCutDecision({ consultantId: CONSULTANT_ID });
    const r = res();
    await decideCutRequest(
      { params: { requestId: '12' }, body: { action: 'approve', note: 'Fair rate' }, user: { id: OTHER_ADMIN, role: 'admin' } },
      r,
    );
    expect(r.statusCode).toBe(200);
    expect(mockQuery).toHaveBeenCalledWith(
      expect.stringContaining('INSERT INTO consultant_cut_audit'), expect.anything(),
    );
    expect(sendNotification).toHaveBeenCalledWith(expect.objectContaining({
      userId: CONSULTANT_ID,
      type: 'consultant_cut_approved',
      action_url: '/consulting/contractor-dashboard',
      idempotencyKey: 'consultant-cut-approve:12',
    }));
    expect(sendNotification.mock.calls[0][0].data).toMatchObject({
      request_id: 12, requested_cut_bps: 0, decision_note: 'Fair rate',
    });
    expect(sendEmail).toHaveBeenCalledWith(expect.objectContaining({
      to: 'consultant@example.invalid',
      subject: 'Your below-floor cut request was approved',
    }));
  });

  test('another admin denying notifies the consultant and leaves the cut alone', async () => {
    routeCutDecision({ consultantId: CONSULTANT_ID });
    // Deny path: the UPDATE returns a denied row instead of approved.
    mockQuery.mockImplementation(async (sql) => {
      const t = String(sql);
      if (t === 'BEGIN' || t === 'COMMIT' || t === 'ROLLBACK') return { rows: [] };
      if (t.includes('FROM consultant_cut_requests WHERE id')) {
        return { rows: [{ id: 12, consultant_id: CONSULTANT_ID, requested_cut_bps: 0, status: 'pending' }] };
      }
      if (t.includes('SELECT default_oxsteed_cut_bps')) {
        return { rows: [{ default_oxsteed_cut_bps: 2000, cut_below_floor_approved_bps: null }] };
      }
      if (t.includes('UPDATE consultant_cut_requests')) {
        return { rows: [{ id: 12, consultant_id: CONSULTANT_ID, requested_cut_bps: 0, status: 'denied', decision_note: 'Too low' }] };
      }
      if (t.includes('INSERT INTO consultant_cut_audit')) return { rows: [] };
      if (t.includes('SELECT email, first_name FROM users')) {
        return { rows: [{ email: 'consultant@example.invalid', first_name: 'Carmen' }] };
      }
      return { rows: [] };
    });
    const r = res();
    await decideCutRequest(
      { params: { requestId: '12' }, body: { action: 'deny', note: 'Too low' }, user: { id: OTHER_ADMIN, role: 'admin' } },
      r,
    );
    expect(r.statusCode).toBe(200);
    expect(mockQuery).not.toHaveBeenCalledWith(
      expect.stringContaining('UPDATE consultant_contractor_profiles'), expect.anything(),
    );
    expect(sendNotification).toHaveBeenCalledWith(expect.objectContaining({
      userId: CONSULTANT_ID,
      type: 'consultant_cut_denied',
      idempotencyKey: 'consultant-cut-deny:12',
    }));
    expect(sendEmail).toHaveBeenCalledWith(expect.objectContaining({
      to: 'consultant@example.invalid',
      subject: 'Your below-floor cut request was denied',
    }));
  });
});
