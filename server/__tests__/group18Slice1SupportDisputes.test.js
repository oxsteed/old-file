'use strict';

// Group 18 slice S1 (2026-12-11):
//  G18R-A2 appeal_pending/closed disputes cannot be directly resolved
//  G18R-A3 one appeal per appellant per resolution (D-1949)
//  G18R-A4 callback update locks inside a transaction
//  G18R-A5 escalation sweeper examines stalest conversations first

const { mockQuery, resetMocks } = require('./setup');
const { routeQueries } = require('./helpers/sqlRouter');

jest.mock('../utils/transaction', () => ({
  withTransaction: jest.fn(async (db, fn) => fn({ query: require('./setup').mockQuery })),
}));
jest.mock('../services/paymentRefundService', () => ({
  processPaymentRefund: jest.fn(),
}));
jest.mock('../services/disputeNotifications', () => ({
  notifyDisputeParties: jest.fn().mockResolvedValue(undefined),
}));
jest.mock('../services/auditService', () => ({
  logAdminAction: jest.fn().mockResolvedValue(undefined),
  logUserAction: jest.fn().mockResolvedValue(undefined),
}));
jest.mock('../services/notificationService', () => ({
  sendNotification: jest.fn().mockResolvedValue(undefined),
}));
jest.mock('../services/businessDisputeAccess', () => ({
  isBusinessDisputeParty: jest.fn().mockResolvedValue(false),
}));
jest.mock('../services/supportNotificationService', () => ({
  notifySupportStaff: jest.fn().mockResolvedValue(undefined),
}));

const { withTransaction } = require('../utils/transaction');
const { processPaymentRefund } = require('../services/paymentRefundService');
const { sendNotification } = require('../services/notificationService');
const disputeAdmin = require('../controllers/disputeAdminController');
const { submitAppeal } = require('../controllers/disputeAppealController');
const { updateCallback } = require('../controllers/supportCallbackController');
const { sweepEscalationPolicies } = require('../jobs/escalationPolicySweeper');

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

describe('G18R-A2: resolveDispute state guard', () => {
  test.each(['appeal_pending', 'closed', 'resolved'])(
    'a %s dispute 409s under the lock and is never updated',
    async (status) => {
      const calls = routeQueries(mockQuery, [
        [/FROM disputes WHERE id = \$1 FOR UPDATE/, { rows: [{ id: 5, job_id: 'job-1', status }] }],
      ]);
      const res = mockRes();
      await disputeAdmin.resolveDispute(
        { params: { disputeId: '5' }, body: { resolution: 'helper_wins' }, user: { id: 'admin-1' } },
        res
      );
      expect(res.statusCode).toBe(409);
      expect(res.body.code).toBe('dispute_not_resolvable');
      expect(calls.some((c) => /UPDATE disputes/.test(c.sql))).toBe(false);
      expect(processPaymentRefund).not.toHaveBeenCalled();
    }
  );

  test('a refund resolution on an appeal_pending dispute 409s before any money path', async () => {
    routeQueries(mockQuery, [
      [/FROM disputes d/, {
        rows: [{
          status: 'appeal_pending', payment_id: 'pay-1', amount: '100.00',
          payment_status: 'captured', stripe_payment_intent_id: 'pi_123',
          stripe_account_id: null,
        }],
      }],
    ]);
    const res = mockRes();
    await disputeAdmin.resolveDispute(
      { params: { disputeId: '5' }, body: { resolution: 'refund_customer' }, user: { id: 'admin-1' } },
      res
    );
    expect(res.statusCode).toBe(409);
    expect(res.body.code).toBe('dispute_not_resolvable');
    expect(res.body.error).toMatch(/pending appeal/);
    expect(processPaymentRefund).not.toHaveBeenCalled();
  });
});

describe('G18R-A3: one appeal per appellant per resolution', () => {
  const REASON = 'The evidence I uploaded was not considered in the decision.';
  const RESOLVED_AT = '2026-12-10T12:00:00.000Z';
  const disputeRow = {
    id: 5, status: 'resolved', resolved_at: RESOLVED_AT,
    client_id: 'c1', assigned_helper_id: 'h1',
  };

  async function appeal(deniedRows) {
    const calls = routeQueries(mockQuery, [
      [/FROM disputes d LEFT JOIN jobs j/, { rows: [disputeRow] }],
      [/status = 'pending'/, { rows: [] }],
      [/status = 'denied'/, { rows: deniedRows }],
      [/INSERT INTO dispute_appeals/, { rows: [{ id: 'appeal-1', dispute_id: 5, status: 'pending' }] }],
    ]);
    const res = mockRes();
    const next = jest.fn();
    await submitAppeal(
      { user: { id: 'c1' }, params: { disputeId: '5' }, body: { reason: REASON } },
      res, next
    );
    return { res, next, calls };
  }

  test('a denied appeal against this resolution blocks re-appeal', async () => {
    const { res, next, calls } = await appeal([{ id: 'appeal-old' }]);
    expect(next.mock.calls[0][0]).toMatchObject({
      statusCode: 409, code: 'appeal_already_decided_for_resolution',
    });
    expect(res.statusCode).toBe(200); // nothing sent; error went to next()
    expect(calls.some((c) => /INSERT INTO dispute_appeals/.test(c.sql))).toBe(false);
    const deniedCall = calls.find((c) => /status = 'denied'/.test(c.sql));
    expect(deniedCall.params).toEqual(['5', 'c1', RESOLVED_AT]);
    expect(deniedCall.sql).toMatch(/created_at >= \$3::timestamptz/);
  });

  test('no denied appeal against this resolution lets the appeal file', async () => {
    const { res, next } = await appeal([]);
    expect(next).not.toHaveBeenCalled();
    expect(res.statusCode).toBe(201);
    expect(res.body.disputeStatus).toBe('appeal_pending');
  });
});

