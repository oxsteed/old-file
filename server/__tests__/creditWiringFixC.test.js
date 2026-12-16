'use strict';
// PR #1042 fix round 2, slice C: controller/session/money-leg
// expiry defects. Money fails closed: no bonus restore against a
// payable money leg, stale intents actually retire, top-up locks
// cannot exhaust the pool, and Stripe top-ups/reversals reconcile
// past the 24h idempotency horizon instead of double-moving.
const { mockQuery, resetMocks } = require('./setup');

const mockRestore = jest.fn();
jest.mock('../services/bonusTenderService', () => {
  const actual = jest.requireActual('../services/bonusTenderService');
  return { ...actual, restoreBonusTenderFull: (...args) => mockRestore(...args) };
});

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
  mockRestore.mockReset();
  mockRestore.mockResolvedValue({ restoredMinor: 2000 });
});

describe('retireFoodCheckoutSession', () => {
  const { retireFoodCheckoutSession } = require('../services/foodAbandonedOrderSweeper');
  const row = {
    id: 5, stripe_payment_intent_id: 'pi_5',
    metadata: { checkoutSessionId: 'cs_5', stripeCheckout: { connectedAccountId: 'acct_1' } },
  };

  test('open session expires and verifies before retiring', async () => {
    const stripe = { checkout: { sessions: {
      retrieve: jest.fn().mockResolvedValue({ id: 'cs_5', status: 'open', payment_status: 'unpaid' }),
      expire: jest.fn().mockResolvedValue({ id: 'cs_5', status: 'expired', payment_status: 'unpaid' }),
    } } };
    await expect(retireFoodCheckoutSession(row, stripe))
      .resolves.toMatchObject({ retired: true, paid: false });
    expect(stripe.checkout.sessions.expire).toHaveBeenCalledWith('cs_5', { stripeAccount: 'acct_1' });
  });

  test('expire failure with session still open does not retire', async () => {
    const stripe = { checkout: { sessions: {
      retrieve: jest.fn().mockResolvedValue({ id: 'cs_5', status: 'open', payment_status: 'unpaid' }),
      expire: jest.fn().mockRejectedValue(new Error('stripe down')),
    } } };
    await expect(retireFoodCheckoutSession(row, stripe))
      .resolves.toMatchObject({ retired: false, paid: false });
  });

  test('paid session reports paid, never retired', async () => {
    const stripe = { checkout: { sessions: {
      retrieve: jest.fn().mockResolvedValue({ id: 'cs_5', status: 'complete', payment_status: 'paid' }),
      expire: jest.fn(),
    } } };
    await expect(retireFoodCheckoutSession(row, stripe))
      .resolves.toMatchObject({ retired: false, paid: true });
    expect(stripe.checkout.sessions.expire).not.toHaveBeenCalled();
  });

  test('complete-unpaid with processing intent does not retire', async () => {
    const stripe = {
      checkout: { sessions: {
        retrieve: jest.fn().mockResolvedValue({
          id: 'cs_5', status: 'complete', payment_status: 'unpaid', payment_intent: 'pi_5',
        }),
        expire: jest.fn(),
      } },
      paymentIntents: {
        retrieve: jest.fn().mockResolvedValue({ id: 'pi_5', status: 'processing' }),
        cancel: jest.fn(),
      },
    };
    await expect(retireFoodCheckoutSession(row, stripe))
      .resolves.toMatchObject({ retired: false, paid: false });
    expect(stripe.paymentIntents.cancel).not.toHaveBeenCalled();
  });

  test('complete-unpaid cancels the intent and verifies', async () => {
    const stripe = {
      checkout: { sessions: {
        retrieve: jest.fn().mockResolvedValue({
          id: 'cs_5', status: 'complete', payment_status: 'unpaid', payment_intent: 'pi_5',
        }),
        expire: jest.fn(),
      } },
      paymentIntents: {
        retrieve: jest.fn().mockResolvedValue({ id: 'pi_5', status: 'requires_payment_method' }),
        cancel: jest.fn().mockResolvedValue({ id: 'pi_5', status: 'canceled' }),
      },
    };
    await expect(retireFoodCheckoutSession(row, stripe))
      .resolves.toMatchObject({ retired: true, paid: false });
  });

  test('unverifiable session does not retire', async () => {
    const stripe = { checkout: { sessions: {
      retrieve: jest.fn().mockRejectedValue(new Error('network')),
      expire: jest.fn(),
    } } };
    await expect(retireFoodCheckoutSession(row, stripe))
      .resolves.toMatchObject({ retired: false, paid: false, reason: 'session_unverifiable' });
  });
});

