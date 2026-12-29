'use strict';
// PR #1042 fix slice B: HIGH3 restored-spend replay, HIGH4 stale
// card-intent sweep, HIGH6 bonus-only refund dual approval and
// status whitelist, plus the MED pure-math guards.
const { mockQuery, resetMocks } = require('./setup');
const stripe = require('stripe');
const stripeMock = stripe.__mockInstance;
stripeMock.paymentIntents.cancel = jest.fn();

const mockDualApproval = jest.fn();
jest.mock('../services/dualApprovalService', () => ({
  requestMoneyMovementApproval: (...args) => mockDualApproval(...args),
}));

const cashback = require('../services/creditCashbackService');
const { foodBoostBaseMinor } = require('../services/foodCashbackService');

const USER = '00000000-0000-4000-8000-000000000123';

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
  mockDualApproval.mockReset();
  stripeMock.paymentIntents.retrieve.mockReset();
  stripeMock.paymentIntents.cancel.mockReset();
});

describe('HIGH3: restored spend replay returns net live tender', () => {
  function spendRoutes(allocs) {
    route([
      [/FROM credit_cashback_config/, { rows: [{ key: 'enabled', value: true }], rowCount: 1 }],
      [/pg_advisory_xact_lock/, { rows: [], rowCount: 1 }],
      [/FROM credit_bonus_ledger WHERE idempotency_key/, {
        rows: [{
          amount_minor: 4000, user_id: USER, currency_code: 'USD',
          reference_type: 'marketplace_order', reference_id: '77',
        }],
        rowCount: 1,
      }],
      [/FROM credit_bonus_spend_allocations a[\s\S]*JOIN credit_bonus_lots/,
        { rows: allocs, rowCount: allocs.length }],
    ]);
  }
  const spend = () => cashback.spendBonus({
    userId: USER, currencyCode: 'USD', amountMinor: 4000,
    referenceType: 'marketplace_order', referenceId: '77',
    idempotencyKey: 'bonus-tender:marketplace_order:77',
  });

  test('fully restored spend replays zero, not the gross discount', async () => {
    spendRoutes([{ lot_id: 'lot-1', amount_minor: 4000, restored_minor: 4000 }]);
    const r = await spend();
    expect(r.spentMinor).toBe(0);
    expect(r.grossSpentMinor).toBe(4000);
    expect(r.restoredMinor).toBe(4000);
    expect(r.replay).toBe(true);
  });

  test('partially restored spend replays only the unrestored share', async () => {
    spendRoutes([
      { lot_id: 'lot-1', amount_minor: 2500, restored_minor: 2500 },
      { lot_id: 'lot-2', amount_minor: 1500, restored_minor: 500 },
    ]);
    const r = await spend();
    expect(r.spentMinor).toBe(1000);
  });

  test('unrestored spend replays the full amount', async () => {
    spendRoutes([{ lot_id: 'lot-1', amount_minor: 4000, restored_minor: 0 }]);
    expect((await spend()).spentMinor).toBe(4000);
  });

  test('same key from a different user fails closed', async () => {
    spendRoutes([{ lot_id: 'lot-1', amount_minor: 4000, restored_minor: 0 }]);
    await expect(cashback.spendBonus({
      userId: '00000000-0000-4000-8000-000000000999', currencyCode: 'USD',
      amountMinor: 4000, referenceType: 'marketplace_order', referenceId: '77',
      idempotencyKey: 'bonus-tender:marketplace_order:77',
    })).rejects.toMatchObject({ code: 'bonus_spend_idempotency_conflict' });
  });
});