describe('G18R-A4: callback update transaction', () => {
  test('FOR UPDATE runs inside withTransaction; UPDATE re-checks status', async () => {
    const calls = routeQueries(mockQuery, [
      [/FROM support_callback_requests WHERE id = \$1 FOR UPDATE/,
        { rows: [{ id: 'cb-1', status: 'pending', user_id: 'u1' }] }],
      [/FROM support_agents/, { rows: [{ id: 'agent-1' }] }],
      [/UPDATE support_callback_requests/,
        { rows: [{ id: 'cb-1', status: 'contacted', user_id: 'u1' }] }],
    ]);
    const res = mockRes();
    await updateCallback(
      { params: { id: 'cb-1' }, body: { status: 'contacted' }, user: { id: 'admin-1' } },
      res
    );
    expect(res.statusCode).toBe(200);
    expect(res.body.callback.status).toBe('contacted');
    // The lock and the update both run on the transaction client
    // (setup's global mock skips BEGIN/COMMIT, so pin the wrapper).
    expect(withTransaction).toHaveBeenCalledTimes(1);
    expect(withTransaction).toHaveBeenCalledWith(
      expect.anything(), expect.any(Function), 'update_support_callback'
    );
    const sqls = calls.map((c) => c.sql.trim());
    const lock = sqls.findIndex((s) => s.includes('FOR UPDATE'));
    const update = sqls.findIndex((s) => s.startsWith('UPDATE support_callback_requests'));
    expect(lock).toBeGreaterThanOrEqual(0);
    expect(lock).toBeLessThan(update);
    expect(calls[update].sql).toMatch(/WHERE id = \$4 AND status = \$5/);
    expect(calls[update].params[4]).toBe('pending');
    // G18R-A6: the contacted notice points at the real my-callbacks page.
    expect(sendNotification).toHaveBeenCalledWith(
      expect.objectContaining({ action_url: '/support/callbacks' })
    );
  });

  test('an illegal transition 409s and writes nothing', async () => {
    const calls = routeQueries(mockQuery, [
      [/FROM support_callback_requests WHERE id = \$1 FOR UPDATE/,
        { rows: [{ id: 'cb-1', status: 'completed', user_id: 'u1' }] }],
    ]);
    const res = mockRes();
    await updateCallback(
      { params: { id: 'cb-1' }, body: { status: 'contacted' }, user: { id: 'admin-1' } },
      res
    );
    expect(res.statusCode).toBe(409);
    expect(calls.some((c) => /UPDATE support_callback_requests/.test(c.sql))).toBe(false);
    expect(sendNotification).not.toHaveBeenCalled();
  });
});

describe('G18R-A5: escalation sweeper fairness', () => {
  test('candidate batch orders by last execution and skips exhausted policies', async () => {
    const seen = [];
    const fakeDb = {
      query: jest.fn(async (sql, params) => {
        seen.push({ sql, params });
        return { rows: [] };
      }),
    };
    const result = await sweepEscalationPolicies(fakeDb);
    expect(result).toEqual({ executed: 0, skipped: 0, failed: 0, examined: 0 });
    expect(seen).toHaveLength(1);
    const { sql, params } = seen[0];
    expect(params).toEqual([200]);
    expect(sql).toMatch(/ORDER BY latest\.last_executed_at ASC NULLS FIRST, latest\.conversation_id ASC\s+LIMIT \$1/);
    expect(sql).toMatch(/COALESCE\(latest\.last_step, 0\) < COALESCE\(ep\.max_escalation_steps, 0\)/);
    expect(sql).toMatch(/EXISTS \(\s+SELECT 1 FROM escalation_steps ns/);
    // The old starving shape: batch limited straight off conversation_id order.
    expect(sql).not.toMatch(/ORDER BY eh\.conversation_id, eh\.created_at DESC, eh\.id DESC\s+LIMIT/);
  });
});