describe('cancelled unpaid food order restore gate', () => {
  const order = {
    id: 5, status: 'cancelled', payment_status: 'requires_payment',
    bonus_paid_minor: 2000, customer_id: USER, currency_code: 'USD',
    stripe_payment_intent_id: 'pi_5',
    metadata: { checkoutSessionId: 'cs_5', paymentMode: 'pay_now' },
  };

  test('session that cannot be expired withholds the restore', async () => {
    route([[/FROM food_orders WHERE id/, { rows: [order], rowCount: 1 }]]);
    const stripe = { checkout: { sessions: {
      retrieve: jest.fn().mockResolvedValue({ id: 'cs_5', status: 'open', payment_status: 'unpaid' }),
      expire: jest.fn().mockRejectedValue(new Error('stripe down')),
    } } };
    const { restoreCancelledUnpaidFoodOrder } = require('../services/foodCashbackService');
    const r = await restoreCancelledUnpaidFoodOrder(5, { stripeClient: stripe });
    expect(r.skipped).toBe('money_leg_not_retired');
    expect(mockRestore).not.toHaveBeenCalled();
  });

  test('expired session restores in full', async () => {
    route([[/FROM food_orders WHERE id/, { rows: [order], rowCount: 1 }]]);
    const stripe = { checkout: { sessions: {
      retrieve: jest.fn().mockResolvedValue({ id: 'cs_5', status: 'open', payment_status: 'unpaid' }),
      expire: jest.fn().mockResolvedValue({ id: 'cs_5', status: 'expired', payment_status: 'unpaid' }),
    } } };
    const { restoreCancelledUnpaidFoodOrder } = require('../services/foodCashbackService');
    const r = await restoreCancelledUnpaidFoodOrder(5, { stripeClient: stripe });
    expect(r.restored).toMatchObject({ restoredMinor: 2000 });
    expect(mockRestore).toHaveBeenCalledWith(expect.objectContaining({
      referenceType: 'food_order', referenceId: '5',
    }));
  });
});

