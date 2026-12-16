'use strict';
// Fix7 slice A: food POS / Terminal / sweep interleavings. Money
// fails closed: one shared payable calculation gates counter
// collection, session mint/resume, split/merge/void, bonus restore,
// and global payment-state reconcile.
const { mockQuery, resetMocks } = require('./setup');

const mockAdjust = jest.fn();
const mockRestoreSpent = jest.fn();
jest.mock('../services/creditCashbackService', () => ({
  getConfig: jest.fn().mockResolvedValue({ vest_delay_days_food: 1 }),
  earn: jest.fn().mockResolvedValue({ earned: false, totalMinor: 0 }),
  adjustForRefund: (...args) => mockAdjust(...args),
  restoreSpentBonus: (...args) => mockRestoreSpent(...args),
  preview: jest.fn().mockResolvedValue({ totalMinor: 0 }),
  payoutBoost: jest.fn().mockResolvedValue({ boosted: false, bonusMinor: 0 }),
}));
jest.mock('../services/creditBonusNotifications', () => ({
  notifyEarn: jest.fn().mockResolvedValue(null),
  notifyClawback: jest.fn().mockResolvedValue(null),
}));

const ledger = require('../services/restaurantPosPaymentLedgerService');
const {
  computeFoodOrderPayable,
  assertPosCollectable,
  assertPosVoidable,
  assertSessionMintable,
  grossRefundedFromPosRefunds,
  reconcilePosOrderPayment,
  applyStripePaymentIntent,
  applyStripeRefund,
  applyStripeChargeRefund,
} = ledger;
const { foodEarnInputs } = require('../services/foodCashbackService');

const USER = '00000000-0000-4000-8000-000000000123';
const future = () => new Date(Date.now() + 3600000).toISOString();
const past = () => new Date(Date.now() - 3600000).toISOString();

function order(over = {}) {
  return {
    id: 44,
    restaurant_id: 3,
    customer_id: null,
    status: 'received',
    payment_status: 'unpaid',
    pos_ticket_state: 'open',
    total_cents: 10000,
    subtotal_cents: 10000,
    discount_cents: 0,
    bonus_paid_minor: 0,
    currency_code: 'USD',
    metadata: { paymentMode: 'pay_at_counter' },
    created_at: new Date(),
    ...over,
  };
}
function payableFor(ord, pos = {}, alloc = null) {
  return computeFoodOrderPayable({ order: ord, posTotals: pos, bonusAllocations: alloc });
}
function route(handlers) {
  mockQuery.mockImplementation(async (sql, params) => {
    const text = String(sql);
    for (const [re, fn] of handlers) {
      if (re.test(text)) return typeof fn === 'function' ? fn(text, params) : fn;
    }
    return { rows: [], rowCount: 0 };
  });
}

beforeEach(() => {
  resetMocks();
  mockAdjust.mockReset();
  mockAdjust.mockResolvedValue({ details: [], clawedMinor: 0, offsetMinor: 0 });
  mockRestoreSpent.mockReset();
  mockRestoreSpent.mockResolvedValue({ restoredMinor: 1000 });
});

