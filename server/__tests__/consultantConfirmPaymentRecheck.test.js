'use strict';

// Dec 6 Group 10 audit cycle, slice B (G10-11): confirmPayment must re-run
// the paying-access gate before completing the charge, so a grant revoked
// between intent creation and confirmation blocks it.

const { mockQuery, resetMocks } = require('./setup');

const stripeMock = require('stripe').__mockInstance;

jest.mock('../services/access/flags', () => ({
  consultantEnforcement: jest.fn().mockReturnValue('enforce'),
}));
jest.mock('../services/access/consultantGate', () => ({
  checkPayingAccess: jest.fn().mockResolvedValue({ allowed: true }),
  bookingDenial: jest.fn((decision) => ({ error: 'consultant_pending_platform_approval', decision })),
}));
jest.mock('../services/consultingPaymentService', () => ({
  completeConsultingPaymentFromIntent: jest.fn(),
}));
jest.mock('../services/auditService', () => ({
  logAdminAction: jest.fn().mockResolvedValue(undefined),
}));

const { consultantEnforcement } = require('../services/access/flags');
const { checkPayingAccess } = require('../services/access/consultantGate');
const { completeConsultingPaymentFromIntent } = require('../services/consultingPaymentService');
const { logAdminAction } = require('../services/auditService');
const { confirmPayment } = require('../controllers/consultingPaymentController');

function res() {
  const r = { statusCode: 200 };
  r.status = jest.fn((c) => { r.statusCode = c; return r; });
  r.json = jest.fn((b) => { r.body = b; return r; });
  return r;
}

const pi = (over = {}) => ({
  id: 'pi_1', status: 'succeeded', amount: 10000, amount_received: 10000,
  currency: 'usd', metadata: { consulting_payment: 'true' }, ...over,
});

beforeEach(() => {
  resetMocks();
  jest.clearAllMocks();
  consultantEnforcement.mockReturnValue('enforce');
  checkPayingAccess.mockResolvedValue({ allowed: true });
  stripeMock.paymentIntents.retrieve.mockResolvedValue(pi());
  completeConsultingPaymentFromIntent.mockResolvedValue({
    status: 'completed',
    row: { id: 7, status: 'completed', session_scheduled_id: 3, amount_cents: 10000 },
  });
});

function routeOwnership(assignedConsultantId) {
  mockQuery.mockImplementation(async (sql) => {
    if (String(sql).includes('FROM consulting_payments cp')) {
      return { rows: [{
        user_id: 'u1', amount_cents: 10000, stripe_payment_intent_id: 'pi_1',
        assigned_consultant_id: assignedConsultantId ?? null,
      }] };
    }
    return { rows: [] };
  });
}

test('a revoked grant blocks confirmation before the charge completes', async () => {
  routeOwnership('consultant-1');
  checkPayingAccess.mockResolvedValueOnce({ allowed: false, current_status: 'revoked' });
  const r = res();
  await confirmPayment(
    { body: { paymentId: 7 }, user: { id: 'u1', role: 'customer' } },
    r,
  );
  expect(checkPayingAccess).toHaveBeenCalledWith('consultant-1');
  expect(r.statusCode).toBe(409);
  expect(r.body).toMatchObject({ error: 'consultant_pending_platform_approval' });
  expect(stripeMock.paymentIntents.retrieve).not.toHaveBeenCalled();
  expect(completeConsultingPaymentFromIntent).not.toHaveBeenCalled();
  expect(logAdminAction).not.toHaveBeenCalled();
});

test('an allowed grant lets confirmation complete and audit', async () => {
  routeOwnership('consultant-1');
  const r = res();
  await confirmPayment(
    { body: { paymentId: 7 }, user: { id: 'u1', role: 'customer' } },
    r,
  );
  expect(checkPayingAccess).toHaveBeenCalledWith('consultant-1');
  expect(completeConsultingPaymentFromIntent).toHaveBeenCalledTimes(1);
  expect(r.statusCode).toBe(200);
  expect(r.body).toMatchObject({ id: 7, status: 'completed' });
  expect(logAdminAction).toHaveBeenCalledWith(expect.objectContaining({
    action: 'consulting_payment_completed',
    targetType: 'consulting_payment',
    targetId: '7',
  }));
});

test('no assigned consultant means no gate call', async () => {
  routeOwnership(null);
  const r = res();
  await confirmPayment(
    { body: { paymentId: 7 }, user: { id: 'u1', role: 'customer' } },
    r,
  );
  expect(checkPayingAccess).not.toHaveBeenCalled();
  expect(completeConsultingPaymentFromIntent).toHaveBeenCalledTimes(1);
  expect(r.statusCode).toBe(200);
});

test('enforcement off skips the re-check', async () => {
  consultantEnforcement.mockReturnValue('off');
  routeOwnership('consultant-1');
  const r = res();
  await confirmPayment(
    { body: { paymentId: 7 }, user: { id: 'u1', role: 'customer' } },
    r,
  );
  expect(checkPayingAccess).not.toHaveBeenCalled();
  expect(completeConsultingPaymentFromIntent).toHaveBeenCalledTimes(1);
  expect(r.statusCode).toBe(200);
});

test('an admin confirming bypasses the re-check like intent creation does', async () => {
  routeOwnership('consultant-1');
  const r = res();
  await confirmPayment(
    { body: { paymentId: 7 }, user: { id: 'admin-1', role: 'admin' } },
    r,
  );
  expect(checkPayingAccess).not.toHaveBeenCalled();
  expect(completeConsultingPaymentFromIntent).toHaveBeenCalledTimes(1);
  expect(r.statusCode).toBe(200);
});
