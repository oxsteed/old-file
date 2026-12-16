'use strict';
// G4R-B1/B2/B5 regression tests (mock/unit only; no shared DB).
const { mockQuery, resetMocks } = require('./setup');

jest.mock('../services/paymentRails/creditRail', () => ({
  releasePayment: jest.fn().mockResolvedValue({ released: true }),
}));
jest.mock('../services/jobChangeOrderFinance', () => ({
  releaseCollateralHold: jest.fn().mockResolvedValue(undefined),
}));
jest.mock('../services/stripeChargeModel', () => ({
  releaseIntent: jest.fn().mockResolvedValue({}),
}));
jest.mock('../services/helperReputationService', () => ({
  requireHelper: jest.fn().mockResolvedValue(undefined),
}));

const creditRail = require('../services/paymentRails/creditRail');
const chargeModel = require('../services/stripeChargeModel');
const {
  derivePayoutState, deriveRail, derivedPayoutStatusSql, markJobPayoutPaid,
} = require('../services/jobPayoutState');
const { helperEarnings } = require('../analytics/helperEarnings');
const { jobEarnings } = require('../services/helperJobEarningsService');
const { markNoShow, assertNoArrivalRecorded } = require('../services/jobNoShowService');
const mainAppContracts = require('../models/mainAppContractsModel');
const ctrl = require('../controllers/mainAppController');

const HELPER = '00000000-0000-4000-8000-000000000999';
const CLIENT = '00000000-0000-4000-8000-000000000111';
const JOB = '00000000-0000-4000-8000-000000000222';

function mockResponse() {
  const res = {};
  res.status = jest.fn(() => res);
  res.json = jest.fn(() => res);
  return res;
}

beforeEach(() => {
  resetMocks();
  jest.clearAllMocks();
  creditRail.releasePayment.mockResolvedValue({ released: true });
  chargeModel.releaseIntent.mockResolvedValue({});
});