describe('shared payable gates', () => {
  test('session-open Terminal and manual collection refuse 409', () => {
    const ord = order({
      payment_status: 'requires_payment',
      bonus_paid_minor: 2000,
      metadata: {
        paymentMode: 'pay_now',
        checkoutSessionId: 'cs_1',
        stripeCheckout: { sessionId: 'cs_1', expiresAt: future() },
      },
    });
    const payable = payableFor(ord, {}, { count: 1, netMinor: 2000 });
    expect(payable.sessionOpen).toBe(true);
    expect(payable.cashDueCents).toBe(8000);
    expect(() => assertPosCollectable(ord, payable, 8000))
      .toThrow(expect.objectContaining({ code: 'checkout_session_open', status: 409 }));
  });

  test('POS partial then session resume or replay refuses 409', () => {
    const ord = order({
      payment_status: 'requires_payment',
      metadata: { paymentMode: 'pay_now', checkoutSessionId: 'cs_1' },
    });
    const payable = payableFor(ord, { settledCents: 4000 });
    expect(payable.hasPosBlocker).toBe(true);
    expect(() => assertSessionMintable(ord, payable))
      .toThrow(expect.objectContaining({ code: 'pos_payment_activity_blocks_checkout' }));
    const pending = payableFor(ord, { pendingCents: 4000 });
    expect(() => assertSessionMintable(ord, pending))
      .toThrow(expect.objectContaining({ code: 'pos_payment_activity_blocks_checkout' }));
  });

  test('paid wallet, Credit, card, and comped orders refuse counter collection', () => {
    const cases = [
      order({ payment_status: 'paid', metadata: { paymentMode: 'wallet_credit' } }),
      order({ payment_status: 'paid', metadata: { restaurantPaymentMode: 'oxsteedCredit' } }),
      order({ payment_status: 'paid', metadata: { paymentMode: 'card' } }),
      order({ payment_status: 'comped', metadata: { paymentMode: 'pay_at_counter' } }),
    ];
    for (const ord of cases) {
      const payable = payableFor(ord);
      expect(payable.availableCents).toBe(0);
      expect(() => assertPosCollectable(ord, payable, 100))
        .toThrow(expect.objectContaining({ code: 'order_already_paid' }));
    }
  });

  test('expiry restore makes the full total collectable at POS again', () => {
    const ord = order({
      payment_status: 'failed',
      bonus_paid_minor: 2000,
      metadata: {
        paymentMode: 'pay_now',
        checkoutSessionId: 'cs_1',
        stripeCheckout: { sessionId: 'cs_1', expiresAt: past() },
      },
    });
    // Allocations fully restored: net bonus is zero, so the gross
    // stamp no longer discounts the ticket.
    const payable = payableFor(ord, {}, { count: 1, netMinor: 0 });
    expect(payable.sessionOpen).toBe(false);
    expect(payable.netBonusMinor).toBe(0);
    expect(payable.availableCents).toBe(10000);
    expect(assertPosCollectable(ord, payable, 10000).availableCents).toBe(10000);
  });

  test('partially refunded prepaid order can re-pay only the refunded share', () => {
    const ord = order({
      payment_status: 'partially_refunded',
      bonus_paid_minor: 2000,
      metadata: { paymentMode: 'pay_now', refunded_cents: 5000 },
    });
    // Half refunded: half the bonus restored, cash due 9000, the
    // session kept 4000 cash, so 5000 (the gross refund) is owed.
    const payable = payableFor(ord, {}, { count: 1, netMinor: 1000 });
    expect(payable.nonPosSettledCashCents).toBe(4000);
    expect(payable.availableCents).toBe(5000);
  });

  test('pending Terminal refund blocks a manual refund of the same money', () => {
    const ord = order({ payment_status: 'paid' });
    const payable = payableFor(ord, { settledCents: 8000, pendingRefundCents: 8000 });
    expect(payable.refundAvailableCents).toBe(0);
    const partial = payableFor(ord, { settledCents: 8000, pendingRefundCents: 3000 });
    expect(partial.refundAvailableCents).toBe(5000);
  });

  test('void beside a live session, bonus, or paid money refuses 409', () => {
    const sessionOrder = order({
      payment_status: 'requires_payment',
      metadata: {
        paymentMode: 'pay_now',
        checkoutSessionId: 'cs_1',
        stripeCheckout: { sessionId: 'cs_1', expiresAt: future() },
      },
    });
    expect(() => assertPosVoidable(sessionOrder, payableFor(sessionOrder)))
      .toThrow(expect.objectContaining({ code: 'pos_ticket_has_online_payment' }));
    const paidOrder = order({ payment_status: 'paid', metadata: { paymentMode: 'oxsteed_credit' } });
    expect(() => assertPosVoidable(paidOrder, payableFor(paidOrder)))
      .toThrow(expect.objectContaining({ code: 'paid_ticket_requires_refund' }));
    const bonusOrder = order({ bonus_paid_minor: 2000 });
    expect(() => assertPosVoidable(
      bonusOrder, payableFor(bonusOrder, {}, { count: 1, netMinor: 2000 })))
      .toThrow(expect.objectContaining({ code: 'pos_ticket_has_online_payment' }));
  });

  test('split and merge beside a live session refuse 409', async () => {
    const appFlow = require('../controllers/restaurantAppFlowController');
    const ord = order({
      payment_status: 'requires_payment',
      metadata: {
        paymentMode: 'pay_now',
        checkoutSessionId: 'cs_1',
        stripeCheckout: { sessionId: 'cs_1', expiresAt: future() },
      },
    });
    const client = { query: jest.fn().mockResolvedValue({ rows: [{ payment_count: 0 }] }) };
    await expect(appFlow._assertMutablePosOrders(client, 3, [ord]))
      .rejects.toMatchObject({ code: 'pos_ticket_has_online_payment', status: 409 });
  });

  test('full POS cash refund converts to a 100 percent gross refund', () => {
    const ord = order({ bonus_paid_minor: 2000 });
    expect(grossRefundedFromPosRefunds({ order: ord, cashRefundCents: 8000 })).toBe(10000);
    expect(grossRefundedFromPosRefunds({ order: ord, cashRefundCents: 4000 })).toBe(5000);
    // Restaurant-credit refunds are recorded gross and count as-is.
    expect(grossRefundedFromPosRefunds({ order: ord, grossRefundCents: 5000 })).toBe(5000);
  });

  test('earn base uses net bonus and a full comp earns zero as comped', () => {
    const ord = order({
      payment_status: 'paid',
      bonus_paid_minor: 2000,
      platform_fee_cents: 1000,
      metadata: { paymentMode: 'card' },
    });
    expect(foodEarnInputs({ order: ord, netBonusMinor: 0 }).eligibleBaseMinor).toBe(10000);
    expect(foodEarnInputs({ order: ord, netBonusMinor: 2000 }).eligibleBaseMinor).toBe(8000);
    expect(foodEarnInputs({ order: ord, compPaidCents: 8000, netBonusMinor: 2000 }).zeroReason)
      .toBe('comped');
  });
});

