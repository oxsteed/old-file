'use strict';
// PR #1042 fix round 8 slice B unit regressions: bind takes the
// spend/restore reference lock before reading net tender (J1),
// settle refuses refunded holds and replays proven settles
// (J2). DB interleavings live in creditWiringFix8B.db.test.js.
const { resetMocks } = require('./setup');

const stripe = require('stripe').__mockInstance;
const { bindNetJobBonus } = require('../services/jobBonusNet');
const { settlePlatformHold } = require('../services/paymentCaptureService');

beforeEach(() => {
  resetMocks();
  jest.clearAllMocks();
  stripe.transfers = { create: jest.fn() };
});

test('J1 bind locks the spend/restore reference before reading allocations', async () => {
  const calls = [];
  const client = {
    query: jest.fn(async (sql, params) => {
      calls.push({ sql: String(sql), params });
      if (/to_regclass\('credit_bonus_spend_allocations'\)/.test(sql)) {
        return { rows: [{ t: 'credit_bonus_spend_allocations' }] };
      }
      if (/pg_advisory_xact_lock/.test(sql)) return { rows: [] };
      if (/FROM credit_bonus_spend_allocations/.test(sql)) {
        return {
          rows: [{
            user_id: 'client-1', currency_code: 'USD', net: 800, gross: 800,
          }],
        };
      }
      return { rows: [], rowCount: 1 };
    }),
  };
  const job = { id: 'job-1', client_id: 'client-1', bonus_paid_minor: 800 };
  const bound = await bindNetJobBonus(client, {
    job, currencyCode: 'USD', capMinor: 9950,
  });
  expect(bound.boundMinor).toBe(800);
  const lockIdx = calls.findIndex((c) => /pg_advisory_xact_lock/.test(c.sql));
  const readIdx = calls.findIndex(
    (c) => /FROM credit_bonus_spend_allocations/.test(c.sql));
  expect(lockIdx).toBeGreaterThanOrEqual(0);
  expect(readIdx).toBeGreaterThan(lockIdx);
  // Same key restoreSpentBonus and spendBonus serialize on.
  expect(calls[lockIdx].params[0])
    .toBe('bonus-restore-ref:client-1:USD:job:job-1');
});

function settleClient(freshRow) {
  return {
    query: jest.fn(async (sql) => {
      if (/SELECT \* FROM payments WHERE id = \$1 FOR UPDATE/.test(sql)) {
        return { rows: [freshRow], rowCount: 1 };
      }
      if (/to_regclass/.test(sql)) return { rows: [{ t: 'payment_refund_attempts' }] };
      if (/payment_refund_attempts/.test(sql)) return { rows: [] };
      if (/connect_accounts/.test(sql)) {
        return { rows: [{ payouts_enabled: true }] };
      }
      if (/UPDATE payments/.test(sql)) return { rows: [], rowCount: 1 };
      return { rows: [], rowCount: 0 };
    }),
  };
}
const holdRow = (overrides = {}) => ({
  id: 41, job_id: 'job-1', status: 'authorized',
  charge_model: 'platform_hold', payment_hold_status: 'held',
  stripe_payment_intent_id: 'pi_hold', destination_account_id: 'acct_helper',
  amount: 92, currency: 'usd', refunded_amount: 0,
  metadata: { platform_fee_cents: 1500 },
  ...overrides,
});

test('J2 settle refuses a refunded hold from the fresh locked row, not the snapshot', async () => {
  // Caller snapshot still says authorized; the locked row is
  // refunded. No Stripe call may happen.
  const client = settleClient(holdRow({
    status: 'refunded', payment_hold_status: 'released', refunded_amount: 92,
  }));
  await expect(settlePlatformHold(client, holdRow()))
    .rejects.toMatchObject({ code: 'payment_hold_refunded', statusCode: 409 });
  expect(stripe.paymentIntents.retrieve).not.toHaveBeenCalled();
  expect(stripe.transfers.create).not.toHaveBeenCalled();
  expect(stripe.refunds.create).not.toHaveBeenCalled();
});

test('J2 settle refuses release-marked and partially refunded authorized holds', async () => {
  for (const fresh of [
    holdRow({ metadata: { platform_fee_cents: 1500, bonusLegRetiredVerified: true } }),
    holdRow({ refunded_amount: 10 }),
    holdRow({ payment_hold_status: 'released' }),
  ]) {
    await expect(settlePlatformHold(settleClient(fresh), holdRow()))
      .rejects.toMatchObject({ code: 'payment_hold_refunded', statusCode: 409 });
  }
  expect(stripe.transfers.create).not.toHaveBeenCalled();
});

test('J2 settle replay returns the prior transfer without moving money', async () => {
  const client = settleClient(holdRow({
    status: 'captured', payment_hold_status: 'released',
    stripe_charge_id: 'ch_prior', stripe_transfer_id: 'tr_prior',
    metadata: { platform_fee_cents: 1500, platformHoldSettled: true },
  }));
  const out = await settlePlatformHold(client, holdRow());
  expect(out).toMatchObject({
    chargeId: 'ch_prior', transferId: 'tr_prior', replay: true,
  });
  expect(stripe.paymentIntents.retrieve).not.toHaveBeenCalled();
  expect(stripe.transfers.create).not.toHaveBeenCalled();
});

test('J2 captured hold without settle proof refuses instead of replaying or settling', async () => {
  const client = settleClient(holdRow({
    status: 'captured', payment_hold_status: 'released',
    stripe_charge_id: 'ch_webhook', stripe_transfer_id: null,
    metadata: { platform_fee_cents: 1500 },
  }));
  await expect(settlePlatformHold(client, holdRow()))
    .rejects.toMatchObject({ code: 'payment_hold_state_invalid', statusCode: 409 });
  expect(stripe.transfers.create).not.toHaveBeenCalled();
});

test('J2 settle refuses when Stripe charge already refunded', async () => {
  stripe.paymentIntents.retrieve.mockResolvedValue({
    id: 'pi_hold', status: 'succeeded', amount_received: 9200,
    currency: 'usd',
    latest_charge: { id: 'ch_hold', amount_refunded: 9200 },
    metadata: {},
  });
  await expect(settlePlatformHold(settleClient(holdRow()), holdRow()))
    .rejects.toMatchObject({ code: 'payment_hold_refunded', statusCode: 409 });
  expect(stripe.paymentIntents.retrieve).toHaveBeenCalledWith(
    'pi_hold', { expand: ['latest_charge'] });
  expect(stripe.transfers.create).not.toHaveBeenCalled();
});
