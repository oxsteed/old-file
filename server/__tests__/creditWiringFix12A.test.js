'use strict';
// Fix12 slice A (admin refund per-portion provider execution).
// Quality over speed; money fails closed.
//
// Defect pinned here: the admin food refund planned FIFO tender
// allocation (fix11) but executed the provider leg as one lump
// against the latest wallet debit / Credit purchase. Multi-tender
// same kind: a large refund 409ed at the latest tender's cap, a
// small refund marked tender 1 refunded while refunding purchase 2
// (stranding tender 2 at the POS), portion rows were stamped with
// the same lump provider identity, a wallet tender paid by someone
// other than order.customer_id credited the wrong person, and a
// Stripe intent beside POS tenders took the lump with no POS row.
// The admin amount is one provider leg exiting sequentially,
// mirroring the POS executors; the DB companion
// (creditWiringFix12A.db.test.js) proves the same flows against the
// real wallet/Credit services with no provider mocks.
const { mockQuery, resetMocks } = require('./setup');

jest.mock('../services/creditCashbackService', () => ({
  getConfig: jest.fn().mockResolvedValue({ vest_delay_days_food: 1 }),
  earn: jest.fn().mockResolvedValue({ earned: false, totalMinor: 0 }),
  adjustForRefund: jest.fn().mockResolvedValue({ details: [], clawedMinor: 0, offsetMinor: 0 }),
  restoreSpentBonus: jest.fn().mockResolvedValue({ restoredMinor: 0 }),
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
  refundCreditInTransaction: jest.fn(),
}));
jest.mock('../controllers/foodController', () => ({
  _clawBackFoodLoyaltyOnRefund: jest.fn().mockResolvedValue(null),
  resolveOrderItemModifiers: jest.fn(() => []),
}));

const { executeFoodOrderRefund } = require('../controllers/adminFoodOrdersController');
const {
  refundWalletDebitForReference,
  refundFoodWallet,
} = require('../services/foodWalletService');
const {
  refundCreditForReferenceInTransaction,
  refundCreditInTransaction,
} = require('../services/oxsteedCreditService');
const stripeMock = require('stripe').__mockInstance;

const CUSTOMER_A = '00000000-0000-4000-8000-000000000123';
const CUSTOMER_B = '00000000-0000-4000-8000-000000000456';
const ADMIN = '00000000-0000-4000-8000-000000000999';
const RESTAURANT_ID = 3;
const ORDER_ID = 44;