// Mock client for ledger reconcile/apply paths, routed by SQL shape.
function ledgerClient({ ord, totals = {}, alloc = null, paymentRow = null, pendingRefunds = [] }) {
  const calls = [];
  const client = {
    calls,
    query: jest.fn(async (sql, params) => {
      const text = String(sql);
      calls.push({ sql: text, params });
      if (/SELECT \* FROM food_orders WHERE id = \$1 FOR UPDATE/.test(text)) {
        return { rows: [ord] };
      }
      if (/AS paid_cents/.test(text)) {
        return { rows: [{
          paid_cents: totals.settledCents || 0,
          refunded_cents: totals.refundedCents || 0,
          pending_payments: totals.pendingCents ? 1 : 0,
          pending_cents: totals.pendingCents || 0,
          pending_refund_cents: totals.pendingRefundCents || 0,
        }] };
      }
      if (/AS settled_cents/.test(text)) {
        return { rows: [{
          settled_cents: totals.settledCents || 0,
          refunded_cents: totals.refundedCents || 0,
          pending_cents: totals.pendingCents || 0,
          pending_refund_cents: totals.pendingRefundCents || 0,
        }] };
      }
      if (/credit_bonus_spend_allocations/.test(text)) {
        return { rows: [alloc || { n: 0, net_minor: 0 }] };
      }
      if (/AS gross_refund_cents/.test(text)) {
        return { rows: [{ gross_refund_cents: 0, cash_refund_cents: totals.refundedCents || 0 }] };
      }
      if (/SELECT p\.\*, fo\.currency_code/.test(text)) {
        return { rows: paymentRow ? [{ ...paymentRow, order_currency: 'USD' }] : [] };
      }
      if (/status = 'pending'[\s\S]*originalPaymentId/.test(text) && /SELECT id, amount_cents/.test(text)) {
        return { rows: pendingRefunds };
      }
      if (/UPDATE food_orders/.test(text)) {
        return { rows: [{ ...ord, payment_status: params[0] }] };
      }
      if (/UPDATE restaurant_pos_payments/.test(text)) {
        return { rows: [{ ...(paymentRow || {}), status: params[0], food_order_id: ord.id }] };
      }
      return { rows: [], rowCount: 0 };
    }),
  };
  return client;
}

