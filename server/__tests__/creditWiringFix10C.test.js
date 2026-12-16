'use strict';
// Fix10 slice C (cancelled POS exit): a cancelled food order with
// settled counter money had no working exit. The sweep withholds the
// bonus restore beside net POS money and tells the operator the POS
// leg must refund first, but the generic POS refund refused every
// cancelled (and voided/refunded) ticket with ticket_not_payable, so
// cash and bonus stranded together. A partial counter tender that was
// then refunded in full also restored only the refund fraction of the
// bonus, stranding the never-paid share forever once the reconciled
// stamp excluded the order from the cancelled scan.
// Money math used below: total 10000, bonus tender 2000, cash due
// 8000. Full exit returns 8000 cash plus 2000 bonus exactly once.
// Partial tender 4000 refunded in full returns 4000 cash plus the
// full 2000 bonus (the other 4000 cash was never collected), never
// 4000 plus only 1000. A prep-fee cancel that kept 2000 cash returns
// only the 7500 gross fraction, 1500 of bonus.
const fs = require('fs');
const path = require('path');
const express = require('express');
const request = require('supertest');
const { mockQuery, resetMocks } = require('./setup');
const { errorHandler } = require('../middleware/errorHandler');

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
jest.mock('../services/refundNotification', () => ({
  notifyRefundIssued: jest.fn().mockResolvedValue({ notified: true }),
}));
jest.mock('../growth/emit', () => ({
  emitDomainEvent: jest.fn().mockResolvedValue(null),
  foodEventProps: jest.fn(() => ({})),
}));

const appFlow = require('../controllers/restaurantAppFlowController');
const foodCashback = require('../services/foodCashbackService');
const { computeFoodOrderPayable } = require('../services/restaurantPosPaymentLedgerService');

const USER = '00000000-0000-4000-8000-000000000123';
const RESTAURANT_ID = 3;
const ORDER_ID = 44;

function accessRow() {
  return {
    id: RESTAURANT_ID,
    business_id: 42,
    display_name: 'Ox Burger Lab',
    status: 'active',
    currency_code: 'USD',
    settings: {},
    effective_role: 'owner',
    owner_user_id: USER,
    business_owner_id: USER,
  };
}

function baseOrder(over = {}) {
  return {
    id: ORDER_ID,
    restaurant_id: RESTAURANT_ID,
    business_id: 42,
    customer_id: USER,
    status: 'cancelled',
    payment_status: 'paid',
    pos_ticket_state: 'closed',
    total_cents: 10000,
    subtotal_cents: 10000,
    discount_cents: 0,
    bonus_paid_minor: 2000,
    currency_code: 'USD',
    location_id: null,
    stripe_payment_intent_id: null,
    metadata: { paymentMode: 'pay_at_counter', restaurantPaymentMode: 'pay_at_restaurant' },
    created_at: new Date(),
    ...over,
  };
}

