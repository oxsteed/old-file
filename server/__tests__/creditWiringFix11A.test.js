'use strict';
// Fix11 slice A (admin/POS refund seams). Quality over speed; money
// fails closed.
//
// Defects pinned here:
// 1. Mode readers ignored the legacy top-level payment_mode field
//    (wallet_credit / oxsteed_credit) that legacy orders and the
//    admin refund router carry, so the fix10 counterExcess cap in
//    computeFoodOrderPayable never fired for those orders and a POS
//    refund after a legacy admin partial re-credited cash the admin
//    leg had already returned. The admin router also read ONLY that
//    field, ignoring the metadata modes real orders carry.
// 2. The counter-excess cash share used round(), which can under-cap
//    refund availability by a cent; it must ceil (fail closed).
// 3. Admin wallet/Credit refunds recorded a POS refund row without
//    allocating against the original tender rows, so a mixed tender
//    (wallet 50 + cash 50) admin-refunded 50 to the wallet still
//    showed 50 wallet-refundable at the POS and re-credited it.
// 4. The admin OxSteed Credit POS refund INSERT ... DO NOTHING never
//    verified the row, so a planted idempotency key suppressed the
//    refund row and POS availability later double-paid.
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
jest.mock('../services/stepupChallengeService', () => ({
  verifyStepupChallenge: jest.fn().mockResolvedValue({}),
}));
jest.mock('../services/dualApprovalService', () => ({
  requestMoneyMovementApproval: jest.fn().mockResolvedValue({ queued: false }),
}));
jest.mock('../services/foodWalletService', () => ({
  ...jest.requireActual('../services/foodWalletService'),
  refundWalletDebitForReference: jest.fn(),
  refundFoodWallet: jest.fn(),
}));
jest.mock('../services/oxsteedCreditService', () => ({
  ...jest.requireActual('../services/oxsteedCreditService'),
  refundCreditForReferenceInTransaction: jest.fn(),
  // Fix12 A: tender portions execute per original purchase.
  refundCreditInTransaction: jest.fn(),
}));
jest.mock('../controllers/foodController', () => ({
  _clawBackFoodLoyaltyOnRefund: jest.fn().mockResolvedValue(null),
  resolveOrderItemModifiers: jest.fn(() => []),
}));

const appFlow = require('../controllers/restaurantAppFlowController');
const { executeFoodOrderRefund } = require('../controllers/adminFoodOrdersController');
const { getFoodOrderRefundEligibility } = require('../controllers/agentFoodRefundActions');
const foodCashback = require('../services/foodCashbackService');
const {
  canonicalFoodPaymentMode,
  computeFoodOrderPayable,
} = require('../services/restaurantPosPaymentLedgerService');
const {
  refundWalletDebitForReference,
  refundFoodWallet,
} = require('../services/foodWalletService');
const { refundCreditForReferenceInTransaction, refundCreditInTransaction } = require('../services/oxsteedCreditService');

const USER = '00000000-0000-4000-8000-000000000123';
const ADMIN = '00000000-0000-4000-8000-000000000999';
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
    status: 'completed',
    payment_status: 'paid',
    pos_ticket_state: 'closed',
    total_cents: 10000,
    subtotal_cents: 10000,
    discount_cents: 0,
    bonus_paid_minor: 0,
    currency_code: 'USD',
    location_id: null,
    queue_number: 7,
    stripe_payment_intent_id: null,
    metadata: {},
    created_at: new Date(),
    ...over,
  };
}

