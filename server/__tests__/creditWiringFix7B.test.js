'use strict';
// PR #1042 fix round 7 slice B unit regressions: marker
// normalization, canonical release key, intent payable gate,
// webhook resurrection, refund exponent, legacy refund replay.
const { mockQuery, resetMocks } = require('./setup');

jest.mock('../services/localDeliveryPaymentService', () => ({
  handleStripeEvent: jest.fn().mockResolvedValue({ handled: false }),
}));
jest.mock('../controllers/verificationController', () => ({
  recalculateBadges: jest.fn().mockResolvedValue(true),
}));

const express = require('express');
const request = require('supertest');
const stripe = require('stripe')();
const webhookRoutes = require('../routes/webhook');
const {
  markerTrue, canonicalReleaseKey, stripRetireMarkers,
} = require('../services/jobBonusNet');
const paymentController = require('../controllers/paymentController');
const {
  verifiedChargeRefundTotal, applyChargeRefund,
} = require('../services/paymentRefundStateService');
const chargeModel = require('../services/stripeChargeModel');

beforeEach(() => {
  resetMocks();
  jest.clearAllMocks();
});

test('marker truthiness normalizes boolean and string forms', () => {
  expect(markerTrue(true)).toBe(true);
  expect(markerTrue('true')).toBe(true);
  expect(markerTrue(false)).toBe(false);
  expect(markerTrue('false')).toBe(false);
  expect(markerTrue(undefined)).toBe(false);
});

test('canonical release key and marker stripping', () => {
  expect(canonicalReleaseKey(42)).toBe('payment-hold-release:42');
  const stripped = stripRetireMarkers({
    bonusLegRetirePending: true, bonusLegRetiredVerified: 'true',
    canceledBy: 'rail_switch', bonus_paid_minor: 800,
  });
  expect(stripped).toEqual({ bonus_paid_minor: 800 });
});

test('intent payable gate: rail and status', () => {
  const gate = paymentController._assertIntentPayable;
  expect(() => gate({ payment_rail: 'stripe', status: 'accepted' })).not.toThrow();
  expect(() => gate({ payment_rail: 'stripe', status: 'in_progress' })).not.toThrow();
  expect(() => gate({ payment_method: 'oxsteed', status: 'accepted' })).not.toThrow();
  for (const job of [
    { payment_rail: 'credit', status: 'accepted' },
    { payment_rail: 'offline', status: 'accepted' },
    { payment_method: 'off_platform', status: 'accepted' },
  ]) {
    expect(() => gate(job)).toThrow(expect.objectContaining({ code: 'payment_rail_mismatch' }));
  }
  for (const status of ['published', 'completed', 'cancelled', 'no_show', 'closed']) {
    expect(() => gate({ payment_rail: 'stripe', status }))
      .toThrow(expect.objectContaining({ code: 'job_not_payable' }));
  }
});

test('webhook amount_capturable never resurrects a canceled leg', async () => {
  const app = express();
  app.use('/api/webhooks', webhookRoutes);
  const event = {
    type: 'payment_intent.amount_capturable_updated',
    data: { object: {
      id: 'pi_canceled_leg', amount: 9200, amount_capturable: 9200,
      currency: 'usd', metadata: { job_id: '10' },
    } },
  };
  stripe.webhooks.constructEvent.mockReturnValueOnce(event);
  mockQuery.mockImplementation(async (sql) => {
    if (/SELECT id, payer_id, amount, currency, capture_amount_cents, metadata, status/.test(sql)) {
      return { rows: [{
        id: 1, payer_id: 'user-1', amount: '92.00', currency: 'usd',
        capture_amount_cents: null, status: 'canceled',
        metadata: { bonusLegRetirePending: true },
      }] };
    }
    return { rows: [], rowCount: 0 };
  });
  const res = await request(app)
    .post('/api/webhooks/stripe')
    .set('stripe-signature', 'test-sig')
    .set('Content-Type', 'application/json')
    .send(JSON.stringify(event));
  expect(res.status).toBe(200);
  expect(mockQuery.mock.calls.some(([sql]) => /SET status = 'authorized'/.test(sql))).toBe(false);
});

test('refund verification scales by currency exponent', () => {
  expect(verifiedChargeRefundTotal(
    { id: 'ch_1', amount: 8000, amount_refunded: 8000, currency: 'jpy', payment_intent: 'pi_1' },
    { stripe_payment_intent_id: 'pi_1', amount: 8000, currency: 'jpy' },
  )).toBe(8000);
  expect(verifiedChargeRefundTotal(
    { id: 'ch_2', amount: 12345, amount_refunded: 12345, currency: 'kwd', payment_intent: 'pi_2' },
    { stripe_payment_intent_id: 'pi_2', amount: 12.345, currency: 'kwd' },
  )).toBe(12345);
  expect(() => verifiedChargeRefundTotal(
    { id: 'ch_3', amount: 8000, amount_refunded: 8000, currency: 'jpy', payment_intent: 'pi_3' },
    { stripe_payment_intent_id: 'pi_3', amount: 80, currency: 'jpy' },
  )).toThrow(expect.objectContaining({ code: 'payment_refund_reconciliation_required' }));
});

test('applyChargeRefund stamps verified only for a marked release', async () => {
  const calls = [];
  const client = { query: async (sql, params) => { calls.push([sql, params]); return { rows: [{ id: 1 }] }; } };
  await applyChargeRefund(client, {
    id: 'ch_1', amount: 8000, amount_refunded: 8000, currency: 'jpy',
    payment_intent: 'pi_1',
  });
  const [sql, params] = calls[0];
  expect(sql).toContain('bonusLegRetiredVerified');
  expect(sql).toContain("bonusLegRetirePending");
  expect(sql).toContain("charge_model = 'platform_hold'");
  expect(params[0]).toBe(8000);
  expect(params[5]).toBe(1);
});

test('already-refunded charge is verified proof under the canonical key', async () => {
  const stripeClient = {
    refunds: {
      create: jest.fn().mockRejectedValue(
        Object.assign(new Error('Charge already refunded'), { code: 'charge_already_refunded' })),
    },
  };
  await expect(chargeModel.releaseIntent(stripeClient, {
    intentId: 'pi_1', model: 'platform_hold',
    idempotencyKey: canonicalReleaseKey(7),
  })).resolves.toBe(true);
  expect(stripeClient.refunds.create.mock.calls[0][1].idempotencyKey)
    .toBe('payment-hold-release:7');
});