describe('G4R-B1 derived payout state', () => {
  const job = { status: 'completed', payout_status: 'not_ready' };
  test('captured Credit settlement is paid, never available', () => {
    expect(derivePayoutState({ job, creditPayments: [{ status: 'captured' }] })).toBe('paid');
  });
  test('released platform hold and direct capture are paid', () => {
    // G4R2-B2: a platform hold settles only with a recorded transfer;
    // the webhook released markers alone derive pending.
    expect(derivePayoutState({ job, payments: [{ status: 'captured', charge_model: 'platform_hold', payment_hold_status: 'released', stripe_transfer_id: 'tr_1' }] })).toBe('paid');
    expect(derivePayoutState({ job, payments: [{ status: 'captured', charge_model: 'platform_hold', payment_hold_status: 'released' }] })).toBe('pending');
    expect(derivePayoutState({ job, payments: [{ status: 'captured', charge_model: 'direct' }] })).toBe('paid');
  });
  test('captured platform hold not yet released is pending, not available', () => {
    expect(derivePayoutState({ job, payments: [{ status: 'captured', charge_model: 'platform_hold' }] })).toBe('pending');
  });
  test('held Credit and authorized fiat are pending', () => {
    expect(derivePayoutState({ job, creditPayments: [{ status: 'held' }] })).toBe('pending');
    expect(derivePayoutState({ job, payments: [{ status: 'authorized', charge_model: 'platform_hold' }] })).toBe('pending');
  });
  test('completed with no settlement record is earned; failed stays failed', () => {
    expect(derivePayoutState({ job })).toBe('earned');
    expect(derivePayoutState({ job: { ...job, payout_status: 'failed' } })).toBe('failed');
    expect(derivePayoutState({ job, offlineConfirmed: true })).toBe('paid');
  });
  test('rail derives from settlement records', () => {
    expect(deriveRail({ job, creditPayments: [{ status: 'captured' }] })).toBe('credit');
    expect(deriveRail({ job, payments: [{ status: 'captured' }] })).toBe('stripe');
    expect(deriveRail({ job: { payment_rail: 'offline' } })).toBe('offline');
  });
  test('SQL derivation reads both settlement tables', () => {
    const sql = derivedPayoutStatusSql('j');
    expect(sql).toMatch(/job_credit_payments/);
    expect(sql).toMatch(/status = 'captured'/);
    expect(sql).toMatch(/offline_payment_confirmations/);
  });
  test('markJobPayoutPaid writes paid without overwriting terminal failures', async () => {
    const client = { query: jest.fn().mockResolvedValue({ rows: [] }) };
    await markJobPayoutPaid(client, JOB);
    expect(client.query.mock.calls[0][0]).toMatch(/payout_status = 'paid'/);
    expect(client.query.mock.calls[0][0]).toMatch(/NOT IN \('paid', 'failed', 'reversed', 'cancelled'\)/);
  });
  test('getPayoutBalances derives instead of counting not_ready as earned', async () => {
    mockQuery.mockResolvedValueOnce({ rows: [{ earned_cents: 0, job_pending_cents: 0, paid_cents: 20000, requested_cents: 0, available_cents: 0, currency_code: 'EUR' }] });
    const balances = await mainAppContracts.getPayoutBalances(HELPER);
    expect(balances.available_cents).toBe(0);
    const sql = mockQuery.mock.calls[0][0];
    expect(sql).toMatch(/job_credit_payments/);
    expect(sql).not.toMatch(/payout_status IN \('earned', 'not_ready'\)/);
    expect(sql).not.toMatch(/'USD'/);
  });
  // G4R2-B1: guarded creation runs BEGIN, advisory lock, user row lock,
  // then the per-currency balance read inside the transaction.
  function queueGuardedBalances(row) {
    mockQuery
      .mockResolvedValueOnce({ rows: [] }) // BEGIN
      .mockResolvedValueOnce({ rows: [] }) // advisory lock
      .mockResolvedValueOnce({ rows: [{ id: HELPER }] }) // user FOR UPDATE
      .mockResolvedValueOnce({ rows: row ? [row] : [] }) // balances
      .mockResolvedValueOnce({ rows: [] }); // ROLLBACK / COMMIT
  }
  test('payout request against settled earnings fails closed with settled amount', async () => {
    queueGuardedBalances({ earned_cents: 0, job_pending_cents: 0, paid_cents: 20000, requested_cents: 0, available_cents: 0, currency_code: 'EUR' });
    const res = mockResponse(); const next = jest.fn();
    await ctrl.requestPayout({ user: { id: HELPER }, body: { amountCents: 12500, payoutMethod: 'bank_transfer' } }, res, next);
    expect(res.status).toHaveBeenCalledWith(409);
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({
      error: expect.objectContaining({ code: 'insufficient_withdrawable_balance', settledCents: 20000 }),
    }));
    expect(mockQuery.mock.calls.some(([sql]) => /INSERT INTO main_app_payout_requests/.test(sql))).toBe(false);
    expect(next).not.toHaveBeenCalled();
  });
  test('payout request never invents a USD currency', async () => {
    queueGuardedBalances({ earned_cents: 20000, job_pending_cents: 0, paid_cents: 0, requested_cents: 0, available_cents: 20000, currency_code: null });
    const res = mockResponse(); const next = jest.fn();
    await ctrl.requestPayout({ user: { id: HELPER }, body: { amountCents: 12500, payoutMethod: 'bank_transfer' } }, res, next);
    expect(res.status).toHaveBeenCalledWith(409);
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({
      error: expect.objectContaining({ code: 'payout_currency_unknown' }),
    }));
    expect(mockQuery.mock.calls.some(([sql]) => /INSERT INTO main_app_payout_requests/.test(sql))).toBe(false);
  });
});