// Stateful SQL-routed fixture: payments and the order mutate the way
// the real ledger would, so refund availability, replay, and the
// reconcile payment_status are exercised, not scripted per query.
function installFixture({ order, payments = [], alloc = { n: 1, net_minor: 2000, amount_minor: 2000, restored_minor: 0 } }) {
  const state = {
    order: { ...order, metadata: { ...(order.metadata || {}) } },
    payments: payments.map((p, i) => ({
      id: 900 + i,
      restaurant_id: RESTAURANT_ID,
      food_order_id: ORDER_ID,
      shift_id: null,
      status: 'captured',
      provider: null,
      metadata: {},
      refunded_amount_cents: 0,
      ...p,
    })),
    alloc: { ...alloc },
    nextPaymentId: 950,
    calls: [],
  };
  const settled = () => state.payments.filter((p) => p.payment_type !== 'refund'
    && ['recorded', 'captured'].includes(p.status));
  const refunds = () => state.payments.filter((p) => p.payment_type === 'refund'
    && ['recorded', 'captured', 'refunded'].includes(p.status));
  const sum = (rows) => rows.reduce((s, p) => s + Number(p.amount_cents || 0), 0);
  const isGrossWallet = (p) => p.provider === 'food_wallet'
    && p.metadata?.amountBasis !== 'cash'
    && p.metadata?.source !== 'pos_restaurant_credit';
  const totalsRow = () => ({
    settled_cents: sum(settled()),
    paid_cents: sum(settled()),
    refunded_cents: sum(refunds()),
    pending_cents: sum(state.payments.filter((p) => p.payment_type !== 'refund' && p.status === 'pending')),
    pending_payments: state.payments.filter((p) => p.payment_type !== 'refund' && p.status === 'pending').length,
    pending_refund_cents: sum(state.payments.filter((p) => p.payment_type === 'refund' && p.status === 'pending')),
    gross_refund_cents: sum(refunds().filter((p) => p.provider === 'food_wallet' && p.metadata?.amountBasis !== 'cash')),
    cash_refund_cents: sum(refunds().filter((p) => !(p.provider === 'food_wallet' && p.metadata?.amountBasis !== 'cash'))),
    gross_wallet_settled_cents: sum(settled().filter(isGrossWallet)),
    comp_settled_cents: sum(settled().filter((p) => p.payment_type === 'comp')),
  });

  mockQuery.mockImplementation(async (sql, params = []) => {
    const text = String(sql);
    state.calls.push({ sql: text, params });
    if (/FROM food_restaurants/.test(text) && /effective_role/.test(text)) {
      return { rows: [accessRow()], rowCount: 1 };
    }
    if (/starts_with\(idempotency_key/.test(text)) {
      const key = params[2];
      const rows = state.payments.filter((p) => p.payment_type === 'refund'
        && p.idempotency_key
        && (p.idempotency_key === key || p.idempotency_key.startsWith(`${key}:`)));
      return { rows, rowCount: rows.length };
    }
    if (/WHERE restaurant_id = \$1 AND idempotency_key = \$2/.test(text)) {
      const rows = state.payments.filter((p) => p.idempotency_key === params[1]);
      return { rows, rowCount: rows.length };
    }
    if (/AS settled_cents/.test(text) || /AS paid_cents/.test(text)) {
      return { rows: [totalsRow()], rowCount: 1 };
    }
    if (/AS gross_refund_cents/.test(text) && /FROM restaurant_pos_payments/.test(text)) {
      const t = totalsRow();
      return { rows: [{ gross_refund_cents: t.gross_refund_cents, cash_refund_cents: t.cash_refund_cents }], rowCount: 1 };
    }
    if (/credit_bonus_spend_allocations/.test(text)) {
      if (/SUM\(amount_minor\)/.test(text)) {
        return { rows: [{ amount_minor: state.alloc.amount_minor, restored_minor: state.alloc.restored_minor }], rowCount: 1 };
      }
      return { rows: [state.alloc], rowCount: 1 };
    }
    if (/payment_type = 'wallet_credit'/.test(text) || /payment_type = 'oxsteed_credit'/.test(text)) {
      return { rows: [], rowCount: 0 };
    }
    if (/AS captured_cents/.test(text)) {
      return { rows: [{ captured_cents: 0, refunded_cents: 0 }], rowCount: 1 };
    }
    if (/INSERT INTO restaurant_pos_payments/.test(text)) {
      const payment = {
        id: state.nextPaymentId++,
        restaurant_id: params[0],
        food_order_id: params[1],
        shift_id: params[2],
        payment_type: params[3],
        amount_cents: params[4],
        status: params[5],
        reference: params[6],
        note: params[7],
        metadata: params[8],
        idempotency_key: params[9],
        created_by: params[10],
        location_id: params[12] ?? null,
        provider: null,
        refunded_amount_cents: 0,
      };
      state.payments.push(payment);
      return { rows: [payment], rowCount: 1 };
    }
    if (/UPDATE food_orders/.test(text) && /posPaymentSummary/.test(text)) {
      state.order = {
        ...state.order,
        payment_status: params[0],
        pos_ticket_state: params[0] === 'refunded' ? 'refunded' : state.order.pos_ticket_state,
        metadata: {
          ...state.order.metadata,
          posPaymentSummary: {
            paidCents: params[2],
            refundedCents: params[3],
            netPaidCents: params[4],
            pendingPayments: params[5],
            availableCents: params[6],
            cashDueCents: params[7],
            paymentStatus: params[0],
          },
        },
      };
      return { rows: [{ ...state.order }], rowCount: 1 };
    }
    if (/UPDATE food_orders/.test(text)) {
      return { rows: [{ ...state.order }], rowCount: 1 };
    }
    if (/FROM food_orders/.test(text)) {
      return { rows: [{ ...state.order }], rowCount: 1 };
    }
    return { rows: [], rowCount: 0 };
  });
  return state;
}

function buildApp() {
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    req.user = { id: USER, email: 'owner@example.com', role: 'customer' };
    next();
  });
  app.post('/api/restaurants/:restaurantId/pos/orders/:orderId/payments', appFlow.recordPosPayment);
  app.post('/api/restaurants/:restaurantId/pos/orders/:orderId/refund', appFlow.refundPosOrder);
  app.use(errorHandler);
  return app;
}