describe('stale card-intent sweep liveness', () => {
  function sweepRoutes(staleRow) {
    route([
      [/FROM food_orders fo[\s\S]*credit_bonus_earn_events e/, { rows: [], rowCount: 0 }],
      [/FROM food_orders fo[\s\S]*credit_bonus_lots/, { rows: [], rowCount: 0 }],
      [/FROM food_card_payment_intents i/, { rows: [staleRow], rowCount: 1 }],
      [/UPDATE food_card_payment_intents SET status = 'expired'/,
        { rows: [{ id: staleRow.id }], rowCount: 1 }],
      [/bonusTopupTransferId/, { rows: [], rowCount: 0 }],
      [/status = 'cancelled' AND COALESCE\(bonus_paid_minor/, { rows: [], rowCount: 0 }],
      [/payout-boost:food_order/, { rows: [], rowCount: 0 }],
    ]);
  }
  const stale = {
    id: 9, restaurant_id: 3, customer_id: USER, idempotency_key: 'key-9',
    bonus_paid_minor: 2000, currency_code: 'USD', stripe_payment_intent_id: 'pi_9',
    created_at: new Date(Date.now() - 25 * 3600000),
  };

  test('cancellable stale intent is cancelled, claimed, then restored', async () => {
    sweepRoutes(stale);
    const stripe = { paymentIntents: {
      retrieve: jest.fn().mockResolvedValue({ id: 'pi_9', status: 'requires_payment_method' }),
      cancel: jest.fn().mockResolvedValue({ id: 'pi_9', status: 'canceled' }),
    } };
    const { sweepFoodCashback } = require('../services/foodCashbackService');
    const r = await sweepFoodCashback({ limit: 10, stripeClient: stripe });
    expect(stripe.paymentIntents.cancel).toHaveBeenCalled();
    expect(r.restoredIntents).toBe(1);
    expect(mockRestore).toHaveBeenCalledWith(expect.objectContaining({
      referenceType: 'food_card_intent', referenceId: '3:key-9',
    }));
  });

  test('cancel failure holds the reserve and counts failed for retry', async () => {
    sweepRoutes(stale);
    const stripe = { paymentIntents: {
      retrieve: jest.fn()
        .mockResolvedValueOnce({ id: 'pi_9', status: 'requires_action' })
        .mockResolvedValue({ id: 'pi_9', status: 'requires_action' }),
      cancel: jest.fn().mockRejectedValue(new Error('stripe down')),
    } };
    const { sweepFoodCashback } = require('../services/foodCashbackService');
    const r = await sweepFoodCashback({ limit: 10, stripeClient: stripe });
    expect(r.restoredIntents).toBe(0);
    expect(r.failed).toBeGreaterThan(0);
    expect(mockRestore).not.toHaveBeenCalled();
    expect(mockQuery.mock.calls.some(([sql]) => /SET status = 'expired'/.test(sql))).toBe(false);
  });

  test('succeeded stale intent is never cancelled or restored', async () => {
    sweepRoutes(stale);
    const stripe = { paymentIntents: {
      retrieve: jest.fn().mockResolvedValue({ id: 'pi_9', status: 'succeeded' }),
      cancel: jest.fn(),
    } };
    const { sweepFoodCashback } = require('../services/foodCashbackService');
    const r = await sweepFoodCashback({ limit: 10, stripeClient: stripe });
    expect(r.restoredIntents).toBe(0);
    expect(stripe.paymentIntents.cancel).not.toHaveBeenCalled();
    expect(mockRestore).not.toHaveBeenCalled();
  });
});

describe('bonus top-up lock bounds', () => {
  test('at most MAX_CONCURRENT sections hold a client at once', async () => {
    route([[/pg_advisory/, { rows: [], rowCount: 1 }]]);
    const { withBonusTopUpLock, MAX_CONCURRENT } = require('../services/bonusTopUpLock');
    let running = 0;
    let peak = 0;
    const section = () => withBonusTopUpLock(`k-${Math.random()}`, async () => {
      running += 1;
      peak = Math.max(peak, running);
      await new Promise((resolve) => setTimeout(resolve, 20));
      running -= 1;
    });
    await Promise.all(Array.from({ length: 8 }, section));
    expect(peak).toBeLessThanOrEqual(MAX_CONCURRENT);
    expect(running).toBe(0);
  });
});

describe('Stripe crash window past idempotency horizon', () => {
  const tender = jest.requireActual('../services/bonusTenderService');
  const oldAttempt = new Date(Date.now() - 48 * 3600 * 1000).toISOString();

  test('top-up adopts the existing transfer instead of creating a second', async () => {
    const stripe = { transfers: {
      list: jest.fn().mockResolvedValue({
        has_more: false,
        data: [{
          id: 'tr_existing', amount: 2000, currency: 'usd',
          metadata: { oxsteed_idempotency_key: 'bonus-topup:food_order:5' },
        }],
      }),
      create: jest.fn(),
    } };
    const transfer = await tender.stripeTopUp({
      stripe, amountMinor: 2000, currencyCode: 'USD',
      destinationAccountId: 'acct_1',
      idempotencyKey: 'bonus-topup:food_order:5',
      metadata: { food_order_id: '5', bonus_tender_topup: 'true' },
      attemptStartedAt: oldAttempt,
    });
    expect(transfer.id).toBe('tr_existing');
    expect(stripe.transfers.create).not.toHaveBeenCalled();
  });

  test('top-up creates only after a proven-empty reconcile list', async () => {
    const stripe = { transfers: {
      list: jest.fn().mockResolvedValue({ has_more: false, data: [] }),
      create: jest.fn().mockResolvedValue({ id: 'tr_new' }),
    } };
    const transfer = await tender.stripeTopUp({
      stripe, amountMinor: 2000, currencyCode: 'USD',
      destinationAccountId: 'acct_1',
      idempotencyKey: 'bonus-topup:food_order:5',
      metadata: { food_order_id: '5', bonus_tender_topup: 'true' },
      attemptStartedAt: oldAttempt,
    });
    expect(transfer.id).toBe('tr_new');
    expect(stripe.transfers.create).toHaveBeenCalledWith(
      expect.objectContaining({
        metadata: expect.objectContaining({
          oxsteed_idempotency_key: 'bonus-topup:food_order:5',
        }),
      }),
      { idempotencyKey: 'bonus-topup:food_order:5' },
    );
  });

  test('top-up fails closed when reconcile is unprovable', async () => {
    const stripe = { transfers: {
      list: jest.fn().mockRejectedValue(new Error('stripe down')),
      create: jest.fn(),
    } };
    await expect(tender.stripeTopUp({
      stripe, amountMinor: 2000, currencyCode: 'USD',
      destinationAccountId: 'acct_1',
      idempotencyKey: 'bonus-topup:food_order:5',
      metadata: { food_order_id: '5', bonus_tender_topup: 'true' },
      attemptStartedAt: oldAttempt,
    })).rejects.toMatchObject({ code: 'bonus_topup_reconcile_required' });
    expect(stripe.transfers.create).not.toHaveBeenCalled();
  });

  test('reversal adopts a marked reversal instead of reversing twice', async () => {
    const stripe = { transfers: {
      listReversals: jest.fn().mockResolvedValue({
        has_more: false,
        data: [{
          id: 'trr_1', amount: 2000,
          metadata: {
            oxsteed_idempotency_key: 'bonus-topup-reversal:food_order:5:2000',
            oxsteed_cumulative_target_minor: '2000',
          },
        }],
      }),
      createReversal: jest.fn(),
    } };
    const r = await tender.stripeTopUpReversalCumulative({
      stripe, transferId: 'tr_1', bonusMinor: 2000, fractionBps: 10000,
      alreadyReversedMinor: 0,
      idempotencyKey: 'bonus-topup-reversal:food_order:5',
      attemptStartedAt: oldAttempt,
    });
    expect(r).toMatchObject({ reversedMinor: 0, cumulativeMinor: 2000, adopted: true });
    expect(stripe.transfers.createReversal).not.toHaveBeenCalled();
  });

  test('reversal fails closed when the reversal list is unprovable', async () => {
    const stripe = { transfers: {
      listReversals: jest.fn().mockRejectedValue(new Error('stripe down')),
      createReversal: jest.fn(),
    } };
    await expect(tender.stripeTopUpReversalCumulative({
      stripe, transferId: 'tr_1', bonusMinor: 2000, fractionBps: 10000,
      alreadyReversedMinor: 0,
      idempotencyKey: 'bonus-topup-reversal:food_order:5',
      attemptStartedAt: oldAttempt,
    })).rejects.toMatchObject({ code: 'bonus_topup_reversal_reconcile_required' });
    expect(stripe.transfers.createReversal).not.toHaveBeenCalled();
  });
});