describe('global monotonic reconcile', () => {
  test('paid order with a pending POS tender stays paid', async () => {
    const ord = order({ payment_status: 'paid', metadata: { paymentMode: 'oxsteed_credit' } });
    const client = ledgerClient({ ord, totals: { pendingCents: 5000 } });
    const result = await reconcilePosOrderPayment(client, ord.id);
    expect(result.order.payment_status).toBe('paid');
  });

  test('paid wallet order with no POS rows is never downgraded by a read reconcile', async () => {
    const ord = order({ payment_status: 'paid', metadata: { paymentMode: 'wallet_credit' } });
    const client = ledgerClient({ ord, totals: {} });
    const result = await reconcilePosOrderPayment(client, ord.id);
    expect(result.order.payment_status).toBe('paid');
  });

  test('comped order stays comped beside POS rows', async () => {
    const ord = order({ payment_status: 'comped' });
    const client = ledgerClient({ ord, totals: { settledCents: 10000 } });
    const result = await reconcilePosOrderPayment(client, ord.id);
    expect(result.order.payment_status).toBe('comped');
  });

  test('POS cash covering the cash due marks paid despite the bonus share', async () => {
    const ord = order({ bonus_paid_minor: 2000 });
    const client = ledgerClient({
      ord,
      totals: { settledCents: 8000 },
      alloc: { n: 1, net_minor: 2000 },
    });
    const result = await reconcilePosOrderPayment(client, ord.id);
    expect(result.order.payment_status).toBe('paid');
  });

  test('partial POS payment stays requires_payment, never paid', async () => {
    const ord = order({ payment_status: 'requires_payment' });
    const client = ledgerClient({ ord, totals: { settledCents: 4000 } });
    const result = await reconcilePosOrderPayment(client, ord.id);
    expect(result.order.payment_status).toBe('requires_payment');
  });
});

