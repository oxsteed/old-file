'use strict';

// Audit 2026-12-12 Group 10 slice A F9/F10 + slice B B-3, plus the
// support-dispatch stale-reclaim cap. Admin status writes must not bypass
// the deliverable gate, the closeout gate, or settlement: terminal states
// move only through their dedicated endpoints, a refund or cancellation
// voids or holds the unpaid session payable (D-2066, never an automatic
// clawback), and nobody approves or marks paid their own payout.

const fs = require('fs');
const path = require('path');
const { mockQuery, resetMocks } = require('./setup');

jest.mock('../services/auditService', () => ({
  logAdminAction: jest.fn().mockResolvedValue(undefined),
}));
jest.mock('../services/notificationService', () => ({
  sendNotification: jest.fn().mockResolvedValue({ success: true }),
}));
jest.mock('../utils/emailTemplate', () => ({
  renderOxSteedEmail: jest.fn().mockReturnValue({ html: '<p>hi</p>', text: 'hi' }),
}));
jest.mock('../services/externalRefundService', () => ({
  processExternalRefund: jest.fn(),
}));
jest.mock('../services/businessOwner/common', () => ({
  notify: jest.fn().mockResolvedValue(true),
}));

const { logAdminAction } = require('../services/auditService');
const { processExternalRefund } = require('../services/externalRefundService');
const adminCtrl = require('../controllers/adminConsultingController');
const paymentCtrl = require('../controllers/consultingPaymentController');
const payoutService = require('../services/consultantSessionPayoutService');
const dispatch = require('../services/restaurantSupportNotificationDispatch');

const ADMIN_A = '11111111-1111-4111-8111-111111111111';
const ADMIN_B = '22222222-2222-4222-8222-222222222222';
const CONSULTANT = '33333333-3333-4333-8333-333333333333';
const PAYOUT_ID = '44444444-4444-4444-8444-444444444444';

function res() {
  const r = { statusCode: 200 };
  r.status = jest.fn((c) => { r.statusCode = c; return r; });
  r.json = jest.fn((b) => { r.body = b; return r; });
  return r;
}

function route(handlers) {
  mockQuery.mockImplementation(async (sql, params) => {
    const q = String(typeof sql === 'string' ? sql : sql?.text || '');
    for (const [pattern, result] of handlers) {
      if (pattern.test(q)) return typeof result === 'function' ? result(q, params) : result;
    }
    return { rows: [] };
  });
}

function sqlCalls() {
  return mockQuery.mock.calls.map(([sql]) => String(sql));
}

beforeEach(() => {
  resetMocks();
  jest.clearAllMocks();
});