describe('HIGH4: stale card-intent sweep only restores canceled intents', () => {
  function sweepRoutes(staleRow) {
    route([
      [/FROM food_orders fo[\s\S]*credit_bonus_earn_events e/, { rows: [], rowCount: 0 }],
      [/FROM food_orders fo[\s\S]*credit_bonus_lots/, { rows: [], rowCount: 0 }],
      [/FROM food_card_payment_intents i/, { rows: [staleRow], rowCount: 1 }],
      [/UPDATE food_card_payment_intents SET status = 'expired'/,
        { rows: [{ id: staleRow.id }], rowCount: 1 }],
      [/bonus_paid_minor, 0\) > 0[\s\S]*bonusTopupTransferId/, { rows: [], rowCount: 0 }],
      [/fo\.status = 'cancelled' AND COALESCE\(fo\.bonus_paid_minor/, { rows: [], rowCount: 0 }],
      [/payout-boost:food_order/, { rows: [], rowCount: 0 }],
    ]);
  }
  const stale = {
    id: 9, restaurant_id: 3, customer_id: USER, idempotency_key: 'key-9',
    bonus_paid_minor: 2000, currency_code: 'USD', stripe_payment_intent_id: 'pi_9',
  };

  test.each(['requires_payment_method', 'requires_confirmation', 'requires_action',
    'processing', 'requires_capture', 'succeeded'])(
    'still-payable intent (%s) is not restored or expired', async (status) => {
      sweepRoutes(stale);
      stripeMock.paymentIntents.retrieve.mockResolvedValue({ id: 'pi_9', status });
      const { sweepFoodCashback } = require('../services/foodCashbackService');
      const r = await sweepFoodCashback({ limit: 10 });
      expect(r.restoredIntents).toBe(0);
      expect(mockQuery.mock.calls.some(([sql]) => /SET status = 'expired'/.test(sql))).toBe(false);
      expect(mockQuery.mock.calls.some(([sql]) => /credit_bonus_restore_events/.test(sql))).toBe(false);
    });

  test('unverifiable intent status is not restored', async () => {
    sweepRoutes(stale);
    stripeMock.paymentIntents.retrieve.mockRejectedValue(new Error('stripe down'));
    const { sweepFoodCashback } = require('../services/foodCashbackService');
    const r = await sweepFoodCashback({ limit: 10 });
    expect(r.restoredIntents).toBe(0);
    expect(r.failed).toBeGreaterThan(0);
  });
});

describe('HIGH6: bonus-only marketplace refund', () => {
  const bonusRow = (status) => ({
    id: 77, customer_id: USER, status, total_cents: 5000,
    bonus_paid_minor: 5000, currency_code: 'USD',
    transaction_id: 5, amount_cents: 0, payment_intent_id: 'bonus:77', currency: 'usd',
  });
  function refundRoutes(status, lockedStatus) {
    route([
      [/FROM marketplace_orders o[\s\S]*LEFT JOIN marketplace_transactions/,
        { rows: [bonusRow(status)], rowCount: 1 }],
      [/SELECT \* FROM marketplace_orders WHERE id = \$1 FOR UPDATE/,
        { rows: [{ ...bonusRow(lockedStatus ?? status) }], rowCount: 1 }],
      [/SELECT \* FROM marketplace_transactions WHERE id = \$1 FOR UPDATE/,
        { rows: [{ id: 5, order_id: 77, amount_cents: 0, payment_intent_id: 'bonus:77' }], rowCount: 1 }],
    ]);
  }
  const dualApproval = {
    movementType: 'marketplace_refund', forceQueue: true,
    referenceKey: 'order:77', requestedBy: 'admin-1',
    idempotencyKey: 'refund-77', payload: { orderId: 77 },
  };

  test('dual approval queues on the bonus value and settles nothing', async () => {
    refundRoutes('paid');
    mockDualApproval.mockResolvedValue({ queued: true, approval: { id: 'ap-1' } });
    const { processMarketplaceRefund } = require('../services/marketplaceRefundService');
    const r = await processMarketplaceRefund({
      orderId: 77, fullRefund: true, reason: 'admin refund',
      actorUserId: 'admin-1', requestId: 'refund-77', dualApproval,
    });
    expect(r.dualApproval.queued).toBe(true);
    expect(mockDualApproval).toHaveBeenCalledWith(expect.objectContaining({
      amountCents: 5000, currencyCode: 'USD', forceQueue: true,
    }));
    expect(mockQuery.mock.calls.some(([sql]) => /UPDATE marketplace_orders/.test(sql))).toBe(false);
  });

  test.each(['pending', 'cancelled'])(
    'non-refundable status %s is refused before dual approval', async (status) => {
      refundRoutes(status);
      const { processMarketplaceRefund } = require('../services/marketplaceRefundService');
      await expect(processMarketplaceRefund({
        orderId: 77, fullRefund: true, reason: 'admin refund',
        actorUserId: 'admin-1', requestId: 'refund-77', dualApproval,
      })).rejects.toMatchObject({ code: 'order_not_refundable' });
      expect(mockDualApproval).not.toHaveBeenCalled();
    });

  test('status that raced to cancelled under the lock is refused', async () => {
    refundRoutes('paid', 'cancelled');
    const { processMarketplaceRefund } = require('../services/marketplaceRefundService');
    await expect(processMarketplaceRefund({
      orderId: 77, fullRefund: true, reason: 'customer cancel',
      actorUserId: USER, requestId: 'refund-77',
    })).rejects.toMatchObject({ code: 'order_not_refundable' });
    expect(mockQuery.mock.calls.some(([sql]) => /UPDATE marketplace_orders\s+SET status = 'refunded'/.test(sql))).toBe(false);
  });
});