function baseOrder(over = {}) {
  return {
    id: ORDER_ID,
    restaurant_id: RESTAURANT_ID,
    business_id: 42,
    customer_id: CUSTOMER_A,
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

// Stateful SQL-routed fixture in the fix11A style.
function installFixture({ order, payments = [] }) {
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
    nextPaymentId: 950,
    calls: [],
    auditRows: [],
    failAuditOnce: false,
  };
  const settled = () => state.payments.filter((p) => p.payment_type !== 'refund'
    && ['recorded', 'captured'].includes(p.status));
  const refunds = () => state.payments.filter((p) => p.payment_type === 'refund'
    && ['recorded', 'captured', 'refunded'].includes(p.status));
  const sum = (rows) => rows.reduce((s, p) => s + Number(p.amount_cents || 0), 0);
  const totalsRow = () => ({
    settled_cents: sum(settled()),
    paid_cents: sum(settled()),
    refunded_cents: sum(refunds()),
    pending_cents: 0,
    pending_payments: 0,
    pending_refund_cents: 0,
    gross_refund_cents: 0,
    cash_refund_cents: sum(refunds()),
    gross_wallet_settled_cents: 0,
    comp_settled_cents: 0,
  });

  mockQuery.mockImplementation(async (sql, params = []) => {
    const text = String(sql);
    state.calls.push({ sql: text, params });
    // Fix12 A Stripe guard: settled tenders beside the intent.
    if (/payment_type NOT IN \('refund', 'comp'\)/.test(text)) {
      const rows = settled().filter((p) => p.payment_type !== 'comp');
      return { rows, rowCount: rows.length };
    }
    // Admin allocation plan: tender rows locked FIFO by type/provider.
    if (/FROM restaurant_pos_payments p/.test(text) && /p\.payment_type = \$3/.test(text)) {
      const rows = settled().filter((p) => p.payment_type === params[2] && p.provider === params[3]);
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
    if (/INSERT INTO restaurant_pos_payments/.test(text)) {
      let payment;
      if (/'food_wallet'/.test(text)) {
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
    if (/INSERT INTO admin_audit_log/.test(text)) {
      if (state.failAuditOnce) {
        state.failAuditOnce = false;
        throw new Error('audit insert failed (simulated rollback)');
      }
      state.auditRows.push(JSON.parse(params[2]));
      return { rows: [], rowCount: 1 };
    }
    if (/UPDATE food_orders/.test(text) && /posPaymentSummary/.test(text)) {
      state.order = {
        ...state.order,
        payment_status: params[0],
        metadata: {
          ...state.order.metadata,
          posPaymentSummary: { paidCents: params[2], refundedCents: params[3] },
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

const adminRefund = (requestedAmount) => executeFoodOrderRefund(
  { query: mockQuery },
  {
    req: { user: { id: ADMIN }, ip: '127.0.0.1' },
    orderId: ORDER_ID,
    requestedAmount,
    reason: 'fix12a test',
    skipDualApproval: true,
  });

const walletTender = (amount, over = {}) => ({
  payment_type: 'wallet_credit', amount_cents: amount, provider: 'food_wallet',
  metadata: {
    source: 'pos_restaurant_credit', amountBasis: 'cash', customerId: CUSTOMER_A,
  },
  ...over,
});
const creditTender = (amount, txn, over = {}) => ({
  payment_type: 'oxsteed_credit', amount_cents: amount, provider: 'oxsteed_credit',
  metadata: { source: 'oxsteed_credit', creditTransactionId: txn, customerId: CUSTOMER_A },
  ...over,
});

beforeEach(() => {
  resetMocks();
  refundWalletDebitForReference.mockReset();
  refundFoodWallet.mockReset();
  refundCreditForReferenceInTransaction.mockReset();
  refundCreditInTransaction.mockReset();
  stripeMock.refunds.create.mockReset();
});

describe('admin per-portion provider execution (fix12 A)', () => {
  test('two wallet tenders 3000+3000, admin 5000: two entries against the correct original debits', async () => {
    const state = installFixture({
      order: baseOrder({ payment_mode: 'wallet_credit' }),
      payments: [
        walletTender(3000, {
          metadata: {
            source: 'pos_restaurant_credit', amountBasis: 'cash', customerId: CUSTOMER_A,
            walletAccountId: 'acct-1', walletLedgerEntryId: 'debit-1',
          },
        }),
        walletTender(3000, {
          metadata: {
            source: 'pos_restaurant_credit', amountBasis: 'cash', customerId: CUSTOMER_A,
            walletAccountId: 'acct-1', walletLedgerEntryId: 'debit-2',
          },
        }),
        { payment_type: 'cash', amount_cents: 4000 },
      ],
    });
    let nextEntryId = 601;
    refundFoodWallet.mockImplementation(async () => ({
      account: { id: 'acct-1' },
      entry: { id: nextEntryId++, balance_after_cents: 0 },
      replayed: false,
    }));
    const result = await adminRefund(5000);
    expect(result.provider).toBe('wallet');
    expect(refundWalletDebitForReference).not.toHaveBeenCalled();
    expect(refundFoodWallet.mock.calls.map((c) => c[1].amountCents)).toEqual([3000, 2000]);
    expect(refundFoodWallet.mock.calls.map((c) => c[1].idempotencyKey)).toEqual([
      `wallet:admin-food-refund:${ORDER_ID}:0:5000:900`,
      `wallet:admin-food-refund:${ORDER_ID}:0:5000:901`,
    ]);
    expect(refundFoodWallet.mock.calls.map((c) => c[1].metadata.originalWalletLedgerEntryId))
      .toEqual(['debit-1', 'debit-2']);
    const rows = state.payments.filter((p) => p.payment_type === 'refund');
    expect(rows.map((r) => r.amount_cents)).toEqual([3000, 2000]);
    expect(rows.map((r) => r.metadata.originalPaymentId)).toEqual(['900', '901']);
    expect(rows.map((r) => r.metadata.walletOriginalLedgerEntryId)).toEqual(['debit-1', 'debit-2']);
    expect(rows.map((r) => r.metadata.walletRefundLedgerEntryId)).toEqual(['601', '602']);
    expect(result.portions).toEqual([
      { originalPaymentId: '900', amountCents: 3000, refundId: '601', customerId: CUSTOMER_A },
      { originalPaymentId: '901', amountCents: 2000, refundId: '602', customerId: CUSTOMER_A },
    ]);
    expect(state.order.metadata.admin_refund_ids).toEqual(['601', '602']);
    expect(state.auditRows[0].portions).toEqual([
      { original_payment_id: '900', amount_cents: 3000, refund_id: '601' },
      { original_payment_id: '901', amount_cents: 2000, refund_id: '602' },
    ]);
    const tenders = state.payments.filter((p) => p.payment_type === 'wallet_credit');
    expect(tenders.map((p) => p.refunded_amount_cents)).toEqual([3000, 2000]);
  });

  test('two Credit purchases 3000+3000: admin 3000 then remainder 3000, nothing stranded', async () => {
    const state = installFixture({
      order: baseOrder({ payment_mode: 'oxsteed_credit', total_cents: 6000 }),
      payments: [
        creditTender(3000, 'txn-purchase-1'),
        creditTender(3000, 'txn-purchase-2'),
      ],
    });
    refundCreditInTransaction.mockImplementation(async (_client, args) => ({
      transaction: { id: `txn-refund-for-${args.purchaseTransactionId}` },
    }));
    const first = await adminRefund(3000);
    expect(first.provider).toBe('oxsteed_credit');
    expect(refundCreditForReferenceInTransaction).not.toHaveBeenCalled();
    // The first leg refunds purchase 1 (FIFO), never the latest.
    expect(refundCreditInTransaction.mock.calls.map((c) => c[1].purchaseTransactionId))
      .toEqual(['txn-purchase-1']);
    expect(refundCreditInTransaction.mock.calls[0][1].idempotencyKey)
      .toBe(`admin-food-refund:${ORDER_ID}:0:3000:oxsteed-credit:900`);

    const second = await adminRefund(3000);
    expect(second.new_status).toBe('refunded');
    expect(refundCreditInTransaction.mock.calls.map((c) => c[1].purchaseTransactionId))
      .toEqual(['txn-purchase-1', 'txn-purchase-2']);
    expect(refundCreditInTransaction.mock.calls[1][1].idempotencyKey)
      .toBe(`admin-food-refund:${ORDER_ID}:3000:3000:oxsteed-credit:901`);
    const tenders = state.payments.filter((p) => p.payment_type === 'oxsteed_credit');
    expect(tenders.map((p) => p.refunded_amount_cents)).toEqual([3000, 3000]);
    const rows = state.payments.filter((p) => p.payment_type === 'refund');
    expect(rows.map((r) => r.metadata.creditTransactionId))
      .toEqual(['txn-refund-for-txn-purchase-1', 'txn-refund-for-txn-purchase-2']);
    expect(rows.map((r) => r.metadata.originalPaymentId)).toEqual(['900', '901']);
    expect(state.order.metadata.admin_refund_ids)
      .toEqual(['txn-refund-for-txn-purchase-1', 'txn-refund-for-txn-purchase-2']);
  });

  test('wallet tender paid by customer B on customer A order credits B', async () => {
    installFixture({
      order: baseOrder({ payment_mode: 'wallet_credit' }),
      payments: [
        walletTender(5000, {
          metadata: {
            source: 'pos_restaurant_credit', amountBasis: 'cash', customerId: CUSTOMER_B,
            walletLedgerEntryId: 'debit-b',
          },
        }),
        { payment_type: 'cash', amount_cents: 5000 },
      ],
    });
    refundFoodWallet.mockResolvedValue({
      account: { id: 'acct-b' }, entry: { id: 701, balance_after_cents: 5000 }, replayed: false,
    });
    const result = await adminRefund(5000);
    expect(refundFoodWallet).toHaveBeenCalledTimes(1);
    expect(refundFoodWallet.mock.calls[0][1].customerId).toBe(CUSTOMER_B);
    expect(result.portions[0].customerId).toBe(CUSTOMER_B);
  });

  test('Credit tender missing creditTransactionId: 409 with zero provider calls, even mid-split', async () => {
    const state = installFixture({
      order: baseOrder({ payment_mode: 'oxsteed_credit', total_cents: 6000 }),
      payments: [
        creditTender(3000, 'txn-purchase-1'),
        {
          payment_type: 'oxsteed_credit', amount_cents: 3000, provider: 'oxsteed_credit',
          metadata: { source: 'oxsteed_credit', customerId: CUSTOMER_A },
        },
      ],
    });
    // 5000 spans both portions; pre-validation refuses before the
    // first portion's provider call, so nothing half-executes.
    await expect(adminRefund(5000)).rejects.toMatchObject({
      statusCode: 409,
      code: 'credit_pos_payment_metadata_missing',
    });
    expect(refundCreditInTransaction).not.toHaveBeenCalled();
    expect(refundCreditForReferenceInTransaction).not.toHaveBeenCalled();
    expect(state.payments.filter((p) => p.payment_type === 'refund')).toHaveLength(0);
    expect(state.order.payment_status).toBe('paid');
  });

  test('wallet portion with unresolvable customer: 409 with zero provider calls', async () => {
    const state = installFixture({
      order: baseOrder({ payment_mode: 'wallet_credit', customer_id: null }),
      payments: [
        {
          payment_type: 'wallet_credit', amount_cents: 5000, provider: 'food_wallet',
          metadata: { source: 'pos_restaurant_credit', amountBasis: 'cash' },
        },
        { payment_type: 'cash', amount_cents: 5000 },
      ],
    });
    await expect(adminRefund(5000)).rejects.toMatchObject({
      statusCode: 409,
      code: 'wallet_payment_metadata_missing',
    });
    expect(refundFoodWallet).not.toHaveBeenCalled();
    expect(refundWalletDebitForReference).not.toHaveBeenCalled();
    expect(state.payments.filter((p) => p.payment_type === 'refund')).toHaveLength(0);
  });

  test('Stripe intent beside a settled POS tender: 409, Stripe not called', async () => {
    const state = installFixture({
      order: baseOrder({
        stripe_payment_intent_id: 'pi_mixed_1',
        metadata: { restaurantPaymentMode: 'card' },
      }),
      payments: [
        walletTender(4000),
        { payment_type: 'cash', amount_cents: 6000 },
      ],
    });
    await expect(adminRefund(5000)).rejects.toMatchObject({
      statusCode: 409,
      code: 'admin_refund_pos_tender_present',
    });
    expect(stripeMock.refunds.create).not.toHaveBeenCalled();
    expect(state.payments.filter((p) => p.payment_type === 'refund')).toHaveLength(0);
    expect(state.order.payment_status).toBe('paid');
  });

  test('single Stripe intent with no POS tender: lump refund, key unchanged', async () => {
    const state = installFixture({
      order: baseOrder({
        stripe_payment_intent_id: 'pi_solo_1',
        metadata: { restaurantPaymentMode: 'card' },
      }),
      payments: [],
    });
    stripeMock.refunds.create.mockResolvedValue({
      id: 're_solo_1', amount: 5000, payment_intent: 'pi_solo_1',
    });
    const result = await adminRefund(5000);
    expect(result.provider).toBe('stripe');
    expect(stripeMock.refunds.create).toHaveBeenCalledTimes(1);
    expect(stripeMock.refunds.create.mock.calls[0][0])
      .toEqual({ payment_intent: 'pi_solo_1', amount: 5000 });
    expect(stripeMock.refunds.create.mock.calls[0][1].idempotencyKey)
      .toBe(`admin-food-refund:${ORDER_ID}:0:5000`);
    expect(state.order.metadata.admin_refund_ids).toEqual(['re_solo_1']);
  });

  test('retry after rollback replays portion keys and never double-credits', async () => {
    const state = installFixture({
      order: baseOrder({ payment_mode: 'wallet_credit' }),
      payments: [
        walletTender(3000, {
          metadata: {
            source: 'pos_restaurant_credit', amountBasis: 'cash', customerId: CUSTOMER_A,
            walletLedgerEntryId: 'debit-1',
          },
        }),
        walletTender(3000, {
          metadata: {
            source: 'pos_restaurant_credit', amountBasis: 'cash', customerId: CUSTOMER_A,
            walletLedgerEntryId: 'debit-2',
          },
        }),
        { payment_type: 'cash', amount_cents: 4000 },
      ],
    });
    // Provider ledger keyed by idempotency key, like the real
    // wallet service: a replayed key returns the original entry.
    const providerLedger = new Map();
    let nextEntryId = 801;
    refundFoodWallet.mockImplementation(async (_client, args) => {
      if (!providerLedger.has(args.idempotencyKey)) {
        providerLedger.set(args.idempotencyKey, {
          account: { id: 'acct-1' },
          entry: { id: nextEntryId++, balance_after_cents: 0 },
          amountCents: args.amountCents,
          replayed: false,
        });
      }
      return providerLedger.get(args.idempotencyKey);
    });

    // First attempt dies at the audit insert; the transaction rolls
    // back (fixture state restored), provider entries persist.
    const snapshot = JSON.parse(JSON.stringify({
      order: state.order, payments: state.payments, nextPaymentId: state.nextPaymentId,
    }));
    state.failAuditOnce = true;
    await expect(adminRefund(5000)).rejects.toThrow('simulated rollback');
    state.order = snapshot.order;
    state.payments = snapshot.payments;
    state.nextPaymentId = snapshot.nextPaymentId;
    expect(providerLedger.size).toBe(2);

    const result = await adminRefund(5000);
    expect(result.provider).toBe('wallet');
    // Same portion keys replayed; total credited stays 5000.
    expect(providerLedger.size).toBe(2);
    expect([...providerLedger.values()].reduce((s, e) => s + e.amountCents, 0)).toBe(5000);
    expect(result.portions.map((portion) => portion.refundId)).toEqual(['801', '802']);
    const rows = state.payments.filter((p) => p.payment_type === 'refund');
    expect(rows.map((r) => r.amount_cents)).toEqual([3000, 2000]);
    expect(state.order.metadata.admin_refund_ids).toEqual(['801', '802']);
  });
});
