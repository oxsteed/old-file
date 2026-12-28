'use strict';
// PR #1042 fix round 2, slice B: concurrent restore-vs-replay,
// restore-lot claw cap, velocity race, sweep strands/progress,
// change-order promo, capture commission prorate, stale intent
// cancellation. DB-level concurrency lives in
// creditWiringFix2B.db.test.js.
const { mockQuery, resetMocks } = require('./setup');
const stripe = require('stripe');
const stripeMock = stripe.__mockInstance;
stripeMock.paymentIntents.cancel = jest.fn();

jest.mock('../models/jobModel', () => ({
  ...jest.requireActual('../models/jobModel'),
  setFinancials: jest.fn().mockResolvedValue({}),
  setFinancialsMinor: jest.fn().mockResolvedValue({}),
}));
jest.mock('../services/creditSpendAdapter', () => ({
  spendWithCredit: jest.fn().mockResolvedValue({
    hold: { hold: { id: '00000000-0000-4000-8000-000000000077' }, replayed: false },
    idempotencyKey: 'k',
  }),
}));

const cashback = require('../services/creditCashbackService');
const { stripeEarnInputs } = require('../services/jobCashbackService');
const { platformHoldFeeMinor } = require('../services/paymentCaptureService');
const { applyApprovedChangeOrder } = require('../services/jobChangeOrderFinance');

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
function advisoryKeys() {
  return mockQuery.mock.calls
    .filter(([sql]) => /pg_advisory/.test(sql))
    .map(([, params]) => params[0]);
}

beforeEach(() => {
  resetMocks();
  stripeMock.paymentIntents.retrieve.mockReset();
  stripeMock.paymentIntents.cancel.mockReset();
  process.env.STRIPE_SECRET_KEY = 'sk_test_dummy';
});

describe('HIGH concurrent restore vs replay', () => {
  test('replay takes the shared restore lock and re-caps at the current quote, restoring the excess', async () => {
    route([
      [/FROM credit_cashback_config/, { rows: [{ key: 'enabled', value: true }], rowCount: 1 }],
      [/pg_advisory_xact_lock/, { rows: [], rowCount: 1 }],
      [/FROM credit_bonus_ledger WHERE idempotency_key/, {
        rows: [{
          amount_minor: 4000, user_id: USER, currency_code: 'USD',
          reference_type: 'job', reference_id: '42',
        }],
        rowCount: 1,
      }],
      [/FROM credit_bonus_spend_allocations a[\s\S]*JOIN credit_bonus_lots/, {
        rows: [{
          id: 1, lot_id: 'lot-1', amount_minor: 4000, restored_minor: 0,
          lot_status: 'vested', lot_metadata: {}, lot_source: 'cashback',
          lot_reference_type: 'job', lot_reference_id: '1',
        }],
        rowCount: 1,
      }],
      [/UPDATE credit_bonus_lots[\s\S]*remaining_minor = remaining_minor \+/, {
        rows: [{ remaining_minor: 3000 }], rowCount: 1,
      }],
    ]);
    // Re-hire at a lower bid: fresh quote binds only 1000 of the
    // original 4000 tender.
    const r = await cashback.spendBonus({
      userId: USER, currencyCode: 'USD', amountMinor: 1000,
      referenceType: 'job', referenceId: '42',
      idempotencyKey: 'bonus-tender:job:42',
    });
    expect(r.spentMinor).toBe(1000);
    expect(r.excessRestoredMinor).toBe(3000);
    expect(r.restoredMinor).toBe(3000);
    expect(advisoryKeys()).toEqual([
      'bonus-spend:bonus-tender:job:42',
      `bonus-restore-ref:${USER}:USD:job:42`,
    ]);
    // Excess restore is recorded durably.
    expect(mockQuery.mock.calls.some(([sql]) =>
      /INSERT INTO credit_bonus_restore_events/.test(sql)
      && sql.includes('replay_excess_cap'))).toBe(true);
  });

  test('stale hire_failed restore is skipped when a re-hire bound the tender', async () => {
    route([
      [/FROM credit_bonus_restore_events WHERE idempotency_key/, { rows: [], rowCount: 0 }],
      [/FROM jobs WHERE id=\$1::uuid FOR UPDATE/, {
        rows: [{ status: 'accepted', bonus_paid_minor: 1000 }], rowCount: 1,
      }],
    ]);
    const r = await cashback.restoreSpentBonus({
      userId: USER, currencyCode: 'USD', fractionBps: 10000,
      referenceType: 'job', referenceId: '11111111-1111-4111-8111-111111111111', reason: 'hire_failed',
      idempotencyKey: 'restore:job:42:10000:hire_failed',
    });
    expect(r).toMatchObject({ restoredMinor: 0, skipped: true, reason: 'stale_hire_restore_bound' });
    // No allocation walk and no terminal restore event: a later
    // genuine restore under the same key still executes.
    expect(mockQuery.mock.calls.some(([sql]) => /credit_bonus_spend_allocations/.test(sql))).toBe(false);
    expect(mockQuery.mock.calls.some(([sql]) => /INSERT INTO credit_bonus_restore_events/.test(sql))).toBe(false);
  });

  test('hire_failed restore proceeds when the job is open again', async () => {
    route([
      [/FROM credit_bonus_restore_events WHERE idempotency_key/, { rows: [], rowCount: 0 }],
      [/FROM jobs WHERE id=\$1::uuid FOR UPDATE/, {
        rows: [{ status: 'published', bonus_paid_minor: 0 }], rowCount: 1,
      }],
      [/pg_advisory_xact_lock/, { rows: [], rowCount: 1 }],
      [/FROM credit_bonus_spend_allocations a[\s\S]*JOIN credit_bonus_lots/, { rows: [], rowCount: 0 }],
      [/INSERT INTO credit_bonus_restore_events/, { rows: [{ id: 'ev-1' }], rowCount: 1 }],
    ]);
    const r = await cashback.restoreSpentBonus({
      userId: USER, currencyCode: 'USD', fractionBps: 10000,
      referenceType: 'job', referenceId: '11111111-1111-4111-8111-111111111111', reason: 'hire_failed',
      idempotencyKey: 'restore:job:42:10000:hire_failed',
    });
    expect(r.reason).toBe('no_spend_allocations');
    // Job row lock precedes the reference lock (hire lock order).
    const jobLockAt = mockQuery.mock.calls.findIndex(([sql]) =>
      /FROM jobs WHERE id=\$1::uuid FOR UPDATE/.test(sql));
    const refLockAt = mockQuery.mock.calls.findIndex(([sql, params]) =>
      /pg_advisory_xact_lock/.test(sql)
      && String(params[0]).startsWith('bonus-restore-ref:'));
    expect(jobLockAt).toBeGreaterThanOrEqual(0);
    expect(refLockAt).toBeGreaterThan(jobLockAt);
  });
});

