'use strict';

const fs = require('fs');
const path = require('path');
const { mockQuery, resetMocks } = require('./setup');
const stripe = require('stripe')();
const {
  processMarketplaceRefund,
  stableIdempotencyKey,
} = require('../services/marketplaceRefundService');

beforeEach(() => {
  resetMocks();
  jest.clearAllMocks();
});

test('uses a stable refund key and rejects malformed caller keys', () => {
  expect(() => stableIdempotencyKey(42, 1250)).toThrow(expect.objectContaining({ code: 'refund_idempotency_required' }));
  expect(stableIdempotencyKey(42, 1250, 'cancel-retry-1')).toBe('marketplace:42:cancel-retry-1');
  expect(stableIdempotencyKey(42, 1250, 'second-refund-1')).not.toBe(stableIdempotencyKey(42, 1250, 'cancel-retry-1'));
  expect(() => stableIdempotencyKey(42, 1250, 'bad key')).toThrow(expect.objectContaining({ code: 'refund_idempotency_invalid' }));
});


// Route by SQL, not call sequence (fix round 8 lesson): the
// refund path locks and re-reads rows, so sequence mocks break
// whenever a lock re-read is added.
function marketplaceRefundRoutes({ existingRefund = null } = {}) {
  const order = { id: 42, customer_id: 'customer-42', status: 'paid', total_cents: 1000, bonus_paid_minor: 0, currency_code: 'USD' };
  const tx = { id: 9, order_id: 42, payment_intent_id: 'pi_42', amount_cents: 1000, currency: 'usd', status: 'succeeded', refunded_amount_cents: 0 };
  const refund = { id: 7, order_id: 42, transaction_id: 9, payment_intent_id: 'pi_42', amount_cents: 400, reason: 'Damaged item', idempotency_key: 'marketplace:42:partial-refund-42', status: 'pending', actor_user_id: 3, created_at:new Date(Date.now()-1000) };
  mockQuery.mockImplementation(async (sql) => {
    const text = String(sql);
    if (/FROM marketplace_orders o[\s\S]*LEFT JOIN marketplace_transactions/.test(text)) {
      return { rows: [{ ...order, transaction_id: 9, amount_cents: 1000, payment_intent_id: 'pi_42', currency: 'usd' }] };
    }
    if (/INSERT INTO marketplace_transaction_refunds/.test(text)) return { rows: [refund] };
    if (/UPDATE marketplace_transaction_refunds/.test(text)) {
      return { rows: [{ ...refund, status: 'succeeded', provider_refund_id: 're_42' }] };
    }
    if (/FROM marketplace_transaction_refunds/.test(text)) {
      return { rows: existingRefund ? [existingRefund] : (text.includes('WHERE id =') ? [refund] : []) };
    }
    if (/UPDATE marketplace_transactions/.test(text)) {
      return { rows: [{ ...tx, refunded_amount_cents: 400 }] };
    }
    if (/FROM marketplace_transactions/.test(text)) return { rows: [tx] };
    if (/UPDATE marketplace_orders/.test(text)) return { rows: [order] };
    if (/FROM marketplace_orders/.test(text)) return { rows: [order] };
    return { rows: [] };
  });
}

test('reserves, settles, and records a partial refund without marking the order fully refunded', async () => {
  marketplaceRefundRoutes();
  stripe.refunds.create.mockResolvedValueOnce({
    id: 're_42', payment_intent: 'pi_42', amount: 400, currency: 'usd', status: 'succeeded',
  });

  const result = await processMarketplaceRefund({
    orderId: 42,
    requestedAmountCents: 400,
    reason: 'Damaged item',
    actorUserId: 3,
    requestId: 'partial-refund-42',
  });

  expect(result.refund.status).toBe('succeeded');
  expect(result.order.status).toBe('paid');
  expect(result.transaction.refunded_amount_cents).toBe(400);
  expect(stripe.refunds.create).toHaveBeenCalledWith(expect.objectContaining({
    payment_intent: 'pi_42',
    amount: 400,
    metadata: expect.objectContaining({ orderId: '42' }),
  }), expect.objectContaining({ idempotencyKey: 'marketplace:42:partial-refund-42' }));
});

test('the migration creates durable refund state and cumulative guards', () => {
  const migration = fs.readFileSync(path.resolve(__dirname, '../migrations/596_marketplace_refund_reconciliation.sql'), 'utf8');
  expect(migration).toContain('marketplace_transaction_refunds');
  expect(migration).toContain('refunded_amount_cents');
  expect(migration).toContain('idempotency_key VARCHAR(255) NOT NULL UNIQUE');
  expect(migration).toContain('refunded_amount_cents <= amount_cents');
});