const flushHooks = () => new Promise((resolve) => setImmediate(resolve));

beforeEach(() => {
  resetMocks();
  mockAdjust.mockReset();
  mockAdjust.mockResolvedValue({ details: [], clawedMinor: 0, offsetMinor: 0 });
  mockRestoreSpent.mockReset();
  mockRestoreSpent.mockImplementation(async ({ fractionBps }) => ({
    restoredMinor: Math.floor((2000 * fractionBps) / 10000),
  }));
});

describe('cancelled POS refund exit (controller)', () => {
  test('cancelled fully paid ticket refunds the cash basis exactly once, replay safe', async () => {
    const state = installFixture({
      order: baseOrder(),
      payments: [{ payment_type: 'cash', amount_cents: 8000 }],
    });
    const app = buildApp();
    // Blank amount means the full remaining paid balance: 8000 cash,
    // never the 10000 gross total beside the 2000 bonus restore.
    const res = await request(app)
      .post(`/api/restaurants/${RESTAURANT_ID}/pos/orders/${ORDER_ID}/refund`)
      .set('Idempotency-Key', 'fix10c-cancel-full')
      .send({ reason: 'Order cancelled' });
    expect(res.status).toBe(201);
    expect(res.body.payment.payment_type).toBe('refund');
    expect(res.body.payment.amount_cents).toBe(8000);
    expect(res.body.payment.metadata.amountBasis).toBe('cash');
    expect(res.body.order.payment_status).toBe('refunded');
    await flushHooks();
    // Bonus returns in full through the refund hook, exactly the
    // 2000 tender, so cash plus bonus equals the total once.
    expect(mockRestoreSpent).toHaveBeenCalledWith(
      expect.objectContaining({ fractionBps: 10000 }));

    const replay = await request(app)
      .post(`/api/restaurants/${RESTAURANT_ID}/pos/orders/${ORDER_ID}/refund`)
      .set('Idempotency-Key', 'fix10c-cancel-full')
      .send({ reason: 'Order cancelled' });
    expect(replay.status).toBe(200);
    expect(replay.body.replayed).toBe(true);
    expect(state.payments.filter((p) => p.payment_type === 'refund')).toHaveLength(1);

    const second = await request(app)
      .post(`/api/restaurants/${RESTAURANT_ID}/pos/orders/${ORDER_ID}/refund`)
      .set('Idempotency-Key', 'fix10c-cancel-second')
      .send({ amountCents: 1, reason: 'Again' });
    expect(second.status).toBe(409);
    expect(second.body.code || second.body.error?.code).toBe('refund_exceeds_payment');
    expect(state.payments.filter((p) => p.payment_type === 'refund')).toHaveLength(1);
  });

  test('cancelled partial tender refunds blank at the settled cash, then nothing remains', async () => {
    const state = installFixture({
      order: baseOrder({ payment_status: 'requires_payment', pos_ticket_state: 'open' }),
      payments: [{ payment_type: 'cash', amount_cents: 4000 }],
    });
    const res = await request(buildApp())
      .post(`/api/restaurants/${RESTAURANT_ID}/pos/orders/${ORDER_ID}/refund`)
      .set('Idempotency-Key', 'fix10c-cancel-partial')
      .send({ reason: 'Order cancelled' });
    expect(res.status).toBe(201);
    expect(res.body.payment.amount_cents).toBe(4000);
    await flushHooks();
    // All collected cash returned and the rest was never collected:
    // the full bonus tender returns, not the 50 percent fraction.
    expect(mockRestoreSpent).toHaveBeenCalledWith(
      expect.objectContaining({ fractionBps: 10000 }));
    expect(state.payments.filter((p) => p.payment_type === 'refund')).toHaveLength(1);
  });

  test('collection on a cancelled ticket still refuses, refund beside pending tender returns settled cash only', async () => {
    installFixture({
      order: baseOrder({ payment_status: 'requires_payment', pos_ticket_state: 'open' }),
      payments: [
        { payment_type: 'cash', amount_cents: 4000 },
        { payment_type: 'card', amount_cents: 4000, status: 'pending', provider: 'stripe_terminal' },
      ],
    });
    const app = buildApp();
    const collect = await request(app)
      .post(`/api/restaurants/${RESTAURANT_ID}/pos/orders/${ORDER_ID}/payments`)
      .send({ paymentType: 'cash', amountCents: 100, status: 'captured' });
    expect(collect.status).toBe(409);
    expect(collect.body.code || collect.body.error?.code).toBe('ticket_not_payable');

    const refund = await request(app)
      .post(`/api/restaurants/${RESTAURANT_ID}/pos/orders/${ORDER_ID}/refund`)
      .set('Idempotency-Key', 'fix10c-cancel-pending')
      .send({ reason: 'Order cancelled' });
    expect(refund.status).toBe(201);
    expect(refund.body.payment.amount_cents).toBe(4000);
    await flushHooks();
    // Pending tender still blocks the bonus restore: it may yet
    // capture, and restoring beside it would double-count.
    expect(mockRestoreSpent).not.toHaveBeenCalled();
  });

  test('voided and refunded tickets with stranded net cash still refund, capped at cash net', async () => {
    for (const ticketState of ['voided', 'refunded']) {
      const state = installFixture({
        order: baseOrder({ pos_ticket_state: ticketState }),
        payments: [
          { payment_type: 'cash', amount_cents: 8000 },
          { payment_type: 'refund', amount_cents: 3000, status: 'refunded', metadata: { amountBasis: 'cash' } },
        ],
      });
      const res = await request(buildApp())
        .post(`/api/restaurants/${RESTAURANT_ID}/pos/orders/${ORDER_ID}/refund`)
        .set('Idempotency-Key', `fix10c-${ticketState}-exit`)
        .send({ amountCents: 5001, reason: 'Stranded cash' });
      expect(res.status).toBe(409);
      expect(res.body.code || res.body.error?.code).toBe('refund_exceeds_payment');
      const ok = await request(buildApp())
        .post(`/api/restaurants/${RESTAURANT_ID}/pos/orders/${ORDER_ID}/refund`)
        .set('Idempotency-Key', `fix10c-${ticketState}-exit-ok`)
        .send({ amountCents: 5000, reason: 'Stranded cash' });
      expect(ok.status).toBe(201);
      expect(ok.body.payment.amount_cents).toBe(5000);
      expect(state.payments.filter((p) => p.payment_type === 'refund')).toHaveLength(2);
      await flushHooks();
      mockRestoreSpent.mockClear();
    }
  });

  test('comp coverage is not refundable cash on a cancelled ticket', async () => {
    installFixture({
      order: baseOrder({ payment_status: 'comped', bonus_paid_minor: 0 }),
      payments: [{ payment_type: 'comp', amount_cents: 10000 }],
    });
    const res = await request(buildApp())
      .post(`/api/restaurants/${RESTAURANT_ID}/pos/orders/${ORDER_ID}/refund`)
      .set('Idempotency-Key', 'fix10c-cancel-comp')
      .send({ reason: 'Order cancelled' });
    expect(res.status).toBe(409);
    expect(res.body.code || res.body.error?.code).toBe('refund_exceeds_payment');
  });
});