describe('MED earn velocity cap race', () => {
  test('velocity accounting serializes per user and currency', async () => {
    route([
      [/FROM credit_cashback_config/, {
        rows: [{ key: 'enabled', value: true }, { key: 'velocity_daily_cap_minor', value: 1000 }], rowCount: 2,
      }],
      [/pg_advisory_xact_lock/, { rows: [], rowCount: 1 }],
      [/FROM credit_bonus_earn_events WHERE idempotency_key/, { rows: [], rowCount: 0 }],
      [/FROM credit_bonus_lots WHERE idempotency_key/, { rows: [], rowCount: 0 }],
      [/SUM\(eligible_base_minor\)/, { rows: [{ total: 0 }], rowCount: 1 }],
      [/SUM\(amount_minor\)[\s\S]*source='cashback' AND created_at/, {
        rows: [{ total: 900 }], rowCount: 1,
      }],
      [/INSERT INTO credit_bonus_lots/, {
        rows: [{
          id: 'lot-v', user_id: USER, currency_code: 'USD', status: 'vested',
          amount_minor: 100, remaining_minor: 100,
        }],
        rowCount: 1,
      }],
      [/INSERT INTO credit_bonus_earn_events/, { rows: [{ id: 'ev-v' }], rowCount: 1 }],
    ]);
    const r = await cashback.earn({
      userId: USER, currencyCode: 'USD', eligibleBaseMinor: 10000,
      commissionMinor: 10000, vertical: 'jobs',
      referenceType: 'job', referenceId: '7', idempotencyKey: 'cashback:job:7',
    });
    expect(r.bonusMinor).toBe(100);
    expect(r.velocityCapped).toBe(true);
    expect(advisoryKeys()).toContain(`bonus-velocity:${USER}:USD`);
  });
});