describe('admin status PATCH allowlist (F9)', () => {
  function routeSession(currentStatus) {
    route([
      [/SELECT id, status, user_id, email, first_name, consultant_assigned_id FROM consulting_sessions/,
        { rows: [{ id: 55, status: currentStatus, user_id: 'client-1', email: 'c@example.com', first_name: 'C', consultant_assigned_id: CONSULTANT }] }],
      [/UPDATE consulting_sessions/, (q, params) => ({ rows: [{ id: 55, status: params[0] }] })],
    ]);
  }

  test.each(['completed', 'cancelled', 'archived', 'no_show', 'paused'])(
    'PATCH to %s is refused: dedicated endpoint only, no write',
    async (target) => {
      routeSession('scheduled');
      const r = res();
      await adminCtrl.updateSessionDetails(
        { params: { id: '55' }, body: { status: target }, user: { id: ADMIN_A } }, r,
      );
      expect(r.statusCode).toBe(409);
      expect(r.body.code).toBe('status_dedicated_endpoint_only');
      expect(sqlCalls().some((q) => q.includes('UPDATE consulting_sessions'))).toBe(false);
    },
  );

  test('a cancelled session cannot be un-cancelled through the PATCH', async () => {
    routeSession('cancelled');
    const r = res();
    await adminCtrl.updateSessionDetails(
      { params: { id: '55' }, body: { status: 'scheduled' }, user: { id: ADMIN_A } }, r,
    );
    expect(r.statusCode).toBe(409);
    expect(r.body.code).toBe('invalid_status_transition');
    expect(sqlCalls().some((q) => q.includes('UPDATE consulting_sessions'))).toBe(false);
  });

  test('an unknown status is refused, not written', async () => {
    routeSession('pending');
    const r = res();
    await adminCtrl.updateSessionDetails(
      { params: { id: '55' }, body: { status: 'banana' }, user: { id: ADMIN_A } }, r,
    );
    expect(r.statusCode).toBe(409);
    expect(sqlCalls().some((q) => q.includes('UPDATE consulting_sessions'))).toBe(false);
  });

  test('an allowed transition writes and audits before and after', async () => {
    routeSession('pending');
    const r = res();
    await adminCtrl.updateSessionDetails(
      { params: { id: '55' }, body: { status: 'contacted' }, user: { id: ADMIN_A } }, r,
    );
    expect(r.statusCode).toBe(200);
    expect(logAdminAction).toHaveBeenCalledWith(expect.objectContaining({
      action: 'consulting_session_status_updated',
      before: { status: 'pending' },
      after: { status: 'contacted' },
    }));
  });

  test('the sibling request-status PATCH has the same guard', async () => {
    route([
      [/SELECT status, consultant_assigned_id FROM consulting_sessions/,
        { rows: [{ status: 'scheduled', consultant_assigned_id: CONSULTANT }] }],
    ]);
    const r = res();
    await adminCtrl.updateRequestStatusById(
      { params: { id: '55' }, body: { status: 'completed' }, user: { id: ADMIN_A } }, r,
    );
    expect(r.statusCode).toBe(409);
    expect(r.body.code).toBe('status_dedicated_endpoint_only');
    expect(sqlCalls().some((q) => q.includes('UPDATE consulting_sessions'))).toBe(false);
  });
});

describe('completeSession status guard (F9/B-3)', () => {
  function routeComplete(sessionStatus) {
    route([
      [/SELECT id, status, consultant_assigned_id FROM consulting_sessions WHERE id = \$1 FOR UPDATE/,
        { rows: [{ id: 55, status: sessionStatus, consultant_assigned_id: null }] }],
      [/SELECT id, status, consultant_assigned_id FROM consulting_sessions/,
        { rows: [{ id: 55, status: sessionStatus, consultant_assigned_id: null }] }],
      [/SELECT scheduled_date, scheduled_time, timezone, status/, { rows: [] }],
      [/SELECT status FROM consulting_deliverables/, { rows: [] }],
      [/UPDATE consulting_sessions\s+SET status = 'completed'/, { rows: [{ id: 55, status: 'completed' }] }],
    ]);
  }

  test.each(['cancelled', 'archived', 'no_show', 'completed'])(
    'a %s session cannot be completed or paid',
    async (status) => {
      routeComplete(status);
      const r = res();
      await adminCtrl.completeSession({ params: { sessionId: '55' }, user: { id: ADMIN_A } }, r);
      expect(r.statusCode).toBe(409);
      expect(r.body.code).toBe('session_not_completable');
      expect(sqlCalls().some((q) => q.includes("SET status = 'completed'"))).toBe(false);
    },
  );

  test('completion locks the row and re-checks the checklist inside the transaction', async () => {
    routeComplete('in_progress');
    const r = res();
    await adminCtrl.completeSession({ params: { sessionId: '55' }, user: { id: ADMIN_A } }, r);
    expect(r.statusCode).toBe(200);
    const calls = sqlCalls();
    const lockAt = calls.findIndex((q) => q.includes('FOR UPDATE'));
    const checklistAt = calls.findIndex((q) => q.includes('FROM consulting_deliverables'));
    const updateAt = calls.findIndex((q) => q.includes("SET status = 'completed'"));
    expect(lockAt).toBeGreaterThanOrEqual(0);
    expect(checklistAt).toBeGreaterThan(lockAt);
    expect(updateAt).toBeGreaterThan(checklistAt);
  });
});