describe('cancelled bonus restore fraction (reconcile)', () => {
  test('partial tender refunded in full restores the full bonus', async () => {
    installFixture({
      order: baseOrder({ payment_status: 'refunded', pos_ticket_state: 'refunded' }),
      payments: [
        { payment_type: 'cash', amount_cents: 4000 },
        { payment_type: 'refund', amount_cents: 4000, status: 'refunded', metadata: { amountBasis: 'cash' } },
      ],
    });
    const result = await foodCashback.reconcileFoodRefund(ORDER_ID);
    expect(result.fractionBps).toBe(10000);
    expect(mockRestoreSpent).toHaveBeenCalledWith(
      expect.objectContaining({ fractionBps: 10000 }));
  });

  test('partial refund of a fully settled ticket restores only the fraction', async () => {
    installFixture({
      order: baseOrder({ payment_status: 'partially_refunded' }),
      payments: [
        { payment_type: 'cash', amount_cents: 8000 },
        { payment_type: 'refund', amount_cents: 4000, status: 'refunded', metadata: { amountBasis: 'cash' } },
      ],
    });
    const result = await foodCashback.reconcileFoodRefund(ORDER_ID);
    // 4000 cash kept plus 1000 net bonus equals the 5000 gross kept.
    expect(result.fractionBps).toBe(5000);
  });

  test('prep-fee cancel with a counter and no POS money keeps the fee share spent', async () => {
    installFixture({
      order: baseOrder({
        payment_status: 'refunded',
        metadata: { paymentMode: 'pay_now', refunded_cents: 7500 },
      }),
      payments: [],
    });
    const result = await foodCashback.reconcileFoodRefund(ORDER_ID);
    expect(result.fractionBps).toBe(7500);
    expect(mockRestoreSpent).toHaveBeenCalledWith(
      expect.objectContaining({ fractionBps: 7500 }));
  });

  test('pending tender blocks the cancelled restore until it resolves', async () => {
    const state = installFixture({
      order: baseOrder({ payment_status: 'refunded', pos_ticket_state: 'refunded' }),
      payments: [
        { payment_type: 'cash', amount_cents: 4000 },
        { payment_type: 'refund', amount_cents: 4000, status: 'refunded', metadata: { amountBasis: 'cash' } },
        { payment_type: 'card', amount_cents: 4000, status: 'pending', provider: 'stripe_terminal' },
      ],
    });
    const withheld = await foodCashback.reconcileFoodRefund(ORDER_ID);
    expect(withheld.skipped).toBe('pos_pending');
    expect(mockRestoreSpent).not.toHaveBeenCalled();
    state.payments[2].status = 'failed';
    const released = await foodCashback.reconcileFoodRefund(ORDER_ID);
    expect(released.fractionBps).toBe(10000);
  });

  test('online wallet gross row refunded at cash basis restores full bonus, no phantom', () => {
    const payable = computeFoodOrderPayable({
      order: baseOrder({ metadata: { paymentMode: 'restaurant_credit' } }),
      posTotals: {
        settledCents: 10000,
        grossWalletSettledCents: 10000,
        refundedCents: 8000,
        cashRefundCents: 8000,
        grossRefundCents: 0,
      },
      bonusAllocations: { count: 1, netMinor: 2000, amountMinor: 2000, restoredMinor: 0 },
    });
    expect(payable.posCashNetCents).toBe(0);
    expect(payable.refundAvailableCents).toBe(0);
    expect(payable.refundedGrossCents).toBe(10000);
    expect(payable.restorePendingMinor).toBe(2000);
  });
});

  test('admin wallet refund in the counter alone reduces POS refund availability', () => {
    // Admin wallet refunds stamp the gross counter but write no POS
    // refund row. Without this, a blank POS refund on the cancelled
    // ticket credits the wallet a second time.
    const payable = computeFoodOrderPayable({
      order: baseOrder({
        payment_status: 'partially_refunded',
        metadata: { paymentMode: 'wallet_credit', refunded_cents: 5000 },
      }),
      posTotals: {
        settledCents: 10000,
        grossWalletSettledCents: 10000,
        refundedCents: 0,
        cashRefundCents: 0,
        grossRefundCents: 0,
      },
      bonusAllocations: { count: 1, netMinor: 1000, amountMinor: 2000, restoredMinor: 1000 },
    });
    // 4000 cash already returned by admin; 4000 remains.
    expect(payable.refundAvailableCents).toBe(4000);
    const full = computeFoodOrderPayable({
      order: baseOrder({
        payment_status: 'refunded',
        metadata: { paymentMode: 'wallet_credit', refunded_cents: 10000 },
      }),
      posTotals: {
        settledCents: 10000,
        grossWalletSettledCents: 10000,
        refundedCents: 0,
        cashRefundCents: 0,
        grossRefundCents: 0,
      },
      bonusAllocations: { count: 1, netMinor: 0, amountMinor: 2000, restoredMinor: 2000 },
    });
    expect(full.refundAvailableCents).toBe(0);
  });

  test('refund row without a settled POS leg never inflates re-pay availability', () => {
    // Kitchen card refund row: 4000 cash returned on the card leg,
    // no settled POS row. Cash due after the 1000 bonus restore is
    // 9000, the card leg kept 4000, so re-pay is the 5000 gross
    // share, never 9000 beside the kept money.
    const payable = computeFoodOrderPayable({
      order: baseOrder({
        status: 'received',
        payment_status: 'partially_refunded',
        metadata: { paymentMode: 'card', refunded_cents: 5000 },
      }),
      posTotals: {
        settledCents: 0,
        refundedCents: 4000,
        cashRefundCents: 4000,
        grossRefundCents: 0,
      },
      bonusAllocations: { count: 1, netMinor: 1000, amountMinor: 2000, restoredMinor: 1000 },
    });
    expect(payable.availableCents).toBe(5000);
    expect(payable.refundAvailableCents).toBe(0);
  });

