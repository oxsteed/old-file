'use strict';

// G10-11 follow-up: the paying-access gate must also hold on the Stripe
// webhook path, otherwise a charge the confirm endpoint refused is completed
// by the webhook moments later.

const { mockQuery, resetMocks } = require('./setup');

jest.mock('../services/access/flags', () => ({
  consultantEnforcement: jest.fn().mockReturnValue('enforce'),
}));
jest.mock('../services/access/consultantGate', () => ({
  checkPayingAccess: jest.fn().mockResolvedValue({ allowed: true }),
}));

const { consultantEnforcement } = require('../services/access/flags');
const { checkPayingAccess } = require('../services/access/consultantGate');
const svc = require('../services/consultingPaymentService');

const pi = (over = {}) => ({
  id: 'pi_1', status: 'succeeded', amount: 10000, amount_received: 10000,
  currency: 'usd', metadata: { consulting_payment: 'true' }, ...over,
});

beforeEach(() => {
  resetMocks();
  jest.clearAllMocks();
  consultantEnforcement.mockReturnValue('enforce');
  checkPayingAccess.mockResolvedValue({ allowed: true });
});

function route({ status = 'processing', consultantId = 'c1' } = {}) {
  mockQuery.mockImplementation(async (sql) => {
    const q = String(sql);
    if (q.includes('SELECT id, amount_cents, currency, status FROM consulting_payments')) {
      return { rows: [{ id: 7, amount_cents: 10000, status }] };
    }
    if (q.includes('AS consultant_id')) return { rows: [{ consultant_id: consultantId }] };
    if (q.includes('access_blocked_at')) return { rows: [] };
    if (q.includes('UPDATE consulting_payments')) {
      return { rows: status === 'completed' ? [] : [{ id: 7, status: 'completed', session_scheduled_id: 3 }] };
    }
    if (q.includes('FROM consulting_payments WHERE id = $1')) {
      return { rows: [{ id: 7, status, session_scheduled_id: 3 }] };
    }
    return { rows: [] };
  });
}

test('webhook does not complete a payment when the consultant is no longer eligible', async () => {
  route();
  checkPayingAccess.mockResolvedValueOnce({ allowed: false, current_status: 'revoked' });
  const r = await svc.completeConsultingPaymentFromIntent(pi());
  expect(r.status).toBe('blocked');
  expect(checkPayingAccess).toHaveBeenCalledWith('c1');
  expect(mockQuery.mock.calls.some(([sql]) => /SET status = 'completed'/.test(sql))).toBe(false);
  // Flagged for the admin payments view (D-1452).
  const flag = mockQuery.mock.calls.find(([sql]) => /access_blocked_at = COALESCE/.test(sql));
  expect(flag[1]).toEqual([7, 'revoked']);
});

test('an eligible consultant lets the payment complete', async () => {
  route();
  const r = await svc.completeConsultingPaymentFromIntent(pi());
  expect(r.status).toBe('completed');
});

test('skipAccessGate (confirm endpoint, already gated) bypasses the check', async () => {
  route();
  checkPayingAccess.mockResolvedValue({ allowed: false });
  const r = await svc.completeConsultingPaymentFromIntent(pi(), { skipAccessGate: true });
  expect(r.status).toBe('completed');
  expect(checkPayingAccess).not.toHaveBeenCalled();
});

test('enforcement off or no assigned consultant never blocks', async () => {
  route({ consultantId: null });
  expect((await svc.completeConsultingPaymentFromIntent(pi())).status).toBe('completed');
  consultantEnforcement.mockReturnValue('off');
  route();
  expect((await svc.completeConsultingPaymentFromIntent(pi())).status).toBe('completed');
});

test('an already-completed payment is not re-gated', async () => {
  route({ status: 'completed' });
  checkPayingAccess.mockResolvedValue({ allowed: false });
  const r = await svc.completeConsultingPaymentFromIntent(pi());
  expect(r.status).toBe('already');
});

test('a payment charged in EUR completes only when the intent is in EUR (D-1450)', async () => {
  mockQuery.mockImplementation(async (sql) => {
    const q = String(sql);
    if (q.includes('SELECT id, amount_cents, currency, status FROM consulting_payments')) {
      return { rows: [{ id: 7, amount_cents: 9000, currency: 'EUR', status: 'processing' }] };
    }
    if (q.includes('AS consultant_id')) return { rows: [{ consultant_id: null }] };
    if (q.includes('UPDATE consulting_payments')) return { rows: [{ id: 7, status: 'completed', currency: 'EUR' }] };
    return { rows: [] };
  });
  expect((await svc.completeConsultingPaymentFromIntent(pi({ amount: 9000, amount_received: 9000, currency: 'usd' }))).status).toBe('mismatch');
  expect((await svc.completeConsultingPaymentFromIntent(pi({ amount: 9000, amount_received: 9000, currency: 'eur' }))).status).toBe('completed');
});
