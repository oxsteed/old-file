'use strict';
// PR #1042 fix round 3: rail-switch sweep must Stripe-verify a
// locally-canceled payment intent before bonus restore. Rail
// switch stamps payments canceled before the release is verified;
// the sweep used to skip canceled rows and restore against a
// still-capturable authorization.
const { mockQuery, resetMocks } = require('./setup');

jest.mock('../services/paymentRails', () => ({
  onCancelled: jest.fn().mockResolvedValue(undefined),
}));

const { releaseJobMoneyLegs } = require('../services/jobCashbackService');

function routePayment(payment) {
  mockQuery.mockImplementation(async (sql) => {
    const text = String(sql);
    if (/FROM job_credit_payments/.test(text)) return { rows: [], rowCount: 0 };
    if (/FROM payments( p)? WHERE (p\.)?(job_id|id) =/.test(text)) return { rows: [payment], rowCount: 1 };
    return { rows: [], rowCount: 1 };
  });
}
const canceledRailPayment = (metadata) => ({
  id: 77, status: 'canceled', stripe_payment_intent_id: 'pi_77',
  stripe_account_id: null, destination_account_id: null,
  charge_model: 'separate', refunded_amount: 0, metadata,
});

beforeEach(() => resetMocks());

describe('releaseJobMoneyLegs rail-switch canceled intent', () => {
  test('unverified canceled intent still capturable: cancel+verify retires', async () => {
    routePayment(canceledRailPayment({ canceledBy: 'rail_switch', bonusLegRetirePending: true }));
    const stripe = { paymentIntents: {
      retrieve: jest.fn().mockResolvedValue({ id: 'pi_77', status: 'requires_capture' }),
      cancel: jest.fn().mockResolvedValue({ id: 'pi_77', status: 'canceled' }),
    } };
    await expect(releaseJobMoneyLegs(9, { stripeClient: stripe }))
      .resolves.toMatchObject({ retired: true });
    expect(stripe.paymentIntents.cancel).toHaveBeenCalledWith('pi_77');
    const stamp = mockQuery.mock.calls.find(([sql]) => /bonusLegRetiredVerified/.test(String(sql)));
    expect(stamp).toBeTruthy();
  });

  test('unverified canceled intent actually succeeded: restore withheld', async () => {
    routePayment(canceledRailPayment({ canceledBy: 'rail_switch' }));
    const stripe = { paymentIntents: {
      retrieve: jest.fn().mockResolvedValue({ id: 'pi_77', status: 'succeeded' }),
      cancel: jest.fn(),
    } };
    await expect(releaseJobMoneyLegs(9, { stripeClient: stripe }))
      .resolves.toMatchObject({ retired: false, reason: 'intent_succeeded' });
    expect(stripe.paymentIntents.cancel).not.toHaveBeenCalled();
  });

  test('unverified canceled intent unverifiable: restore withheld', async () => {
    routePayment(canceledRailPayment({ canceledBy: 'rail_switch', bonusLegRetirePending: true }));
    const stripe = { paymentIntents: {
      retrieve: jest.fn().mockRejectedValue(new Error('stripe down')),
      cancel: jest.fn().mockRejectedValue(new Error('stripe down')),
    } };
    const result = await releaseJobMoneyLegs(9, { stripeClient: stripe });
    expect(result.retired).toBe(false);
  });

  test('already canceled at Stripe retires without a second cancel', async () => {
    routePayment(canceledRailPayment({ canceledBy: 'rail_switch', bonusLegRetirePending: true }));
    const stripe = { paymentIntents: {
      retrieve: jest.fn().mockResolvedValue({ id: 'pi_77', status: 'canceled' }),
      cancel: jest.fn(),
    } };
    await expect(releaseJobMoneyLegs(9, { stripeClient: stripe }))
      .resolves.toMatchObject({ retired: true });
    expect(stripe.paymentIntents.cancel).not.toHaveBeenCalled();
  });

  test('verified stamp is trusted, no Stripe call', async () => {
    routePayment(canceledRailPayment({
      canceledBy: 'rail_switch', bonusLegRetiredVerified: true,
    }));
    const stripe = { paymentIntents: { retrieve: jest.fn(), cancel: jest.fn() } };
    await expect(releaseJobMoneyLegs(9, { stripeClient: stripe }))
      .resolves.toMatchObject({ retired: true });
    expect(stripe.paymentIntents.retrieve).not.toHaveBeenCalled();
  });

  test('platform-hold canceled replays refund under the canonical release key', async () => {
    routePayment({
      ...canceledRailPayment({ canceledBy: 'rail_switch', bonusLegRetirePending: true }),
      charge_model: 'platform_hold',
    });
    const stripe = {
      refunds: { create: jest.fn().mockResolvedValue({ id: 're_77' }) },
      paymentIntents: { retrieve: jest.fn(), cancel: jest.fn() },
    };
    await expect(releaseJobMoneyLegs(9, { stripeClient: stripe }))
      .resolves.toMatchObject({ retired: true });
    expect(stripe.refunds.create).toHaveBeenCalledWith(
      { payment_intent: 'pi_77', reason: 'requested_by_customer' },
      { idempotencyKey: 'payment-hold-release:77' },
    );
  });
});