describe('session payout self-approval and rechecks (F10/B-3)', () => {
  const payoutRow = (overrides = {}) => ({
    id: PAYOUT_ID, session_id: 55, consulting_payment_id: 7,
    consultant_user_id: CONSULTANT, gross_cents: 50000, oxsteed_cut_bps: 2000,
    consultant_share_cents: 40000, currency_code: 'USD', status: 'pending',
    settlement_type: 'manual', mark_paid_first_approver: null,
    mark_paid_second_approver: null, refund_review_required_at: null,
    created_by: ADMIN_A, created_at: new Date(), updated_at: new Date(),
    ...overrides,
  });

  function routePayout({ payout, sessionStatus = 'completed', paymentStatus = 'completed' }) {
    route([
      [/FROM consulting_session_payouts WHERE id = \$1 FOR UPDATE/, { rows: [payout] }],
      [/FROM consulting_sessions WHERE id = \$1/, { rows: [{ id: 55, status: sessionStatus, status_before_archive: null }] }],
      [/FROM consulting_payments WHERE id = \$1/, { rows: [{ id: 7, status: paymentStatus }] }],
      [/UPDATE consulting_session_payouts/, { rows: [{ ...payout, status: 'paid' }] }],
    ]);
  }

  test('the payout recipient cannot approve their own mark-paid', async () => {
    routePayout({ payout: payoutRow() });
    const r = res();
    await adminCtrl.approveSessionPayoutMarkPaid(
      { params: { payoutId: PAYOUT_ID }, body: {}, user: { id: CONSULTANT } }, r,
    );
    expect(r.statusCode).toBe(409);
    expect(r.body.code).toBe('self_approval_forbidden');
    expect(sqlCalls().some((q) => q.includes('UPDATE consulting_session_payouts'))).toBe(false);
  });

  test('the payout recipient cannot mark their own payout paid', async () => {
    routePayout({ payout: payoutRow({ mark_paid_first_approver: ADMIN_A, mark_paid_second_approver: ADMIN_B }) });
    const r = res();
    await adminCtrl.markSessionPayoutPaid(
      { params: { payoutId: PAYOUT_ID }, body: { method: 'bank_transfer', reference: 'REF-1' }, user: { id: CONSULTANT } }, r,
    );
    expect(r.statusCode).toBe(409);
    expect(r.body.code).toBe('self_approval_forbidden');
  });

  test('mark-paid refuses when the linked payment was refunded', async () => {
    routePayout({
      payout: payoutRow({ mark_paid_first_approver: ADMIN_A, mark_paid_second_approver: ADMIN_B }),
      paymentStatus: 'refunded',
    });
    const r = res();
    await adminCtrl.markSessionPayoutPaid(
      { params: { payoutId: PAYOUT_ID }, body: { method: 'bank_transfer', reference: 'REF-1' }, user: { id: ADMIN_A } }, r,
    );
    expect(r.statusCode).toBe(409);
    expect(r.body.code).toBe('payout_payment_not_completed');
    expect(sqlCalls().some((q) => q.includes("SET status = 'paid'"))).toBe(false);
  });

  test('mark-paid refuses when the session is no longer completed', async () => {
    routePayout({
      payout: payoutRow({ mark_paid_first_approver: ADMIN_A, mark_paid_second_approver: ADMIN_B }),
      sessionStatus: 'cancelled',
    });
    const r = res();
    await adminCtrl.markSessionPayoutPaid(
      { params: { payoutId: PAYOUT_ID }, body: { method: 'bank_transfer', reference: 'REF-1' }, user: { id: ADMIN_A } }, r,
    );
    expect(r.statusCode).toBe(409);
    expect(r.body.code).toBe('payout_session_not_completed');
  });

  test('a refund-review hold blocks approval until an admin clears it', async () => {
    routePayout({ payout: payoutRow({ refund_review_required_at: new Date(), refund_review_reason: 'payment_refunded' }) });
    const r = res();
    await adminCtrl.approveSessionPayoutMarkPaid(
      { params: { payoutId: PAYOUT_ID }, body: {}, user: { id: ADMIN_A } }, r,
    );
    expect(r.statusCode).toBe(409);
    expect(r.body.code).toBe('payout_refund_review_required');
  });

  test('invoice mark-paid approval refuses the session consultant', async () => {
    route([
      [/FROM consulting_invoices WHERE id = \$1 FOR UPDATE/,
        { rows: [{ id: 9, status: 'sent', mark_paid_first_approver: null, mark_paid_second_approver: null, session_scheduled_id: 3 }] }],
      [/FROM consulting_sessions_scheduled css/,
        { rows: [{ id: 3, consultant_assigned_id: CONSULTANT }] }],
    ]);
    const r = res();
    await adminCtrl.approveMarkPaid(
      { params: { invoiceId: '9' }, body: {}, user: { id: CONSULTANT } }, r,
    );
    expect(r.statusCode).toBe(409);
    expect(r.body.code).toBe('self_approval_forbidden');
  });
});