describe('G4R-B5 helper earnings currency and rail', () => {
  function fakeDb(responses) {
    const queries = [];
    return {
      queries,
      connect: async () => ({
        query: async (sql, params) => { queries.push(sql); return responses.shift() || { rows: [] }; },
        release: () => {},
      }),
    };
  }
  test('currency is the helper earning currency, jobs carry rail and derived status', async () => {
    const db = fakeDb([
      { rows: [] }, // BEGIN
      { rows: [{ currency_code: 'EUR', jobs: 3 }, { currency_code: 'USD', jobs: 1 }] },
      { rows: [{ count: 3, unpriced: 0, lifetime: 30000, week: 0, month: 0, available: 0, pending: 0, paid: 30000 }] },
      { rows: [{ id: JOB, title: 'Fix sink', completed_at: null, amount_cents: 10000, currency_code: 'EUR', payout_status: 'paid', rail: 'credit' }] },
      { rows: [] }, { rows: [] }, { rows: [] }, // weekly, monthly, COMMIT
    ]);
    const out = await helperEarnings(db, HELPER, {});
    expect(out.summary.currencyCode).toBe('EUR');
    expect(out.summary.paidCents).toBe(30000);
    expect(out.summary.availableCents).toBe(0);
    expect(out.jobs[0]).toEqual(expect.objectContaining({ payoutStatus: 'paid', rail: 'credit' }));
    expect(db.queries.join('\n')).toMatch(/job_credit_payments/);
  });
  test('no completed jobs falls back to stored preference, not USD literal', async () => {
    const db = fakeDb([
      { rows: [] }, { rows: [] },
      { rows: [{ currency_code: 'HTG' }] },
      { rows: [{ count: 0, unpriced: 0, lifetime: 0, week: 0, month: 0, available: 0, pending: 0, paid: 0 }] },
      { rows: [] }, { rows: [] }, { rows: [] }, { rows: [] },
    ]);
    const out = await helperEarnings(db, HELPER, {});
    expect(out.summary.currencyCode).toBe('HTG');
  });
  test('per-job breakdown includes Credit payments, rail, derived paid status', async () => {
    mockQuery
      .mockResolvedValueOnce({ rows: [{ id: JOB, title: 'Fix sink', status: 'completed', payout_status: 'not_ready', currency_code: 'EUR', payment_rail: 'credit', settlement_currency: 'EUR', job_value_cents: 10000, final_price_cents: 10000, platform_fee_cents: 1000, broker_fee_cents: 0, helper_payout_cents: 9000, completed_at: null }] })
      .mockResolvedValueOnce({ rows: [] }) // fiat payments
      .mockResolvedValueOnce({ rows: [{ id: 7, amount_minor: 10000, settlement_amount_minor: 10000, platform_fee_minor: 1000, currency: 'EUR', settlement_currency: 'EUR', status: 'captured', captured_at: null, released_at: null }] })
      .mockResolvedValueOnce({ rows: [] }) // offline
      .mockResolvedValueOnce({ rows: [] }); // change orders
    const out = await jobEarnings(HELPER, JOB);
    expect(out.rail).toBe('credit');
    expect(out.currencyCode).toBe('EUR');
    expect(out.job.payoutStatus).toBe('paid');
    expect(out.payments).toEqual([expect.objectContaining({ rail: 'credit', helperPayoutCents: 9000, status: 'captured' })]);
  });
});