describe('MED pure guards', () => {
  test('caps are exponent-scaled and per-currency overridable', () => {
    const { capForCurrency } = cashback;
    expect(capForCurrency({ scalarValue: 10000, currencyCode: 'USD' })).toBe(10000);
    expect(capForCurrency({ scalarValue: 10000, currencyCode: 'JPY' })).toBe(100);
    expect(capForCurrency({ scalarValue: 10000, currencyCode: 'KWD' })).toBe(100000);
    expect(capForCurrency({
      scalarValue: 10000, mapValue: { JPY: 15000 }, currencyCode: 'JPY',
    })).toBe(15000);
    expect(capForCurrency({ scalarValue: null, currencyCode: 'USD' })).toBeNull();
  });

  test('food boost base excludes tax, tip and bonus tender', () => {
    expect(foodBoostBaseMinor({
      total_cents: 12000, tax_cents: 900, tip_cents: 1500, bonus_paid_minor: 2000,
    })).toBe(7600);
    expect(foodBoostBaseMinor({
      total_cents: 1000, tax_cents: 900, tip_cents: 1500, bonus_paid_minor: 0,
    })).toBe(0);
  });

  test('payout boost related-party and vertical gates record terminal zeros', async () => {
    route([
      [/FROM credit_cashback_config/, { rows: [{ key: 'enabled', value: true }], rowCount: 1 }],
      [/pg_advisory_xact_lock/, { rows: [], rowCount: 1 }],
      [/FROM credit_bonus_earn_events WHERE idempotency_key/, { rows: [], rowCount: 0 }],
      [/FROM credit_bonus_lots WHERE idempotency_key/, { rows: [], rowCount: 0 }],
      [/INSERT INTO credit_bonus_earn_events/, { rows: [], rowCount: 1 }],
    ]);
    const related = await cashback.payoutBoost({
      userId: USER, currencyCode: 'USD', payoutMinor: 10000,
      referenceType: 'job', referenceId: '1',
      idempotencyKey: 'payout-boost:job:1', relatedParty: true, vertical: 'jobs',
    });
    expect(related).toMatchObject({ boosted: false, reason: 'related_party', bonusMinor: 0 });
    const inserts = mockQuery.mock.calls.filter(([sql]) => /INSERT INTO credit_bonus_earn_events/.test(sql));
    expect(inserts).toHaveLength(1);
    expect(inserts[0][1]).toContain('related_party');
  });
});

describe('MED retail intent cancel verification', () => {
  test('succeeded intent refuses retire; canceled intent retires', async () => {
    const { cancelIntentVerified } = require('../controllers/cartCheckoutController');
    stripeMock.paymentIntents.cancel.mockRejectedValueOnce(new Error('already succeeded'));
    stripeMock.paymentIntents.retrieve.mockResolvedValueOnce({ id: 'pi_1', status: 'succeeded' });
    await expect(cancelIntentVerified('pi_1'))
      .rejects.toMatchObject({ code: 'order_already_paid' });
    stripeMock.paymentIntents.cancel.mockResolvedValueOnce({ id: 'pi_2', status: 'canceled' });
    await expect(cancelIntentVerified('pi_2')).resolves.toBe(true);
    stripeMock.paymentIntents.cancel.mockRejectedValueOnce(new Error('network'));
    stripeMock.paymentIntents.retrieve.mockRejectedValueOnce(new Error('network'));
    await expect(cancelIntentVerified('pi_3'))
      .rejects.toMatchObject({ code: 'payment_intent_cancel_unverified' });
  });
});