describe('void endpoint (D-2066)', () => {
  const pending = {
    id: PAYOUT_ID, session_id: 55, consultant_user_id: CONSULTANT,
    consultant_share_cents: 40000, currency_code: 'USD', status: 'pending',
    mark_paid_first_approver: null, mark_paid_second_approver: null,
    created_by: ADMIN_A, created_at: new Date(), updated_at: new Date(),
  };

  test('voids a pending payable with a reason and an audit row', async () => {
    route([
      [/FROM consulting_session_payouts WHERE id = \$1 FOR UPDATE/, { rows: [pending] }],
      [/UPDATE consulting_session_payouts/, (q, params) => ({ rows: [{ ...pending, status: 'void', void_reason: params[1], voided_by: params[2] }] })],
    ]);
    const r = res();
    await adminCtrl.voidSessionPayout(
      { params: { payoutId: PAYOUT_ID }, body: { reason: 'Client refunded in full' }, user: { id: ADMIN_A } }, r,
    );
    expect(r.statusCode).toBe(200);
    expect(r.body.status).toBe('void');
    expect(logAdminAction).toHaveBeenCalledWith(expect.objectContaining({
      action: 'consulting_session_payout_voided',
    }));
  });

  test('a reason is required and a paid payable cannot be voided', async () => {
    route([
      [/FROM consulting_session_payouts WHERE id = \$1 FOR UPDATE/, { rows: [{ ...pending, status: 'paid' }] }],
    ]);
    const noReason = res();
    await adminCtrl.voidSessionPayout(
      { params: { payoutId: PAYOUT_ID }, body: {}, user: { id: ADMIN_A } }, noReason,
    );
    expect(noReason.statusCode).toBe(400);
    const paid = res();
    await adminCtrl.voidSessionPayout(
      { params: { payoutId: PAYOUT_ID }, body: { reason: 'x' }, user: { id: ADMIN_A } }, paid,
    );
    expect(paid.statusCode).toBe(409);
    expect(sqlCalls().some((q) => q.includes("status = 'void'"))).toBe(false);
  });
});

describe('refund holds or voids the payable (D-2066)', () => {
  function routeRefund({ payoutStatus, remainingCents }) {
    processExternalRefund.mockResolvedValue({ attempt: { status: 'succeeded', id: 'ra-1' } });
    route([
      [/SUM\(cp\.amount_cents\)/, { rows: [{ remaining_cents: remainingCents }] }],
      [/FROM consulting_payments cp/, { rows: [{ id: 7, status: 'completed', amount_cents: 50000, currency: 'USD', stripe_payment_intent_id: 'pi_1', payer_user_id: 'client-1', session_id: 55 }] }],
      [/UPDATE consulting_payments\s+SET status = 'refunded'/, { rows: [{ id: 7, status: 'refunded' }] }],
      [/FROM consulting_session_payouts\s+WHERE session_id = \$1[\s\S]*?FOR UPDATE/,
        { rows: [{ id: PAYOUT_ID, session_id: 55, status: payoutStatus, consultant_user_id: CONSULTANT, consultant_share_cents: 40000 }] }],
      [/UPDATE consulting_session_payouts/, { rows: [{ id: PAYOUT_ID, status: payoutStatus === 'pending' && remainingCents === 0 ? 'void' : payoutStatus }] }],
    ]);
  }

  test('a full refund voids the pending payable in the same transaction', async () => {
    routeRefund({ payoutStatus: 'pending', remainingCents: 0 });
    const r = res();
    await paymentCtrl.refundPayment(
      { user: { id: ADMIN_A, role: 'admin' }, body: { paymentId: 7, reason: 'requested_by_customer' } }, r,
    );
    expect(r.statusCode).toBe(200);
    const calls = sqlCalls();
    expect(calls.some((q) => q.includes("status = 'void'"))).toBe(true);
    const refundAt = calls.findIndex((q) => q.includes("SET status = 'refunded'"));
    const voidAt = calls.findIndex((q) => q.includes("status = 'void'"));
    expect(refundAt).toBeGreaterThanOrEqual(0);
    expect(voidAt).toBeGreaterThan(refundAt);
  });

  test('a partial refund holds the pending payable for review instead of voiding it', async () => {
    routeRefund({ payoutStatus: 'pending', remainingCents: 20000 });
    const r = res();
    await paymentCtrl.refundPayment(
      { user: { id: ADMIN_A, role: 'admin' }, body: { paymentId: 7, reason: 'x' } }, r,
    );
    expect(r.statusCode).toBe(200);
    const calls = sqlCalls();
    expect(calls.some((q) => q.includes('refund_review_required_at = NOW()'))).toBe(true);
    expect(calls.some((q) => q.includes("status = 'void'"))).toBe(false);
  });

  test('a refund after mark-paid flags review and never claws back', async () => {
    routeRefund({ payoutStatus: 'paid', remainingCents: 0 });
    const r = res();
    await paymentCtrl.refundPayment(
      { user: { id: ADMIN_A, role: 'admin' }, body: { paymentId: 7, reason: 'x' } }, r,
    );
    expect(r.statusCode).toBe(200);
    const calls = sqlCalls();
    expect(calls.some((q) => q.includes('refund_review_required_at = NOW()'))).toBe(true);
    expect(calls.some((q) => q.includes("status = 'void'"))).toBe(false);
  });
});