describe('MED change-order promo and capture commission prorate', () => {
  test('stripe earn inputs prorate commission against the stamped authorized amount', () => {
    // Change-order decrease rewrote amount to the 40.00 capture
    // target; the original authorization was 100.00 with a
    // 15.00 net fee. Captured share keeps 6.00 of fee.
    const inputs = stripeEarnInputs({
      job: { settlement_currency: 'USD', bonus_paid_minor: 0, platform_fee_cents: 1500 },
      payment: {
        amount: '40.00', currency: 'USD', capture_amount_cents: 4000,
        metadata: { platform_fee_cents: 1500, authorized_amount_cents: 10000 },
      },
    });
    expect(inputs.capturedMinor).toBe(4000);
    expect(inputs.commissionMinor).toBe(600);
  });

  test('platform hold fee prorates on partial settlement with bonus', () => {
    expect(platformHoldFeeMinor({
      charged: 8000, finalAmount: 4000, bonusPaid: 2000, bonusShare: 1000,
      stampedFeeMinor: 1500,
    })).toBe(750);
    expect(platformHoldFeeMinor({
      charged: 8000, finalAmount: 8000, bonusPaid: 2000, bonusShare: 2000,
      stampedFeeMinor: 1500,
    })).toBe(1500);
    expect(platformHoldFeeMinor({
      charged: 10000, finalAmount: 4000, bonusPaid: 0, bonusShare: 0,
      stampedFeeMinor: 1500,
    })).toBe(600);
  });

  test('change-order capture target subtracts the promo discount', async () => {
    const job = {
      id: '11111111-1111-4111-8111-111111111111', client_id: 'cust-1',
      assigned_helper_id: 'help-1', status: 'in_progress',
      job_value_cents: 10000, bonus_paid_minor: 1000,
      settlement_currency: 'USD', metadata: {},
    };
    route([
      [/SELECT \* FROM jobs WHERE id = \$1 FOR UPDATE/, { rows: [job], rowCount: 1 }],
      [/FROM payments WHERE job_id/, {
        rows: [{
          id: 9, amount: '82.00', currency: 'usd', status: 'authorized',
          capture_amount_cents: null, pending_increase_cents: 0,
          metadata: {
            applied_credit_cents: 300, promo_discount_cents: 500,
            bonus_paid_minor: 1000,
          },
        }],
        rowCount: 1,
      }],
      [/SELECT version, revision FROM jobs/, { rows: [{ version: 3, revision: 2 }], rowCount: 1 }],
    ]);
    const { adjustment } = await applyApprovedChangeOrder(
      { query: mockQuery },
      {
        agreement: { id: 'ag-1', job_id: job.id, helper_id: 'help-1' },
        changeOrder: { id: 'co-9', price_change_cents: -2000 },
        actorId: 'cust-1',
      });
    // New price 8000 minus applied 300, promo 500, bonus 1000.
    expect(adjustment.capture_target_cents).toBe(6200);
    expect(adjustment.payment_action).toBe('capture_reduced');
  });
});

