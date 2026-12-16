'use strict';
// Fix8 slice A (F1): POS collect beside a pending bonus restore.
// Money fails closed. A failed payment owes its full bonus tender
// back and a refund owes its fraction; collecting the cash remainder
// before that restore lands pays the customer twice (reduced cash
// due now, bonus back later). The shared payable gate refuses
// counter collection and session minting while the restore is
// pending, and collection resumes at the recomputed balance once it
// settles. The mirror race (counter money committing between the
// expiry webhook's unlocked POS check and its fail flip) is closed
// by re-checking POS activity inside the flip UPDATE itself.
const { mockQuery, resetMocks } = require('./setup');

const {
  computeFoodOrderPayable,
  loadFoodOrderPayable,
  assertPosCollectable,
  assertSessionMintable,
} = require('../services/restaurantPosPaymentLedgerService');

const USER = '00000000-0000-4000-8000-000000000123';
const past = () => new Date(Date.now() - 3600000).toISOString();

function order(over = {}) {
  return {
    id: 44,
    restaurant_id: 3,
    customer_id: USER,
    status: 'received',
    payment_status: 'unpaid',
    pos_ticket_state: 'open',
    total_cents: 10000,
    subtotal_cents: 10000,
    discount_cents: 0,
    bonus_paid_minor: 2000,
    currency_code: 'USD',
    metadata: { paymentMode: 'pay_now' },
    created_at: new Date(),
    ...over,
  };
}
function payableFor(ord, pos = {}, alloc = null) {
  return computeFoodOrderPayable({ order: ord, posTotals: pos, bonusAllocations: alloc });
}
const alloc = (netMinor, restoredMinor) => ({
  count: 1, netMinor, amountMinor: 2000, restoredMinor,
});

beforeEach(() => resetMocks());

describe('failed payment restore pending', () => {
  const failedOrder = () => order({
    payment_status: 'failed',
    metadata: {
      paymentMode: 'pay_now',
      checkoutSessionId: 'cs_1',
      stripeCheckout: { sessionId: 'cs_1', expiresAt: past() },
    },
  });

  test('collect refuses while the full restore is pending, then resumes at gross', () => {
    const ord = failedOrder();
    // Restore owed in full, nothing landed yet: cash due still
    // discounts the bonus, so collecting 8000 now plus the 2000
    // restore landing later double-pays the bonus share.
    const pending = payableFor(ord, {}, alloc(2000, 0));
    expect(pending.restorePendingMinor).toBe(2000);
    expect(pending.cashDueCents).toBe(8000);
    expect(() => assertPosCollectable(ord, pending, 8000))
      .toThrow(expect.objectContaining({ code: 'bonus_restore_pending', status: 409 }));
    expect(() => assertPosCollectable(ord, pending, 10000))
      .toThrow(expect.objectContaining({ code: 'bonus_restore_pending' }));
    expect(() => assertSessionMintable(ord, pending))
      .toThrow(expect.objectContaining({ code: 'bonus_restore_pending' }));

    // Restore lands first: net bonus is zero and the full total is
    // collectable in cash. Same money, settled once.
    const settled = payableFor(ord, {}, alloc(0, 2000));
    expect(settled.restorePendingMinor).toBe(0);
    expect(settled.cashDueCents).toBe(10000);
    expect(assertPosCollectable(ord, settled, 10000).availableCents).toBe(10000);
  });

  test('partial restore still blocks until the remainder lands', () => {
    const ord = failedOrder();
    const partial = payableFor(ord, {}, alloc(1000, 1000));
    expect(partial.restorePendingMinor).toBe(1000);
    expect(() => assertPosCollectable(ord, partial, 9000))
      .toThrow(expect.objectContaining({ code: 'bonus_restore_pending' }));
  });

  test('legacy stamp with no allocations never blocks (restore is zero by design)', () => {
    const ord = failedOrder();
    const payable = payableFor(ord, {}, { count: 0, netMinor: 0 });
    expect(payable.restorePendingMinor).toBe(0);
    expect(assertPosCollectable(ord, payable, 8000).availableCents).toBe(8000);
  });

  test('cancelled failed order keeps the ticket refusal precedence', () => {
    const ord = order({ status: 'cancelled', payment_status: 'failed' });
    const payable = payableFor(ord, {}, alloc(2000, 0));
    expect(() => assertPosCollectable(ord, payable, 8000))
      .toThrow(expect.objectContaining({ code: 'ticket_not_payable' }));
  });
});