describe('support dispatch stale reclaim cap', () => {
  test('a poison row at the attempt cap dead-letters instead of reclaiming forever', async () => {
    route([
      [/SET delivery_status = 'failed'/, { rows: [{ id: 1 }, { id: 2 }] }],
      [/SET delivery_status = 'processing'/, { rows: [] }],
    ]);
    const outcome = await dispatch.dispatchPendingCaseNotifications({ limit: 10 });
    expect(outcome.deadLettered).toBe(2);
    const deadLetterSql = sqlCalls().find((q) => q.includes("SET delivery_status = 'failed'"));
    expect(deadLetterSql).toContain('attempts >=');
    expect(deadLetterSql).toContain('last_error');
    // The claim itself must also refuse rows already at the cap.
    const claimSql = sqlCalls().find((q) => q.includes("SET delivery_status = 'processing'"));
    expect(claimSql).toContain('attempts <');
  });
});

describe('honest totals pins', () => {
  test('settlement totals count only paid and pending, never void', async () => {
    route([
      [/FROM consulting_session_payouts/, { rows: [{ currency_code: 'USD', settled_count: 1, settled_cents: 40000, pending_count: 1, pending_cents: 10000 }] }],
    ]);
    const totals = await payoutService.getSettlementTotals();
    expect(totals.settled_cents).toBe(40000);
    expect(totals.pending_cents).toBe(10000);
    const sql = sqlCalls().join('\n');
    expect(sql).toContain("FILTER (WHERE status = 'paid')");
    expect(sql).toContain("FILTER (WHERE status = 'pending')");
    expect(sql).not.toContain("status = 'void'");
  });

  test('the migration is additive and the UI offers void plus review state', () => {
    const migration = fs.readFileSync(
      path.join(__dirname, '../migrations/20261212231000_g10_session_payout_void_review.sql'), 'utf8',
    );
    expect(migration).toContain('ADD COLUMN IF NOT EXISTS voided_by');
    expect(migration).toContain('ADD COLUMN IF NOT EXISTS refund_review_required_at');
    expect(migration).not.toMatch(/DROP TABLE|DROP COLUMN/);
    const paymentsUi = fs.readFileSync(
      path.join(__dirname, '../../client/src/admin/pages/ConsultingPayments.jsx'), 'utf8',
    );
    expect(paymentsUi).toContain('/void');
    expect(paymentsUi).toContain('refund_review_required_at');
    const detailUi = fs.readFileSync(
      path.join(__dirname, '../../client/src/admin/pages/ConsultingSessionDetail.jsx'), 'utf8',
    );
    expect(detailUi).not.toContain('<option value="archived">');
  });
});