// Stateful SQL-routed fixture in the fix10C style: payments and the
// order mutate the way the real ledger would, including the
// ON CONFLICT DO NOTHING suppression a planted idempotency key causes.
function installFixture({ order, payments = [], alloc = { n: 0, net_minor: 0, amount_minor: 0, restored_minor: 0 } }) {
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
      idempotency_key: null,
      created_at: new Date(Date.now() + i * 1000),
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
  const tenderRows = (paymentType, provider, { refundableOnly = false } = {}) => settled()
    .filter((p) => p.payment_type === paymentType && p.provider === provider)
    .filter((p) => !refundableOnly
      || Number(p.amount_cents) - Number(p.refunded_amount_cents || 0) > 0)
    .map((p) => ({
      ...p,
      refundable_cents: Number(p.amount_cents) - Number(p.refunded_amount_cents || 0),
      wallet_customer_id: p.metadata?.customerId || null,
      wallet_customer_email: null,
      wallet_account_id: p.metadata?.walletAccountId || null,
      wallet_ledger_entry_id: p.metadata?.walletLedgerEntryId || null,
      payment_session_id: p.metadata?.paymentSessionId || null,
      credit_transaction_id: p.metadata?.creditTransactionId || null,
      customer_id: p.metadata?.customerId || null,
    }));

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
    // Admin allocation plan: tender rows locked FIFO by type/provider
    // params, including fully allocated rows so existence is visible.
    if (/FROM restaurant_pos_payments p/.test(text) && /p\.payment_type = \$3/.test(text)) {
      const rows = tenderRows(params[2], params[3]);
      return { rows, rowCount: rows.length };
    }
    if (/payment_type = 'wallet_credit'/.test(text) && /FROM restaurant_pos_payments/.test(text)) {
      const rows = tenderRows('wallet_credit', 'food_wallet', { refundableOnly: true });
      return { rows, rowCount: rows.length };
    }
    if (/payment_type = 'oxsteed_credit'/.test(text) && /FROM restaurant_pos_payments/.test(text)) {
      const rows = tenderRows('oxsteed_credit', 'oxsteed_credit', { refundableOnly: true });
      return { rows, rowCount: rows.length };
    }
    if (/WHERE restaurant_id = \$1\s+AND idempotency_key = \$2/.test(text)) {
      const rows = state.payments.filter((p) => p.restaurant_id === params[0]
        && p.idempotency_key === params[1]);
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
    if (/AS captured_cents/.test(text)) {
      return { rows: [{ captured_cents: 0, refunded_cents: 0 }], rowCount: 1 };
    }
    if (/INSERT INTO restaurant_pos_payments/.test(text)) {
      let payment;
      if (/'food_wallet'/.test(text)) {
        // insertOrReplayWalletPosPayment shape.
        payment = {
          id: state.nextPaymentId++,
          restaurant_id: params[0], food_order_id: params[1], shift_id: params[2],
          payment_type: params[3], amount_cents: params[4], status: params[5],
          provider: 'food_wallet', idempotency_key: params[6], reference: params[7],
          note: params[8],
          metadata: typeof params[9] === 'string' ? JSON.parse(params[9]) : params[9],
          created_by: params[10], location_id: params[11] ?? null,
          refunded_amount_cents: 0,
        };
      } else if (/'oxsteed_credit'/.test(text) && /'refund'/.test(text)) {
        // Admin Credit refund shape (verified insert helper).
        payment = {
          id: state.nextPaymentId++,
          restaurant_id: params[0], food_order_id: params[1], shift_id: null,
          payment_type: 'refund', amount_cents: params[2], status: 'refunded',
          provider: 'oxsteed_credit', reference: params[3], note: params[4],
          metadata: typeof params[5] === 'string' ? JSON.parse(params[5]) : params[5],
          idempotency_key: params[6], created_by: params[7],
          location_id: params[8] ?? null, refunded_amount_cents: 0,
        };
      } else {
        // Generic POS payment shape.
        payment = {
          id: state.nextPaymentId++,
          restaurant_id: params[0], food_order_id: params[1], shift_id: params[2],
          payment_type: params[3], amount_cents: params[4], status: params[5],
          reference: params[6], note: params[7],
          metadata: typeof params[8] === 'string' ? JSON.parse(params[8]) : params[8],
          idempotency_key: params[9], created_by: params[10],
          location_id: params[12] ?? null, provider: null,
          refunded_amount_cents: 0,
        };
      }
      // ON CONFLICT (restaurant_id, idempotency_key) DO NOTHING.
      if (payment.idempotency_key
        && state.payments.some((p) => p.restaurant_id === payment.restaurant_id
          && p.idempotency_key === payment.idempotency_key)) {
        return { rows: [], rowCount: 0 };
      }
      state.payments.push(payment);
      return { rows: [payment], rowCount: 1 };
    }
    if (/UPDATE restaurant_pos_payments/.test(text) && /refunded_amount_cents/.test(text)) {
      const originalId = params[params.length - 1];
      const original = state.payments.find((p) => Number(p.id) === Number(originalId));
      if (original) {
        original.refunded_amount_cents = Math.min(
          Number(original.amount_cents),
          Number(original.refunded_amount_cents || 0) + Number(params[0]));
      }
      return { rows: original ? [{ ...original }] : [], rowCount: original ? 1 : 0 };
    }
    if (/SELECT location_id FROM food_orders/.test(text)) {
      return { rows: [{ location_id: state.order.location_id ?? null }], rowCount: 1 };
    }
    if (/UPDATE food_orders/.test(text) && /posPaymentSummary/.test(text)) {
      state.order = {
        ...state.order,
        payment_status: params[0],
        pos_ticket_state: params[0] === 'refunded' ? 'refunded' : state.order.pos_ticket_state,
        metadata: {
          ...state.order.metadata,
          posPaymentSummary: {
            paidCents: params[2], refundedCents: params[3],
            netPaidCents: params[4], pendingPayments: params[5],
            availableCents: params[6], cashDueCents: params[7],
            refundAvailableCents: params[8], paymentStatus: params[0],
          },
        },
      };
      return { rows: [{ ...state.order }], rowCount: 1 };
    }
    if (/UPDATE food_orders SET payment_status/.test(text)) {
      const meta = typeof params[1] === 'string' ? JSON.parse(params[1]) : params[1];
      state.order = {
        ...state.order,
        payment_status: params[0],
        metadata: { ...state.order.metadata, ...meta },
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
const adminRefund = (requestedAmount) => executeFoodOrderRefund(
  { query: mockQuery },
  {
    req: { user: { id: ADMIN }, ip: '127.0.0.1' },
    orderId: ORDER_ID,
    requestedAmount,
    reason: 'fix11a test',
    skipDualApproval: true,
  });

beforeEach(() => {
  resetMocks();
  mockAdjust.mockReset();
  mockAdjust.mockResolvedValue({ details: [], clawedMinor: 0, offsetMinor: 0 });
  mockRestoreSpent.mockReset();
  mockRestoreSpent.mockResolvedValue({ restoredMinor: 0 });
  refundWalletDebitForReference.mockReset();
  refundFoodWallet.mockReset();
  refundCreditForReferenceInTransaction.mockReset();
  refundCreditInTransaction.mockReset();
});

describe('mode column readers (item 1)', () => {
  test('canonical mode falls back to the legacy payment_mode field', () => {
    expect(canonicalFoodPaymentMode({ payment_mode: 'wallet_credit', metadata: {} }))
      .toBe('restaurant_credit');
    expect(canonicalFoodPaymentMode({ payment_mode: 'oxsteed_credit', metadata: {} }))
      .toBe('oxsteed_credit');
    expect(canonicalFoodPaymentMode({ payment_mode: 'pay_at_counter', metadata: {} }))
      .toBe('pay_at_restaurant');
    // Metadata (the newer stamp) still wins over the legacy field.
    expect(canonicalFoodPaymentMode({
      payment_mode: 'wallet_credit',
      metadata: { restaurantPaymentMode: 'oxsteed_credit' },
    })).toBe('oxsteed_credit');
    expect(canonicalFoodPaymentMode({ metadata: {} })).toBeNull();
  });

  test('cashback mode helper and agent eligibility read the same legacy field', () => {
    expect(foodCashback.canonicalMode({ payment_mode: 'wallet_credit', metadata: {} }))
      .toBe('restaurant_credit');
    expect(foodCashback.canonicalMode({ payment_mode: 'pay_at_counter', metadata: {} }))
      .toBe('pay_at_restaurant');
    const eligibility = getFoodOrderRefundEligibility({
      status: 'completed', payment_status: 'paid', customer_id: USER,
      total_cents: 10000, stripe_payment_intent_id: null,
      payment_mode: 'wallet_credit', metadata: {},
    });
    expect(eligibility).toEqual({ eligible: true, reason: null });
  });

  test('cashback sweep predicates include the legacy metadata payment_mode key', () => {
    const src = fs.readFileSync(
      path.join(__dirname, '..', 'services', 'foodCashbackService.js'), 'utf8');
    // Top-up scan (card/pay_now) and payout-boost retry (oxsteed_credit)
    // gate money; a legacy order carrying only metadata.payment_mode
    // must not fall out of either scan.
    expect(src).toMatch(/metadata->>'payment_mode'\) IN \('card', 'pay_now'\)/);
    expect(src).toMatch(/metadata->>'payment_mode'\) = 'oxsteed_credit'/);
  });
});

describe('legacy admin partial then POS refund (item 2)', () => {
  test('counterExcess cap fires for a mode-column-only order', () => {
    // Total 10000, bonus 2000, cash due 8000. Legacy admin partial
    // refunded gross 5000 (cash 4000) and stamped only the counter.
    const payable = computeFoodOrderPayable({
      order: baseOrder({
        payment_status: 'partially_refunded',
        bonus_paid_minor: 2000,
        payment_mode: 'wallet_credit',
        metadata: { refunded_cents: 5000 },
      }),
      posTotals: {
        settledCents: 10000, grossWalletSettledCents: 10000,
        refundedCents: 0, cashRefundCents: 0, grossRefundCents: 0,
      },
      bonusAllocations: { count: 1, netMinor: 1000, amountMinor: 2000, restoredMinor: 1000 },
    });
    expect(payable.mode).toBe('restaurant_credit');
    expect(payable.counterExcessCashCents).toBe(4000);
    expect(payable.refundAvailableCents).toBe(4000);
    // Bonus restore fraction stays the gross fraction: half refunded,
    // half of the 2000 tender expected back, already restored.
    expect(payable.expectedRestoredMinor).toBe(1000);
    expect(payable.restorePendingMinor).toBe(0);
  });

  test('counter excess cash share ceils instead of rounding down', () => {
    // Total 10000, bonus 6000, cash due 4000. Counter excess gross 3
    // has cash share 3 * 4000 / 10000 = 1.2. round() caps only 1 and
    // leaves a cent of already-returned cash refundable; ceil caps 2.
    const payable = computeFoodOrderPayable({
      order: baseOrder({
        payment_status: 'partially_refunded',
        bonus_paid_minor: 6000,
        payment_mode: 'oxsteed_credit',
        metadata: { refunded_cents: 3 },
      }),
      posTotals: {
        settledCents: 4000, grossWalletSettledCents: 0,
        refundedCents: 0, cashRefundCents: 0, grossRefundCents: 0,
      },
      bonusAllocations: { count: 1, netMinor: 6000, amountMinor: 6000, restoredMinor: 0 },
    });
    expect(payable.counterExcessCashCents).toBe(2);
    expect(payable.refundAvailableCents).toBe(3998);
  });

  test('POS blank refund after legacy admin partial returns only the remainder', async () => {
    const state = installFixture({
      order: baseOrder({
        payment_status: 'partially_refunded',
        bonus_paid_minor: 2000,
        payment_mode: 'wallet_credit',
        metadata: { refunded_cents: 5000, admin_refunded_cents: 5000 },
      }),
      payments: [{
        payment_type: 'wallet_credit', amount_cents: 10000, provider: 'food_wallet',
        metadata: { source: 'food_wallet', amountBasis: 'gross', customerId: USER },
      }],
      alloc: { n: 1, net_minor: 1000, amount_minor: 2000, restored_minor: 1000 },
    });
    refundFoodWallet.mockResolvedValue({
      account: { id: 55 },
      entry: { id: 601, balance_after_cents: 4000 },
      replayed: false,
    });
    const res = await request(buildApp())
      .post(`/api/restaurants/${RESTAURANT_ID}/pos/orders/${ORDER_ID}/refund`)
      .set('Idempotency-Key', 'fix11a-legacy-pos-remainder')
      .send({ reason: 'Remainder' });
    expect(res.status).toBe(201);
    // Admin already returned 4000 cash; POS returns the other 4000,
    // never the full 8000 cash due a second time.
    expect(refundFoodWallet).toHaveBeenCalledTimes(1);
    expect(refundFoodWallet.mock.calls[0][1].amountCents).toBe(4000);
    const refundRows = state.payments.filter((p) => p.payment_type === 'refund');
    expect(refundRows).toHaveLength(1);
    expect(refundRows[0].amount_cents).toBe(4000);
    await flushHooks();
    // Cumulative gross refunded is still 5000 of 10000, so the bonus
    // restore fraction is one half, not a fresh full restore.
    expect(mockRestoreSpent).toHaveBeenCalledWith(
      expect.objectContaining({ fractionBps: 5000 }));
  });
});

describe('admin allocate tender (item 3)', () => {
  test('mixed wallet + cash: admin wallet refund allocates, POS cannot re-credit wallet', async () => {
    const state = installFixture({
      order: baseOrder({ payment_mode: 'wallet_credit' }),
      payments: [
        {
          payment_type: 'wallet_credit', amount_cents: 5000, provider: 'food_wallet',
          metadata: { source: 'pos_restaurant_credit', amountBasis: 'cash', customerId: USER },
        },
        { payment_type: 'cash', amount_cents: 5000 },
      ],
    });
    // Fix12 A: the wallet leg executes per tender portion, not as
    // one lump against the latest debit.
    refundFoodWallet.mockResolvedValue({
      account: { id: 55 }, entry: { id: 501, balance_after_cents: 5000 }, replayed: false,
    });
    const result = await adminRefund(5000);
    expect(result.provider).toBe('wallet');
    expect(refundWalletDebitForReference).not.toHaveBeenCalled();
    expect(refundFoodWallet).toHaveBeenCalledTimes(1);
    expect(refundFoodWallet.mock.calls[0][1]).toMatchObject({
      customerId: USER, amountCents: 5000,
      idempotencyKey: `wallet:admin-food-refund:${ORDER_ID}:0:5000:900`,
    });
    const walletTender = state.payments.find((p) => p.payment_type === 'wallet_credit');
    expect(walletTender.refunded_amount_cents).toBe(5000);
    const adminRefundRow = state.payments.find((p) => p.payment_type === 'refund');
    expect(adminRefundRow.amount_cents).toBe(5000);
    expect(adminRefundRow.metadata.originalPaymentId).toBe(String(walletTender.id));
    expect(adminRefundRow.metadata.walletRefundLedgerEntryId).toBe('501');
    expect(adminRefundRow.idempotency_key).toContain(`:${walletTender.id}`);
    expect(state.order.payment_status).toBe('partially_refunded');

    // Later POS blank refund is the cash leg only, handed back as a
    // generic refund; the wallet is never credited twice.
    refundFoodWallet.mockClear();
    const res = await request(buildApp())
      .post(`/api/restaurants/${RESTAURANT_ID}/pos/orders/${ORDER_ID}/refund`)
      .set('Idempotency-Key', 'fix11a-mixed-pos-cash')
      .send({ reason: 'Cash leg' });
    expect(res.status).toBe(201);
    expect(res.body.payment.amount_cents).toBe(5000);
    expect(refundFoodWallet).not.toHaveBeenCalled();
    const totalRefunded = state.payments
      .filter((p) => p.payment_type === 'refund')
      .reduce((s, p) => s + Number(p.amount_cents), 0);
    expect(totalRefunded).toBe(10000);

    const second = await request(buildApp())
      .post(`/api/restaurants/${RESTAURANT_ID}/pos/orders/${ORDER_ID}/refund`)
      .set('Idempotency-Key', 'fix11a-mixed-pos-again')
      .send({ amountCents: 1, reason: 'Again' });
    expect(second.status).toBe(409);
  });

  test('metadata-mode online wallet order routes and allocates at cash basis', async () => {
    const state = installFixture({
      order: baseOrder({
        bonus_paid_minor: 2000,
        metadata: { restaurantPaymentMode: 'restaurant_credit', paymentMode: 'wallet_credit' },
      }),
      payments: [{
        payment_type: 'wallet_credit', amount_cents: 10000, provider: 'food_wallet',
        metadata: { source: 'food_wallet', amountBasis: 'gross', customerId: USER },
      }],
      alloc: { n: 1, net_minor: 2000, amount_minor: 2000, restored_minor: 0 },
    });
    refundFoodWallet.mockResolvedValue({
      account: { id: 55 }, entry: { id: 502, balance_after_cents: 4000 }, replayed: false,
    });
    // Gross partial 5000 of 10000 with 2000 bonus moves 4000 cash.
    const result = await adminRefund(5000);
    expect(result.provider).toBe('wallet');
    expect(refundWalletDebitForReference).not.toHaveBeenCalled();
    expect(refundFoodWallet.mock.calls[0][1].amountCents).toBe(4000);
    const tender = state.payments.find((p) => p.payment_type === 'wallet_credit');
    expect(tender.refunded_amount_cents).toBe(4000);
    const refundRow = state.payments.find((p) => p.payment_type === 'refund');
    expect(refundRow.amount_cents).toBe(4000);
    expect(refundRow.metadata.originalPaymentId).toBe(String(tender.id));
  });

  test('split allocation across two wallet tenders uses deterministic suffixes', async () => {
    const state = installFixture({
      order: baseOrder({ payment_mode: 'wallet_credit' }),
      payments: [
        {
          payment_type: 'wallet_credit', amount_cents: 3000, provider: 'food_wallet',
          metadata: { source: 'pos_restaurant_credit', amountBasis: 'cash', customerId: USER },
        },
        {
          payment_type: 'wallet_credit', amount_cents: 3000, provider: 'food_wallet',
          metadata: { source: 'pos_restaurant_credit', amountBasis: 'cash', customerId: USER },
        },
        { payment_type: 'cash', amount_cents: 4000 },
      ],
    });
    // Fix12 A: two provider entries, one per tender portion, each
    // stamped on its own refund row (previously one lump entry was
    // stamped on both rows).
    let nextEntryId = 503;
    refundFoodWallet.mockImplementation(async () => ({
      account: { id: 55 },
      entry: { id: nextEntryId++, balance_after_cents: 0 },
      replayed: false,
    }));
    const result = await adminRefund(5000);
    expect(refundWalletDebitForReference).not.toHaveBeenCalled();
    expect(refundFoodWallet.mock.calls.map((c) => c[1].amountCents)).toEqual([3000, 2000]);
    expect(refundFoodWallet.mock.calls.map((c) => c[1].idempotencyKey)).toEqual([
      `wallet:admin-food-refund:${ORDER_ID}:0:5000:900`,
      `wallet:admin-food-refund:${ORDER_ID}:0:5000:901`,
    ]);
    expect(result.portions.map((portion) => portion.refundId)).toEqual(['503', '504']);
    const tenders = state.payments.filter((p) => p.payment_type === 'wallet_credit');
    expect(tenders.map((p) => p.refunded_amount_cents)).toEqual([3000, 2000]);
    const rows = state.payments.filter((p) => p.payment_type === 'refund');
    expect(rows.map((p) => p.amount_cents)).toEqual([3000, 2000]);
    expect(rows.map((p) => p.metadata.originalPaymentId))
      .toEqual(tenders.map((p) => String(p.id)));
    expect(rows[0].idempotency_key).toContain(`:${tenders[0].id}`);
    expect(rows[1].idempotency_key).toContain(`:${tenders[1].id}`);
    expect(rows.map((r) => r.metadata.walletRefundLedgerEntryId)).toEqual(['503', '504']);
    expect(state.order.metadata.admin_refund_ids).toEqual(['503', '504']);
  });

  test('mixed Credit + cash: admin Credit refund allocates against the Credit tender', async () => {
    const state = installFixture({
      order: baseOrder({ payment_mode: 'oxsteed_credit' }),
      payments: [
        {
          payment_type: 'oxsteed_credit', amount_cents: 5000, provider: 'oxsteed_credit',
          metadata: { source: 'oxsteed_credit', creditTransactionId: 'txn-orig', customerId: USER },
        },
        { payment_type: 'cash', amount_cents: 5000 },
      ],
    });
    refundCreditInTransaction.mockResolvedValue({ transaction: { id: 'txn-refund' } });
    const result = await adminRefund(5000);
    expect(result.provider).toBe('oxsteed_credit');
    expect(refundCreditForReferenceInTransaction).not.toHaveBeenCalled();
    expect(refundCreditInTransaction).toHaveBeenCalledTimes(1);
    expect(refundCreditInTransaction.mock.calls[0][1]).toMatchObject({
      purchaseTransactionId: 'txn-orig', amountCents: 5000,
      idempotencyKey: `admin-food-refund:${ORDER_ID}:0:5000:oxsteed-credit:900`,
    });
    const tender = state.payments.find((p) => p.payment_type === 'oxsteed_credit');
    expect(tender.refunded_amount_cents).toBe(5000);
    const refundRow = state.payments.find((p) => p.payment_type === 'refund');
    expect(refundRow.amount_cents).toBe(5000);
    expect(refundRow.provider).toBe('oxsteed_credit');
    expect(refundRow.metadata.originalPaymentId).toBe(String(tender.id));
    expect(refundRow.metadata.creditTransactionId).toBe('txn-refund');

    const res = await request(buildApp())
      .post(`/api/restaurants/${RESTAURANT_ID}/pos/orders/${ORDER_ID}/refund`)
      .set('Idempotency-Key', 'fix11a-mixed-credit-pos-cash')
      .send({ reason: 'Cash leg' });
    expect(res.status).toBe(201);
    expect(res.body.payment.amount_cents).toBe(5000);
    const totalRefunded = state.payments
      .filter((p) => p.payment_type === 'refund')
      .reduce((s, p) => s + Number(p.amount_cents), 0);
    expect(totalRefunded).toBe(10000);
  });

  test('tenders exist but cannot cover the admin cash amount: fail closed before provider', async () => {
    const state = installFixture({
      order: baseOrder({ payment_mode: 'wallet_credit' }),
      payments: [
        {
          payment_type: 'wallet_credit', amount_cents: 3000, provider: 'food_wallet',
          metadata: { source: 'pos_restaurant_credit', amountBasis: 'cash', customerId: USER },
        },
        { payment_type: 'cash', amount_cents: 7000 },
      ],
    });
    refundWalletDebitForReference.mockResolvedValue({
      refunded: true, entry: { id: 504, metadata: {} }, account: { id: 55 },
      amountCents: 5000, cumulativeRefundedCents: 5000,
    });
    await expect(adminRefund(5000)).rejects.toMatchObject({
      statusCode: 409,
      code: 'admin_pos_refund_allocation_failed',
    });
    // No provider money moved and no refund row was recorded.
    expect(refundWalletDebitForReference).not.toHaveBeenCalled();
    expect(refundFoodWallet).not.toHaveBeenCalled();
    expect(state.payments.filter((p) => p.payment_type === 'refund')).toHaveLength(0);
    expect(state.payments[0].refunded_amount_cents).toBe(0);
    expect(state.order.payment_status).toBe('paid');
  });

  test('online Credit order with no POS tender keeps a single verified refund row', async () => {
    const state = installFixture({
      order: baseOrder({ metadata: { restaurantPaymentMode: 'oxsteed_credit' } }),
      payments: [],
    });
    refundCreditForReferenceInTransaction.mockResolvedValue({ transaction: { id: 'txn-online' } });
    const result = await adminRefund(4000);
    expect(result.provider).toBe('oxsteed_credit');
    const rows = state.payments.filter((p) => p.payment_type === 'refund');
    expect(rows).toHaveLength(1);
    expect(rows[0].amount_cents).toBe(4000);
    expect(rows[0].metadata.creditTransactionId).toBe('txn-online');
    expect(rows[0].metadata.originalPaymentId).toBeUndefined();
  });
});

describe('Credit insert verify (item 4)', () => {
  const plantedKey = `admin-food-refund:${ORDER_ID}:0:5000:pos-credit-refund`;

  test('planted conflicting idempotency key fails closed 409', async () => {
    const state = installFixture({
      order: baseOrder({ payment_mode: 'oxsteed_credit' }),
      payments: [{
        payment_type: 'refund', amount_cents: 1, status: 'refunded',
        provider: 'oxsteed_credit', idempotency_key: plantedKey,
        metadata: { source: 'oxsteed_credit', amountBasis: 'cash', creditTransactionId: 'txn-planted' },
      }],
    });
    refundCreditForReferenceInTransaction.mockResolvedValue({ transaction: { id: 'txn-real' } });
    await expect(adminRefund(5000)).rejects.toMatchObject({
      statusCode: 409,
      code: 'pos_payment_idempotency_conflict',
    });
    // The order was not marked refunded on a suppressed refund row.
    expect(state.order.payment_status).toBe('paid');
    expect(state.calls.some((c) => /UPDATE food_orders SET payment_status/.test(c.sql))).toBe(false);
  });

  test('matching existing refund row replays without a duplicate', async () => {
    const state = installFixture({
      order: baseOrder({ payment_mode: 'oxsteed_credit' }),
      payments: [{
        payment_type: 'refund', amount_cents: 5000, status: 'refunded',
        provider: 'oxsteed_credit', idempotency_key: plantedKey,
        metadata: {
          source: 'oxsteed_credit', amountBasis: 'cash', adminRefund: true,
          creditTransactionId: 'txn-real', currencyCode: 'USD',
        },
      }],
    });
    refundCreditForReferenceInTransaction.mockResolvedValue({ transaction: { id: 'txn-real' } });
    const result = await adminRefund(5000);
    expect(result.provider).toBe('oxsteed_credit');
    expect(state.payments.filter((p) => p.payment_type === 'refund')).toHaveLength(1);
    expect(state.order.payment_status).toBe('partially_refunded');
  });

  test('planted wallet refund key mismatch also fails closed', async () => {
    const state = installFixture({
      order: baseOrder({ payment_mode: 'wallet_credit' }),
      payments: [{
        payment_type: 'refund', amount_cents: 1, status: 'refunded',
        provider: 'food_wallet',
        idempotency_key: `admin-food-refund:${ORDER_ID}:0:5000:pos-wallet-refund`,
        metadata: { source: 'food_wallet', amountBasis: 'cash', currencyCode: 'USD' },
      }],
    });
    refundWalletDebitForReference.mockResolvedValue({
      refunded: true, entry: { id: 505, metadata: {} }, account: { id: 55 },
      amountCents: 5000, cumulativeRefundedCents: 5000,
    });
    await expect(adminRefund(5000)).rejects.toMatchObject({ statusCode: 409 });
    expect(state.order.payment_status).toBe('paid');
  });
});