describe('Terminal webhook ledger application', () => {
  const cardRow = {
    id: 901, food_order_id: 44, amount_cents: 4000, payment_type: 'card',
    provider: 'stripe_terminal', provider_payment_intent_id: 'pi_pos_1',
    provider_account_id: null, status: 'pending', metadata: {},
  };

  test('requires-capture authorization validates amount, not zero received', async () => {
    const ord = order({ payment_status: 'requires_payment' });
    const client = ledgerClient({ ord, totals: { pendingCents: 4000 }, paymentRow: cardRow });
    const result = await applyStripePaymentIntent(client, {
      id: 'pi_pos_1', status: 'requires_capture', amount: 4000,
      amount_capturable: 4000, amount_received: 0, currency: 'usd',
    });
    expect(result.payment.status).toBe('pending');
    expect(result.order.payment_status).toBe('requires_payment');
  });

  test('partial Terminal capture does not pay the whole order', async () => {
    const ord = order({ payment_status: 'requires_payment' });
    const client = ledgerClient({ ord, totals: { settledCents: 4000 }, paymentRow: cardRow });
    const result = await applyStripePaymentIntent(client, {
      id: 'pi_pos_1', status: 'succeeded', amount: 4000,
      amount_received: 4000, currency: 'usd', latest_charge: 'ch_1',
    });
    expect(result.payment.status).toBe('captured');
    expect(result.order.payment_status).toBe('requires_payment');
  });

  test('Terminal decline fails the tender, not the whole order', async () => {
    const ord = order({ payment_status: 'requires_payment' });
    const client = ledgerClient({ ord, totals: {}, paymentRow: cardRow });
    const result = await applyStripePaymentIntent(client, {
      id: 'pi_pos_1', status: 'requires_payment_method', amount: 4000,
      amount_received: 0, currency: 'usd',
      last_payment_error: { message: 'card declined' },
    });
    expect(result.payment.status).toBe('failed');
    expect(result.order.payment_status).not.toBe('failed');
  });

  test('charge.refunded before refund.updated promotes the pending row, one row total', async () => {
    const ord = order({ payment_status: 'paid' });
    const client = ledgerClient({
      ord,
      totals: { settledCents: 4000, refundedCents: 4000 },
      paymentRow: { ...cardRow, status: 'captured' },
      pendingRefunds: [{ id: 902, amount_cents: 4000, provider_refund_id: null }],
    });
    await applyStripeChargeRefund(client, {
      id: 'ch_1', payment_intent: 'pi_pos_1', amount: 4000,
      amount_refunded: 4000, currency: 'usd',
      refunds: { data: [{ id: 're_1', amount: 4000 }] },
    });
    const inserts = client.calls.filter((c) => /INSERT INTO restaurant_pos_payments/.test(c.sql));
    expect(inserts).toHaveLength(0);
    const promotions = client.calls.filter((c) => /SET status = 'refunded'/.test(c.sql));
    expect(promotions).toHaveLength(1);
    expect(promotions[0].params[0]).toBe(902);
  });

  test('refund status update is monotonic against out-of-order events', async () => {
    const ord = order({ payment_status: 'refunded' });
    const refundRow = {
      id: 902, food_order_id: 44, amount_cents: 4000, payment_type: 'refund',
      provider: 'stripe_terminal', provider_payment_intent_id: 'pi_pos_1',
      provider_refund_id: 're_1', status: 'refunded',
      metadata: { originalPaymentId: 901 },
    };
    const client = ledgerClient({ ord, totals: { settledCents: 4000, refundedCents: 4000 }, paymentRow: refundRow });
    // Original payment lookup returns the refund row shape; give it
    // the card identity the verifier expects via a second route.
    const baseQuery = client.query.getMockImplementation();
    client.query.mockImplementation(async (sql, params) => {
      if (/SELECT id, provider_payment_intent_id, provider_account_id/.test(String(sql))) {
        return { rows: [{ id: 901, provider_payment_intent_id: 'pi_pos_1', provider_account_id: null }] };
      }
      return baseQuery(sql, params);
    });
    await applyStripeRefund(client, {
      id: 're_1', status: 'pending', amount: 4000, currency: 'usd',
      payment_intent: 'pi_pos_1', metadata: { pos_refund_payment_id: '902' },
    });
    const update = client.calls.find((c) => /UPDATE restaurant_pos_payments/.test(c.sql)
      && /provider_refund_id/.test(c.sql));
    expect(update.sql).toMatch(/CASE WHEN status = 'refunded' THEN status/);
  });
});

describe('session expiry beside POS money', () => {
  test('expiry with a POS partial withholds fail and bonus restore', async () => {
    const ord = order({
      payment_status: 'requires_payment',
      bonus_paid_minor: 2000,
      customer_id: USER,
      metadata: { paymentMode: 'pay_now', checkoutSessionId: 'cs_1' },
    });
    route([
      [/SELECT \* FROM food_orders WHERE id = \$1::bigint/, { rows: [ord], rowCount: 1 }],
      [/AS settled_cents/, { rows: [{
        settled_cents: 4000, refunded_cents: 0, pending_cents: 0, pending_refund_cents: 0,
      }], rowCount: 1 }],
      [/credit_bonus_spend_allocations/, { rows: [{ n: 1, net_minor: 2000 }], rowCount: 1 }],
      [/UPDATE qr_payments/, { rows: [], rowCount: 0 }],
    ]);
    const webhook = require('../controllers/webhookController');
    const result = await webhook.applyCheckoutSessionNotPaid(
      { id: 'cs_1', metadata: { food_order_id: '44' } }, 'expired');
    expect(result).toMatchObject({ food: 0, posBlocked: true });
    expect(mockQuery.mock.calls.some(([sql]) => /UPDATE food_orders/.test(String(sql)))).toBe(false);
  });
});