describe('refund fraction restore pending', () => {
  test('POS cash refund: re-collect refuses until the fraction lands, then nets', () => {
    const ord = order({
      payment_status: 'partially_refunded',
      metadata: { paymentMode: 'pay_at_counter' },
    });
    // Paid 8000 cash at the counter, refunded 4000 cash. That is a
    // 5000 gross refund, so 1000 of bonus is owed back. Re-collecting
    // the 4000 available now and restoring 1000 later double-pays.
    const pos = { settledCents: 8000, refundedCents: 4000, cashRefundCents: 4000 };
    const pending = payableFor(ord, pos, alloc(2000, 0));
    expect(pending.refundedGrossCents).toBe(5000);
    expect(pending.restorePendingMinor).toBe(1000);
    expect(pending.availableCents).toBe(4000);
    expect(() => assertPosCollectable(ord, pending, 4000))
      .toThrow(expect.objectContaining({ code: 'bonus_restore_pending', status: 409 }));

    // Restore lands first: cash due rises by the restored share and
    // the re-pay is the full gross refund share, settled once.
    const settled = payableFor(ord, pos, alloc(1000, 1000));
    expect(settled.restorePendingMinor).toBe(0);
    expect(settled.cashDueCents).toBe(9000);
    expect(settled.availableCents).toBe(5000);
    expect(assertPosCollectable(ord, settled, 5000).availableCents).toBe(5000);
  });

  test('Stripe refund counter: collect and session mint refuse until fraction lands', () => {
    const ord = order({
      payment_status: 'partially_refunded',
      metadata: { paymentMode: 'pay_now', refunded_cents: 5000 },
    });
    const pending = payableFor(ord, {}, alloc(2000, 0));
    expect(pending.restorePendingMinor).toBe(1000);
    expect(() => assertPosCollectable(ord, pending, 5000))
      .toThrow(expect.objectContaining({ code: 'bonus_restore_pending' }));
    expect(() => assertSessionMintable(ord, pending))
      .toThrow(expect.objectContaining({ code: 'bonus_restore_pending' }));

    const settled = payableFor(ord, {}, alloc(1000, 1000));
    expect(settled.restorePendingMinor).toBe(0);
    expect(settled.availableCents).toBe(5000);
    expect(assertPosCollectable(ord, settled, 5000).availableCents).toBe(5000);
  });

  test('restaurant-credit gross refund rows are not scaled up', async () => {
    const ord = order({ payment_status: 'partially_refunded' });
    const client = {
      query: jest.fn(async (sql) => {
        if (/AS settled_cents/.test(String(sql))) {
          return { rows: [{
            settled_cents: 10000, refunded_cents: 5000, pending_cents: 0,
            pending_refund_cents: 0, gross_refund_cents: 5000, cash_refund_cents: 0,
          }] };
        }
        return { rows: [{ n: 1, net_minor: 2000, amount_minor: 2000, restored_minor: 0 }] };
      }),
    };
    const payable = await loadFoodOrderPayable(client, ord);
    expect(payable.refundedGrossCents).toBe(5000);
    expect(payable.restorePendingMinor).toBe(1000);
    expect(() => assertPosCollectable(ord, payable, 1000))
      .toThrow(expect.objectContaining({ code: 'bonus_restore_pending' }));
  });

  test('no refund and no failure means no restore pending', () => {
    const ord = order({ payment_status: 'requires_payment' });
    const payable = payableFor(ord, {}, alloc(2000, 0));
    expect(payable.restorePendingMinor).toBe(0);
    expect(assertPosCollectable(ord, payable, 8000).availableCents).toBe(8000);
  });
});

describe('expiry webhook mirror race', () => {
  test('fail flip re-checks POS activity inside the UPDATE', async () => {
    const ord = order({
      payment_status: 'requires_payment',
      metadata: { paymentMode: 'pay_now', checkoutSessionId: 'cs_1' },
    });
    mockQuery.mockImplementation(async (sql) => {
      const text = String(sql);
      if (/SELECT \* FROM food_orders WHERE id = \$1::bigint/.test(text)) {
        return { rows: [ord], rowCount: 1 };
      }
      if (/AS settled_cents/.test(text)) {
        return { rows: [{
          settled_cents: 0, refunded_cents: 0, pending_cents: 0, pending_refund_cents: 0,
          gross_refund_cents: 0, cash_refund_cents: 0,
        }], rowCount: 1 };
      }
      if (/credit_bonus_spend_allocations/.test(text)) {
        return { rows: [{ n: 1, net_minor: 2000, amount_minor: 2000, restored_minor: 0 }], rowCount: 1 };
      }
      if (/UPDATE food_orders/.test(text)) {
        // Counter money committed after the unlocked pre-check: the
        // in-UPDATE POS condition matches no row in production.
        return { rows: [], rowCount: 0 };
      }
      return { rows: [], rowCount: 0 };
    });
    const webhook = require('../controllers/webhookController');
    const result = await webhook.applyCheckoutSessionNotPaid(
      { id: 'cs_1', metadata: { food_order_id: '44' } }, 'expired');
    expect(result.food).toBe(0);
    const flip = mockQuery.mock.calls.find(([sql]) => /UPDATE food_orders/.test(String(sql)));
    expect(flip).toBeTruthy();
    expect(String(flip[0])).toMatch(/restaurant_pos_payments pos/);
    expect(String(flip[0])).toMatch(/pos\.status = 'pending'/);
  });
});
