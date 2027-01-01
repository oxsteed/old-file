'use strict';
// PR #1042 fix round 9 slice C: retail/marketplace mixed-tender
// (bonus + cash) refund dual approval. The queue path used to
// insert a pending marketplace_transaction_refunds reservation
// before the gate, which the 5-minute reconciliation sweep then
// executed with no checker at all, and the approval amount was
// pinned to the cash leg only while the proportional bonus
// restore rode along uncounted.
const { mockQuery, resetMocks } = require('./setup');
const stripe = require('stripe');
const stripeMock = stripe.__mockInstance;

const mockDualApproval = jest.fn();
jest.mock('../services/dualApprovalService', () => ({
  requestMoneyMovementApproval: (...args) => mockDualApproval(...args),
}));

const USER = '00000000-0000-4000-8000-000000000123';

// Mixed order: total 10000, bonus 9000, cash charge 1000.
function mixedRoutes({
  status = 'paid', alreadyRefunded = 0, bonusPaid = 9000,
  allocSpent = 9000, allocRestored = 0, existingRefund = null,
  approvalRows = [],
} = {}) {
  const order = {
    id: 77, customer_id: USER, status, total_cents: 1000 + bonusPaid,
    bonus_paid_minor: bonusPaid, currency_code: 'USD',
  };
  const tx = {
    id: 5, order_id: 77, amount_cents: 1000, payment_intent_id: 'pi_77',
    currency: 'usd', status: 'succeeded', refunded_amount_cents: alreadyRefunded,
  };
  mockQuery.mockImplementation(async (sql) => {
    const text = String(sql);
    if (/FROM marketplace_orders o[\s\S]*LEFT JOIN marketplace_transactions/.test(text)) {
      return { rows: [{ ...order, transaction_id: 5, amount_cents: 1000, payment_intent_id: 'pi_77', currency: 'usd' }], rowCount: 1 };
    }
    if (/FROM money_movement_approvals/.test(text)) {
      return { rows: approvalRows, rowCount: approvalRows.length };
    }
    if (/FROM credit_bonus_spend_allocations/.test(text)) {
      return { rows: [{ spent_minor: allocSpent, restored_minor: allocRestored }], rowCount: 1 };
    }
    if (/FROM marketplace_transaction_refunds[\s\S]*idempotency_key/.test(text)) {
      return existingRefund
        ? { rows: [existingRefund], rowCount: 1 }
        : { rows: [], rowCount: 0 };
    }
    if (/FROM marketplace_orders[\s\S]*FOR UPDATE/.test(text)) {
      return { rows: [order], rowCount: 1 };
    }
    if (/FROM marketplace_transactions[\s\S]*FOR UPDATE/.test(text)) {
      return { rows: [tx], rowCount: 1 };
    }
    if (/INSERT INTO marketplace_transaction_refunds/.test(text)) {
      return { rows: [{ id: 9, order_id: 77, transaction_id: 5, amount_cents: 1000, status: 'pending', idempotency_key: 'marketplace:77:refund-77' }], rowCount: 1 };
    }
    return { rows: [], rowCount: 0 };
  });
  return { order, tx };
}

const dualApproval = {
  movementType: 'marketplace_refund', forceQueue: true,
  referenceKey: 'order:77', requestedBy: 'admin-1',
  idempotencyKey: 'refund-77',
  payload: { orderId: 77, fullRefund: true, reason: 'admin refund', makerAdminId: 'admin-1', requestId: 'refund-77' },
};

beforeEach(() => {
  resetMocks();
  mockDualApproval.mockReset();
  stripeMock.refunds.create.mockReset();
  stripeMock.refunds.retrieve.mockReset();
});