describe('G4R-B2 no-show arrival guard and money disposition', () => {
  const baseJob = {
    id: JOB, client_id: CLIENT, assigned_helper_id: HELPER, status: 'accepted',
    arrived_at: null, attendance_confirmed_at: null, metadata: {},
  };
  function routeQueries({ job = baseJob, livePayments = [], creditRow = null, offline = null }) {
    mockQuery.mockImplementation(async (sql) => {
      if (/FROM jobs/.test(sql) && /FOR UPDATE/.test(sql)) return { rows: [job] };
      if (/FROM payments WHERE job_id/.test(sql)) return { rows: livePayments };
      if (/FROM job_credit_payments/.test(sql)) return { rows: creditRow ? [creditRow] : [] };
      if (/FROM offline_payment_confirmations/.test(sql)) return { rows: offline ? [offline] : [] };
      if (/UPDATE jobs SET status = 'no_show'/.test(sql)) return { rows: [{ ...job, status: 'no_show' }] };
      return { rows: [] };
    });
  }
  const startGuard = async () => ({ startAt: new Date(Date.now() - 3600e3), nowAt: new Date() });

  test('customer cannot no-show an arrived helper', () => {
    expect(() => assertNoArrivalRecorded({ ...baseJob, arrived_at: new Date() }, CLIENT))
      .toThrow(expect.objectContaining({ code: 'no_show_arrival_recorded', statusCode: 409 }));
    expect(() => assertNoArrivalRecorded({ ...baseJob, attendance_confirmed_at: new Date() }, CLIENT))
      .toThrow(expect.objectContaining({ code: 'no_show_arrival_recorded' }));
    // The arrived helper reporting a customer no-show stays allowed.
    expect(() => assertNoArrivalRecorded({ ...baseJob, arrived_at: new Date() }, HELPER)).not.toThrow();
  });
  test('arrived helper no-show is refused before any money moves', async () => {
    routeQueries({ job: { ...baseJob, arrived_at: new Date() }, creditRow: { id: 7, status: 'held' } });
    await expect(markNoShow({ jobId: JOB, reporterId: CLIENT, reason: 'no show', startGuard }))
      .rejects.toEqual(expect.objectContaining({ code: 'no_show_arrival_recorded' }));
    expect(creditRail.releasePayment).not.toHaveBeenCalled();
  });
  test('held Credit is released in the no-show flow', async () => {
    routeQueries({ creditRow: { id: 7, status: 'held' } });
    const out = await markNoShow({ jobId: JOB, reporterId: CLIENT, reason: 'no show', startGuard });
    expect(out.status).toBe('no_show');
    expect(creditRail.releasePayment).toHaveBeenCalledWith(expect.anything(),
      expect.objectContaining({ reason: 'job_no_show' }));
  });
  test('authorized Stripe platform hold is refunded with the canonical release idempotency key', async () => {
    routeQueries({ livePayments: [{ id: 9, charge_model: 'platform_hold', status: 'authorized', stripe_payment_intent_id: 'pi_1' }] });
    const out = await markNoShow({ jobId: JOB, reporterId: HELPER, reason: 'customer absent', startGuard });
    expect(out.status).toBe('no_show');
    // Fix7: one canonical release key for every path that releases a
    // job payment hold (hand-back, no-show, rail switch, cancel,
    // sweep). Per-path keys let a replay under a different key
    // refund twice past Stripe's idempotency horizon.
    expect(chargeModel.releaseIntent).toHaveBeenCalledWith(expect.anything(),
      expect.objectContaining({ intentId: 'pi_1', idempotencyKey: 'payment-hold-release:9' }));
  });
  test('captured money refuses the no-show instead of stranding', async () => {
    routeQueries({ creditRow: { id: 7, status: 'captured' } });
    await expect(markNoShow({ jobId: JOB, reporterId: CLIENT, reason: 'no show', startGuard }))
      .rejects.toEqual(expect.objectContaining({ code: 'no_show_money_attached', statusCode: 409 }));
    expect(creditRail.releasePayment).not.toHaveBeenCalled();
  });
  test('live non-hold payment refuses the no-show', async () => {
    routeQueries({ livePayments: [{ id: 9, charge_model: 'direct', status: 'captured', stripe_payment_intent_id: 'pi_1' }] });
    await expect(markNoShow({ jobId: JOB, reporterId: CLIENT, reason: 'no show', startGuard }))
      .rejects.toEqual(expect.objectContaining({ code: 'no_show_money_attached' }));
  });
});
