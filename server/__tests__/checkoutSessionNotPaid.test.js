'use strict';

// Review P3-890: async Checkout outcomes reach food orders and QR payments.
const { mockQuery, resetMocks } = require('./setup');
const webhook = require('../controllers/webhookController');

beforeEach(() => resetMocks());

test('async failure marks an unpaid food order failed and the QR payment failed', async () => {
  // Fix7 H6: the counter-money pre-check reads the order and its POS
  // aggregates before the fail update; no POS activity, so it proceeds.
  mockQuery
    .mockResolvedValueOnce({ rows: [{ id: 7, total_cents: 10000, bonus_paid_minor: 0, payment_status: 'requires_payment', metadata: { checkoutSessionId: 'cs_1' } }], rowCount: 1 })
    .mockResolvedValueOnce({ rows: [{ settled_cents: 0, refunded_cents: 0, pending_cents: 0, pending_refund_cents: 0 }], rowCount: 1 })
    .mockResolvedValueOnce({ rows: [{ id: 7, payment_status: 'failed' }], rowCount: 1 })
    .mockResolvedValueOnce({ rows: [], rowCount: 1 });
  const out = await webhook.applyCheckoutSessionNotPaid(
    { id: 'cs_1', metadata: { food_order_id: '7' } }, 'failed');
  expect(out).toEqual({ food: 1, qr: 1 });
  expect(mockQuery.mock.calls[0][0]).toMatch(/SELECT \* FROM food_orders/);
  expect(mockQuery.mock.calls[1][0]).toMatch(/AS settled_cents/);
  const [foodSql, foodArgs] = mockQuery.mock.calls[2];
  expect(foodSql).toMatch(/payment_status IN \('unpaid', 'requires_payment'\)/);
  expect(foodArgs).toEqual([7, 'cs_1']); // stamped-session match guard (fix round 2)
  expect(mockQuery.mock.calls[3][1]).toEqual(['cs_1', 'failed']);
  expect(mockQuery.mock.calls[3][0]).toMatch(/status = 'pending'/);
});

test('expiry without a food order only expires the pending QR payment', async () => {
  mockQuery.mockResolvedValueOnce({ rows: [], rowCount: 0 });
  const out = await webhook.applyCheckoutSessionNotPaid({ id: 'cs_2', metadata: {} }, 'expired');
  expect(out).toEqual({ food: 0, qr: 0 });
  expect(mockQuery).toHaveBeenCalledTimes(1);
  expect(mockQuery.mock.calls[0][1]).toEqual(['cs_2', 'expired']);
});

test('webhook routes async outcomes and never downgrades a paid order', () => {
  const src = require('fs').readFileSync(require.resolve('../controllers/webhookController.js'), 'utf8');
  expect(src).toMatch(/case 'checkout\.session\.async_payment_succeeded':/);
  expect(src).toMatch(/case 'checkout\.session\.async_payment_failed':/);
  expect(src).toMatch(/case 'checkout\.session\.expired':/);
  expect(src).toMatch(/NOT \(\$1 IN \('requires_payment', 'unpaid'\) AND payment_status IN \('paid', 'refunded'\)\)/);
});

test('fix4: async failure with unverifiable leg and bonus throws for redelivery, re-drive clause present', async () => {
  const stripe = require('stripe');
  stripe.__mockInstance.checkout.sessions.retrieve.mockResolvedValue({
    id: 'cs_9', status: 'complete', payment_status: 'unpaid',
  });
  // Fix7 H6 pre-check (order + POS aggregates + bonus allocations,
  // all clear), then the fail update re-drives the failed order.
  mockQuery
    .mockResolvedValueOnce({
      rows: [{
        id: 9, total_cents: 10000, payment_status: 'failed', bonus_paid_minor: 500,
        customer_id: 'cust-9', currency_code: 'USD',
        metadata: { checkoutSessionId: 'cs_9' }, stripe_payment_intent_id: 'pi_9',
      }],
      rowCount: 1,
    })
    .mockResolvedValueOnce({ rows: [{ settled_cents: 0, refunded_cents: 0, pending_cents: 0, pending_refund_cents: 0 }], rowCount: 1 })
    .mockResolvedValueOnce({ rows: [{ n: 1, net_minor: 500 }], rowCount: 1 })
    .mockResolvedValueOnce({
      rows: [{
        id: 9, payment_status: 'failed', bonus_paid_minor: 500, customer_id: 'cust-9',
        currency_code: 'USD', metadata: { checkoutSessionId: 'cs_9' },
        stripe_payment_intent_id: 'pi_9',
      }],
      rowCount: 1,
    });
  await expect(webhook.applyCheckoutSessionNotPaid(
    { id: 'cs_9', metadata: { food_order_id: '9' }, payment_intent: 'pi_9' }, 'failed'))
    .rejects.toThrow(/unverifiable/);
  const [foodSql] = mockQuery.mock.calls[3];
  expect(foodSql).toMatch(/payment_status = 'failed'/);
});