describe('cancelled partial-refund sweep', () => {
  const cancelledRow = {
    id: 44,
    customer_id: USER,
    currency_code: 'USD',
    total_cents: 10000,
    bonus_paid_minor: 2000,
    created_at: new Date(),
    payment_status: 'refunded',
    status: 'cancelled',
    stripe_payment_intent_id: 'pi_1',
    pos_refunded_cents: 0,
    metadata: {
      paymentMode: 'pay_now',
      checkoutSessionId: 'cs_1',
      stripeCheckout: { sessionId: 'cs_1', connectedAccountId: 'acct_1' },
      refunded_cents: 5000,
    },
  };

  function sweepRoutes() {
    route([
      [/FROM food_card_payment_intents i/, { rows: [], rowCount: 0 }],
      [/bonusTopupTransferId/, { rows: [], rowCount: 0 }],
      [/fo\.status = 'cancelled'/, { rows: [cancelledRow], rowCount: 1 }],
      [/fo\.payment_status = 'failed'/, { rows: [], rowCount: 0 }],
      [/payout-boost:food_order/, { rows: [], rowCount: 0 }],
      [/credit_bonus_lots/, { rows: [], rowCount: 0 }],
      [/credit_bonus_earn_events e/, { rows: [], rowCount: 0 }],
      [/AS settled_cents/, { rows: [{
        settled_cents: 0, refunded_cents: 0, pending_cents: 0, pending_refund_cents: 0,
      }], rowCount: 1 }],
      [/AS gross_refund_cents/, { rows: [{ gross_refund_cents: 0, cash_refund_cents: 0 }], rowCount: 1 }],
      [/SELECT \* FROM food_orders WHERE id = \$1/, { rows: [cancelledRow], rowCount: 1 }],
      [/SUM\(amount_minor\)/, { rows: [{ amount_minor: 2000, restored_minor: 1000 }], rowCount: 1 }],
      [/credit_bonus_spend_allocations/, { rows: [{ n: 1, net_minor: 2000 }], rowCount: 1 }],
    ]);
  }

  test('retires the session first, restores the remainder, then stamps done', async () => {
    sweepRoutes();
    const stripe = { checkout: { sessions: {
      retrieve: jest.fn().mockResolvedValue({ id: 'cs_1', status: 'open', payment_status: 'unpaid' }),
      expire: jest.fn().mockResolvedValue({ id: 'cs_1', status: 'expired', payment_status: 'unpaid' }),
    } } };
    const { sweepFoodCashback } = require('../services/foodCashbackService');
    const result = await sweepFoodCashback({ limit: 10, stripeClient: stripe });
    expect(stripe.checkout.sessions.expire).toHaveBeenCalled();
    expect(mockRestoreSpent).toHaveBeenCalledWith(expect.objectContaining({ fractionBps: 5000 }));
    const stamp = mockQuery.mock.calls.find(([sql]) => /cancelledTenderReconciledCents/.test(String(sql))
      && /UPDATE food_orders/.test(String(sql)));
    expect(stamp).toBeTruthy();
    expect(stamp[1]).toEqual([44, 5000]);
    expect(result.failed).toBe(0);
  });

  test('unretired session withholds the remainder restore and the stamp', async () => {
    sweepRoutes();
    const stripe = { checkout: { sessions: {
      retrieve: jest.fn().mockResolvedValue({ id: 'cs_1', status: 'open', payment_status: 'unpaid' }),
      expire: jest.fn().mockRejectedValue(new Error('stripe down')),
    } } };
    const { sweepFoodCashback } = require('../services/foodCashbackService');
    const result = await sweepFoodCashback({ limit: 10, stripeClient: stripe });
    expect(mockRestoreSpent).not.toHaveBeenCalled();
    const stamp = mockQuery.mock.calls.find(([sql]) => /cancelledTenderReconciledCents', \$2/.test(String(sql)));
    expect(stamp).toBeFalsy();
    expect(result.failed).toBeGreaterThan(0);
  });
});