describe('HIGH4: mixed-tender marketplace refund dual approval', () => {
  test('full mixed refund queues on cash plus bonus at par and reserves nothing', async () => {
    mixedRoutes();
    mockDualApproval.mockResolvedValue({ queued: true, approval: { id: 'ap-1' }, replay: false });
    const { processMarketplaceRefund } = require('../services/marketplaceRefundService');
    const r = await processMarketplaceRefund({
      orderId: 77, fullRefund: true, reason: 'admin refund',
      actorUserId: 'admin-1', requestId: 'refund-77', dualApproval,
    });
    expect(r.dualApproval.queued).toBe(true);
    // Checker approves the whole value returned: 1000 cash to the
    // card plus 9000 bonus restored, not the 1000 cash leg alone.
    expect(mockDualApproval).toHaveBeenCalledWith(expect.objectContaining({
      amountCents: 10000, currencyCode: 'USD', forceQueue: true,
      payload: expect.objectContaining({
        orderId: 77, cashAmountCents: 1000, bonusShareMinor: 9000,
        bonusPaidMinor: 9000, alreadyRefundedCents: 0, totalApprovalCents: 10000,
      }),
    }));
    // No pending reservation for the reconciliation sweep to
    // execute before a second admin approves, and no Stripe call.
    expect(mockQuery.mock.calls.some(([sql]) => /INSERT INTO marketplace_transaction_refunds/.test(sql))).toBe(false);
    expect(stripeMock.refunds.create).not.toHaveBeenCalled();
  });

  test('partial mixed refund queues on cash plus the proportional bonus share', async () => {
    mixedRoutes();
    mockDualApproval.mockResolvedValue({ queued: true, approval: { id: 'ap-2' }, replay: false });
    const { processMarketplaceRefund } = require('../services/marketplaceRefundService');
    await processMarketplaceRefund({
      orderId: 77, requestedAmountCents: 500, reason: 'partial',
      actorUserId: 'admin-1', requestId: 'refund-77', dualApproval,
    });
    // 500 cash is half the charge, so half the bonus (4500)
    // restores with it: total value 5000.
    expect(mockDualApproval).toHaveBeenCalledWith(expect.objectContaining({
      amountCents: 5000,
      payload: expect.objectContaining({ cashAmountCents: 500, bonusShareMinor: 4500 }),
    }));
    expect(mockQuery.mock.calls.some(([sql]) => /INSERT INTO marketplace_transaction_refunds/.test(sql))).toBe(false);
  });

  test('second partial refund queues only its own remaining share', async () => {
    mixedRoutes({ alreadyRefunded: 500, allocRestored: 4500 });
    mockDualApproval.mockResolvedValue({ queued: true, approval: { id: 'ap-3' }, replay: false });
    const { processMarketplaceRefund } = require('../services/marketplaceRefundService');
    await processMarketplaceRefund({
      orderId: 77, fullRefund: true, reason: 'rest',
      actorUserId: 'admin-1', requestId: 'refund-77', dualApproval,
    });
    expect(mockDualApproval).toHaveBeenCalledWith(expect.objectContaining({
      amountCents: 5000,
      payload: expect.objectContaining({
        cashAmountCents: 500, bonusShareMinor: 4500, alreadyRefundedCents: 500,
      }),
    }));
  });

  test('pure cash refund queues on the cash amount and reserves nothing', async () => {
    mixedRoutes({ bonusPaid: 0, allocSpent: 0 });
    mockDualApproval.mockResolvedValue({ queued: true, approval: { id: 'ap-4' }, replay: false });
    const { processMarketplaceRefund } = require('../services/marketplaceRefundService');
    await processMarketplaceRefund({
      orderId: 77, fullRefund: true, reason: 'admin refund',
      actorUserId: 'admin-1', requestId: 'refund-77', dualApproval,
    });
    expect(mockDualApproval).toHaveBeenCalledWith(expect.objectContaining({ amountCents: 1000 }));
    expect(mockQuery.mock.calls.some(([sql]) => /INSERT INTO marketplace_transaction_refunds/.test(sql))).toBe(false);
  });

  test('ambiguous pure cash total fails closed before the approval gate', async () => {
    const { order } = mixedRoutes({ bonusPaid: 0, allocSpent: 0 });
    order.total_cents = 10000; // $10 captured cannot explain a $100 order.
    const { processMarketplaceRefund } = require('../services/marketplaceRefundService');
    await expect(processMarketplaceRefund({
      orderId: 77, fullRefund: true, reason: 'admin refund',
      actorUserId: 'admin-1', requestId: 'refund-77', dualApproval,
    })).rejects.toMatchObject({ code: 'refund_reconciliation_required' });
    expect(mockDualApproval).not.toHaveBeenCalled();
    expect(stripeMock.refunds.create).not.toHaveBeenCalled();
    expect(mockQuery.mock.calls.some(([sql]) => /INSERT INTO marketplace_transaction_refunds/.test(sql))).toBe(false);
  });

  test.each(['pending', 'cancelled'])(
    'mixed refund on %s order is refused before the gate', async (status) => {
      mixedRoutes({ status });
      const { processMarketplaceRefund } = require('../services/marketplaceRefundService');
      await expect(processMarketplaceRefund({
        orderId: 77, fullRefund: true, reason: 'admin refund',
        actorUserId: 'admin-1', requestId: 'refund-77', dualApproval,
      })).rejects.toMatchObject({ code: 'order_not_refundable' });
      expect(mockDualApproval).not.toHaveBeenCalled();
      expect(stripeMock.refunds.create).not.toHaveBeenCalled();
    });

  test('execution refuses when refund state moved since approval', async () => {
    // Approved at alreadyRefunded 0 for the full 1000 cash; another
    // partial refund of 500 landed before the checker approved.
    mixedRoutes({ alreadyRefunded: 500, allocRestored: 4500 });
    const { processMarketplaceRefund } = require('../services/marketplaceRefundService');
    await expect(processMarketplaceRefund({
      orderId: 77, fullRefund: true, reason: 'admin refund',
      actorUserId: 'admin-1', requestId: 'refund-77', skipDualApproval: true,
      expectedRefund: {
        cashAmountCents: 1000, bonusShareMinor: 9000, bonusPaidMinor: 9000,
        alreadyRefundedCents: 0, totalApprovalCents: 10000,
      },
      approvalExecution: {
        amountCents: 10000, referenceKey: 'order:77',
        requestedBy: 'admin-1', approverId: 'admin-2',
      },
    })).rejects.toMatchObject({ code: 'refund_state_changed_since_approval' });
    expect(stripeMock.refunds.create).not.toHaveBeenCalled();
    expect(mockQuery.mock.calls.some(([sql]) => /INSERT INTO marketplace_transaction_refunds/.test(sql))).toBe(false);
  });

  test('execution refuses when the approval amount does not cover the total value', async () => {
    // Legacy queued approval pinned to the cash leg only.
    mixedRoutes();
    const { processMarketplaceRefund } = require('../services/marketplaceRefundService');
    await expect(processMarketplaceRefund({
      orderId: 77, fullRefund: true, reason: 'admin refund',
      actorUserId: 'admin-1', requestId: 'refund-77', skipDualApproval: true,
      approvalExecution: {
        amountCents: 1000, referenceKey: 'order:77',
        requestedBy: 'admin-1', approverId: 'admin-2',
      },
    })).rejects.toMatchObject({ code: 'refund_state_changed_since_approval' });
    expect(stripeMock.refunds.create).not.toHaveBeenCalled();
  });

  test('execution refuses an approval pinned to a different order or self-approved', async () => {
    mixedRoutes();
    const { processMarketplaceRefund } = require('../services/marketplaceRefundService');
    await expect(processMarketplaceRefund({
      orderId: 77, fullRefund: true, reason: 'admin refund',
      actorUserId: 'admin-1', requestId: 'refund-77', skipDualApproval: true,
      approvalExecution: {
        amountCents: 10000, referenceKey: 'order:78',
        requestedBy: 'admin-1', approverId: 'admin-2',
      },
    })).rejects.toMatchObject({ code: 'refund_approval_mismatch' });
    await expect(processMarketplaceRefund({
      orderId: 77, fullRefund: true, reason: 'admin refund',
      actorUserId: 'admin-1', requestId: 'refund-77', skipDualApproval: true,
      approvalExecution: {
        amountCents: 10000, referenceKey: 'order:77',
        requestedBy: 'admin-1', approverId: 'admin-1',
      },
    })).rejects.toMatchObject({ code: 'refund_approval_mismatch' });
    expect(stripeMock.refunds.create).not.toHaveBeenCalled();
  });

  test('reconciliation refuses a reservation still awaiting dual approval', async () => {
    mixedRoutes({ approvalRows: [{ id: 'ap-1', status: 'pending' }] });
    const { reconcileMarketplaceRefundReservation } = require('../services/marketplaceRefundService');
    await expect(reconcileMarketplaceRefundReservation({
      order: { id: 77, status: 'paid' },
      transaction: { id: 5, payment_intent_id: 'pi_77', amount_cents: 1000, currency: 'usd' },
      refund: {
        id: 9, order_id: 77, transaction_id: 5, amount_cents: 1000,
        status: 'pending', provider_refund_id: null,
        idempotency_key: 'marketplace:77:refund-77',
      },
    })).rejects.toMatchObject({ code: 'refund_dual_approval_pending' });
    expect(stripeMock.refunds.create).not.toHaveBeenCalled();
  });

  test('reconciliation refuses a reservation whose approval was rejected', async () => {
    mixedRoutes({ approvalRows: [{ id: 'ap-1', status: 'rejected' }] });
    const { reconcileMarketplaceRefundReservation } = require('../services/marketplaceRefundService');
    await expect(reconcileMarketplaceRefundReservation({
      order: { id: 77, status: 'paid' },
      transaction: { id: 5, payment_intent_id: 'pi_77', amount_cents: 1000, currency: 'usd' },
      refund: {
        id: 9, order_id: 77, transaction_id: 5, amount_cents: 1000,
        status: 'pending', provider_refund_id: null,
        idempotency_key: 'marketplace:77:refund-77',
      },
    })).rejects.toMatchObject({ code: 'refund_dual_approval_pending' });
    expect(stripeMock.refunds.create).not.toHaveBeenCalled();
  });
});