describe('HIGH4/5/7/8 food sweep strands and progress', () => {
  function sweepRoutes(staleRow) {
    route([
      [/FROM food_orders fo[\s\S]*credit_bonus_earn_events e/, { rows: [], rowCount: 0 }],
      [/FROM food_orders fo[\s\S]*credit_bonus_lots/, { rows: [], rowCount: 0 }],
      [/FROM food_card_payment_intents i/, { rows: staleRow ? [staleRow] : [], rowCount: staleRow ? 1 : 0 }],
      [/UPDATE food_card_payment_intents SET status = 'expired'/, {
        rows: staleRow ? [{ id: staleRow.id }] : [], rowCount: staleRow ? 1 : 0,
      }],
      [/bonusTopupTransferId' IS NULL/, { rows: [], rowCount: 0 }],
      [/fo\.status = 'cancelled'/, { rows: [], rowCount: 0 }],
      [/payout-boost:food_order/, { rows: [], rowCount: 0 }],
      [/FROM credit_bonus_restore_events WHERE idempotency_key/, { rows: [], rowCount: 0 }],
      [/FROM credit_bonus_spend_allocations a[\s\S]*JOIN credit_bonus_lots/, { rows: [], rowCount: 0 }],
      [/INSERT INTO credit_bonus_restore_events/, { rows: [{ id: 'ev-1' }], rowCount: 1 }],
    ]);
  }
  const stale = (ageHours) => ({
    id: 9, restaurant_id: 3, customer_id: USER, idempotency_key: 'key-9',
    bonus_paid_minor: 2000, currency_code: 'USD', stripe_payment_intent_id: 'pi_9',
    created_at: new Date(Date.now() - ageHours * 3600000),
  });

  test('intent unpaid past 24h is canceled by the sweep and its reserve restored', async () => {
    sweepRoutes(stale(25));
    stripeMock.paymentIntents.retrieve.mockResolvedValue({ id: 'pi_9', status: 'requires_payment_method' });
    stripeMock.paymentIntents.cancel.mockResolvedValue({ id: 'pi_9', status: 'canceled' });
    const { sweepFoodCashback } = require('../services/foodCashbackService');
    const r = await sweepFoodCashback({ limit: 10 });
    expect(stripeMock.paymentIntents.cancel).toHaveBeenCalledWith('pi_9');
    expect(r.restoredIntents).toBe(1);
  });

  test('young unpaid intent is neither canceled nor restored, but rotates', async () => {
    sweepRoutes(stale(3));
    stripeMock.paymentIntents.retrieve.mockResolvedValue({ id: 'pi_9', status: 'requires_payment_method' });
    const { sweepFoodCashback } = require('../services/foodCashbackService');
    const r = await sweepFoodCashback({ limit: 10 });
    expect(stripeMock.paymentIntents.cancel).not.toHaveBeenCalled();
    expect(r.restoredIntents).toBe(0);
    // Attempt touch moves it behind unattempted intents.
    expect(mockQuery.mock.calls.some(([sql]) =>
      /UPDATE food_card_payment_intents SET updated_at = NOW\(\)/.test(sql))).toBe(true);
  });

  test('processing intent past 24h is never canceled', async () => {
    sweepRoutes(stale(48));
    stripeMock.paymentIntents.retrieve.mockResolvedValue({ id: 'pi_9', status: 'processing' });
    const { sweepFoodCashback } = require('../services/foodCashbackService');
    const r = await sweepFoodCashback({ limit: 10 });
    expect(stripeMock.paymentIntents.cancel).not.toHaveBeenCalled();
    expect(r.restoredIntents).toBe(0);
  });

  test('prep-fee refunded-status order still gets its kept-share top-up', async () => {
    const order = {
      id: 55, restaurant_id: 3, bonus_paid_minor: 2000, total_cents: 10000,
      currency_code: 'USD', payment_status: 'refunded',
      metadata: {
        restaurantPaymentMode: 'card', refunded_cents: 8000,
        admin_refunded_cents: 8000,
      },
    };
    stripeMock.transfers = {
      create: jest.fn().mockResolvedValue({ id: 'tr_55' }),
      createReversal: jest.fn().mockResolvedValue({ id: 'trr_55' }),
    };
    let orderReads = 0;
    route([
      [/pg_advisory_lock|pg_advisory_unlock/, { rows: [], rowCount: 1 }],
      [/SELECT \* FROM food_orders WHERE id = \$1/, () => {
        orderReads += 1;
        // The post-transfer re-read carries the stamped id.
        const row = orderReads > 1
          ? { ...order, metadata: { ...order.metadata, bonusTopupTransferId: 'tr_55' } }
          : order;
        return { rows: [row], rowCount: 1 };
      }],
      [/FROM food_restaurants fr/, { rows: [{ stripe_account_id: 'acct_rest' }], rowCount: 1 }],
      // fix6: net unrestored tender covers the kept prep-fee share.
      [/credit_bonus_spend_allocations/, { rows: [{ net: 400 }], rowCount: 1 }],
    ]);
    const { ensureFoodStripeTopUp } = require('../services/foodCashbackService');
    const r = await ensureFoodStripeTopUp(55);
    expect(r.transferId).toBe('tr_55');
    // Full bonus transfers, then the refunded 80% share reverses:
    // the restaurant keeps the bonus share of the 20% prep fee.
    expect(stripeMock.transfers.create).toHaveBeenCalledWith(
      expect.objectContaining({ amount: 2000 }), expect.anything());
    expect(stripeMock.transfers.createReversal).toHaveBeenCalledWith(
      'tr_55', expect.objectContaining({ amount: 1600 }), expect.anything());
  });

  test('refunded status with no counter fails closed', async () => {
    const order = {
      id: 56, restaurant_id: 3, bonus_paid_minor: 2000, total_cents: 10000,
      currency_code: 'USD', payment_status: 'refunded',
      metadata: { restaurantPaymentMode: 'card' },
    };
    route([
      [/pg_advisory_lock|pg_advisory_unlock/, { rows: [], rowCount: 1 }],
      [/SELECT \* FROM food_orders WHERE id = \$1/, { rows: [order], rowCount: 1 }],
    ]);
    const { ensureFoodStripeTopUp } = require('../services/foodCashbackService');
    const r = await ensureFoodStripeTopUp(56);
    expect(r.skipped).toBe('fully_refunded');
  });

  test('fix4: POS refund read failure fails closed, no top-up transfer', async () => {
    const order = {
      id: 57, restaurant_id: 3, bonus_paid_minor: 2000, total_cents: 10000,
      currency_code: 'USD', payment_status: 'paid',
      metadata: { restaurantPaymentMode: 'card' },
    };
    stripeMock.transfers = {
      create: jest.fn().mockResolvedValue({ id: 'tr_57' }),
      createReversal: jest.fn().mockResolvedValue({ id: 'trr_57' }),
    };
    route([
      [/pg_advisory_lock|pg_advisory_unlock/, { rows: [], rowCount: 1 }],
      [/SELECT \* FROM food_orders WHERE id = \$1/, { rows: [order], rowCount: 1 }],
      [/FROM restaurant_pos_payments/, () => { throw new Error('pos read down'); }],
    ]);
    const { ensureFoodStripeTopUp } = require('../services/foodCashbackService');
    await expect(ensureFoodStripeTopUp(57)).rejects.toThrow('pos read down');
    expect(stripeMock.transfers.create).not.toHaveBeenCalled();
  });
});