describe('cancelled sweep healing and merchant UI surface', () => {
  test('sweep scan does not exclude a stamped partial tender whose cash all returned', async () => {
    const order = baseOrder({
      payment_status: 'refunded',
      pos_ticket_state: 'refunded',
      metadata: {
        paymentMode: 'pay_at_counter',
        restaurantPaymentMode: 'pay_at_restaurant',
        cancelledTenderReconciledCents: 5000,
      },
    });
    const state = installFixture({
      order,
      payments: [
        { payment_type: 'cash', amount_cents: 4000 },
        { payment_type: 'refund', amount_cents: 4000, status: 'refunded', metadata: { amountBasis: 'cash' } },
      ],
      alloc: { n: 1, net_minor: 1000, amount_minor: 2000, restored_minor: 1000 },
    });
    const base = mockQuery.getMockImplementation();
    mockQuery.mockImplementation(async (sql, params) => {
      const text = String(sql);
      if (/fo\.status = 'cancelled'/.test(text) && /cancelledTenderReconciledCents/.test(text)) {
        state.calls.push({ sql: text, params });
        return { rows: [{ ...state.order, pos_refunded_cents: 4000 }], rowCount: 1 };
      }
      if (/FROM food_orders fo/.test(text) || /FROM food_card_payment_intents/.test(text)) {
        state.calls.push({ sql: text, params });
        return { rows: [], rowCount: 0 };
      }
      if (/cashbackSweepAttempts/.test(text)) return { rows: [], rowCount: 0 };
      return base(sql, params);
    });
    mockRestoreSpent.mockImplementation(async ({ fractionBps }) => {
      const target = Math.floor((2000 * fractionBps) / 10000);
      const restoredMinor = Math.max(0, target - state.alloc.restored_minor);
      state.alloc.restored_minor = Math.max(state.alloc.restored_minor, target);
      state.alloc.net_minor = 2000 - state.alloc.restored_minor;
      return { restoredMinor };
    });
    const result = await foodCashback.sweepFoodCashback({ limit: 10 });
    expect(result.failed).toBe(0);
    expect(mockRestoreSpent).toHaveBeenCalledWith(
      expect.objectContaining({ fractionBps: 10000 }));
    expect(state.alloc.restored_minor).toBe(2000);
    const scan = state.calls.find((c) => /fo\.status = 'cancelled'/.test(c.sql)
      && /cancelledTenderReconciledCents/.test(c.sql));
    // The exclusion must carry the healing exception, or a real
    // database never returns this row again.
    expect(scan.sql).toMatch(/pos_net_cents|net_paid_cents|settled_cents/);
    const stamp = state.calls.find((c) => /cancelledTenderReconciledCents', \$2/.test(c.sql));
    expect(stamp).toBeTruthy();
    expect(stamp.params).toEqual([ORDER_ID, 10000]);
  });

  test('merchant order detail offers refund for stranded POS cash and no mark-paid on cancelled', () => {
    const src = fs.readFileSync(
      path.join(__dirname, '..', '..', 'client', 'src', 'pages', 'food', 'FoodMerchantPage.jsx'),
      'utf8');
    expect(src).toMatch(/posPaymentSummary/);
    expect(src).toMatch(/refundAvailableCents/);
    expect(src).not.toMatch(
      /\{order\.payment_status !== 'paid' && <button[^>]*onMarkPaid/);
  });
});
