'use strict';
// G4R2-B1/B2/B5 + G4-10 regression tests (mock/unit only; no shared DB).
const { mockQuery, resetMocks } = require('./setup');

const mockStripe = {
  paymentIntents: { retrieve: jest.fn(), capture: jest.fn() },
  transfers: { create: jest.fn() },
  refunds: { create: jest.fn() },
};
jest.mock('stripe', () => jest.fn(() => mockStripe));
jest.mock('../services/auditService', () => ({ logAdminAction: jest.fn().mockResolvedValue(undefined) }));

const {
  derivePayoutAmounts, derivePayoutState, applyTransferReversed,
  payoutDerivationJoinSql,
} = require('../services/jobPayoutState');
const { helperEarnings } = require('../analytics/helperEarnings');
const mainAppContracts = require('../models/mainAppContractsModel');
const ctrl = require('../controllers/mainAppController');
const { settlePlatformHold } = require('../services/paymentCaptureService');

const HELPER = '00000000-0000-4000-8000-000000000999';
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
});

describe('G4R2-B2 amount/refund-aware derivation', () => {
  const job = { status: 'completed', payout_status: 'not_ready', helper_payout_cents: 9000 };

  test('partial capture settles only the captured share; residual stays earned', () => {
    const out = derivePayoutAmounts({
      job,
      payments: [{ status: 'captured', charge_model: 'direct', amount: 100, helper_payout: 90, capture_amount_cents: 5000 }],
    });
    expect(out).toMatchObject({ status: 'earned', paidCents: 4500, earnedCents: 4500, pendingCents: 0 });
  });

  test('partial capture with the rest in flight keeps the residual pending', () => {
    const out = derivePayoutAmounts({
      job,
      payments: [
        { status: 'captured', charge_model: 'direct', amount: 100, helper_payout: 90, capture_amount_cents: 5000 },
        { status: 'authorized', charge_model: 'platform_hold', amount: 50, helper_payout: 45 },
      ],
    });
    expect(out.status).toBe('pending');
    expect(out.paidCents).toBe(4500);
    expect(out.earnedCents).toBe(0);
    expect(out.pendingCents).toBe(4500);
  });

  test('full refund after capture derives reversed, never paid or earned', () => {
    const out = derivePayoutAmounts({
      job: { ...job, payout_status: 'paid' },
      payments: [{ status: 'refunded', charge_model: 'direct', amount: 100, helper_payout: 90, refunded_amount: 100 }],
    });
    expect(out).toMatchObject({ status: 'reversed', paidCents: 0, earnedCents: 0, refundedCents: 9000 });
  });

  test('webhook-only fully refunded settlement does not become withdrawable again', () => {
    const out = derivePayoutAmounts({
      job,
      payments: [{ status: 'refunded', charge_model: 'platform_hold', payment_hold_status: 'refunded', amount: 100, helper_payout: 90, refunded_amount: 100 }],
    });
    expect(out.status).toBe('reversed');
    expect(out.earnedCents).toBe(0);
  });

  test('partial refund reduces paid; the refunded share is not re-earned', () => {
    const out = derivePayoutAmounts({
      job,
      payments: [{ status: 'captured', charge_model: 'direct', amount: 100, helper_payout: 90, refunded_amount: 20 }],
    });
    expect(out).toMatchObject({ status: 'paid', paidCents: 7200, earnedCents: 0, refundedCents: 1800 });
  });

  test('lost chargeback after capture derives reversed', () => {
    const out = derivePayoutAmounts({
      job: { ...job, payout_status: 'paid' },
      payments: [{ status: 'disputed', dispute_status: 'lost', charge_model: 'direct', amount: 100, helper_payout: 90 }],
    });
    expect(out).toMatchObject({ status: 'reversed', paidCents: 0, earnedCents: 0 });
  });

  test('terminal stored failure precedes a settled rail record (G4-10)', () => {
    expect(derivePayoutState({
      job: { ...job, payout_status: 'failed' },
      creditPayments: [{ status: 'captured', settlement_amount_minor: 10000, platform_fee_minor: 1000 }],
    })).toBe('failed');
    const out = derivePayoutAmounts({
      job: { ...job, payout_status: 'reversed' },
      payments: [{ status: 'captured', charge_model: 'direct', amount: 100, helper_payout: 90 }],
    });
    expect(out).toMatchObject({ status: 'reversed', paidCents: 0, earnedCents: 0 });
  });

  test('NULL charge_model legacy capture fails closed to pending', () => {
    expect(derivePayoutState({
      job,
      payments: [{ status: 'captured', charge_model: null, payment_hold_status: 'released', amount: 100, helper_payout: 90 }],
    })).toBe('pending');
    expect(derivePayoutState({
      job,
      payments: [{ status: 'captured', charge_model: null, stripe_transfer_id: 'tr_1', amount: 100, helper_payout: 90 }],
    })).toBe('paid');
  });

  test('reversed transfer share reduces paid and can derive reversed', () => {
    const out = derivePayoutAmounts({
      job: { ...job, payout_status: 'reversed' },
      payments: [{
        status: 'captured', charge_model: 'platform_hold', payment_hold_status: 'reversed',
        stripe_transfer_id: 'tr_1', amount: 100, helper_payout: 90,
        metadata: { transferReversedCents: 9000 },
      }],
    });
    expect(out).toMatchObject({ status: 'reversed', paidCents: 0, earnedCents: 0 });
  });

  test('Credit capture below target leaves the residual earned', () => {
    const out = derivePayoutAmounts({
      job,
      creditPayments: [{ status: 'captured', settlement_amount_minor: 5000, platform_fee_minor: 500 }],
    });
    expect(out).toMatchObject({ status: 'earned', paidCents: 4500, earnedCents: 4500 });
  });

  test('SQL derivation carries terminal precedence and refund evidence', () => {
    const sql = payoutDerivationJoinSql('j', 'pd');
    expect(sql).toMatch(/refunded_amount/);
    expect(sql).toMatch(/dispute_status/);
    expect(sql).toMatch(/transferReversedCents/);
    expect(sql).not.toMatch(/COALESCE\(p\.charge_model, 'direct'\)/);
    expect(sql).toMatch(/stripe_transfer_id IS NOT NULL/);
  });

  test('applyTransferReversed records full reversal and marks the job', async () => {
    const client = {
      query: jest.fn()
        .mockResolvedValueOnce({ rows: [{ id: 9, job_id: JOB }] })
        .mockResolvedValueOnce({ rows: [] }),
    };
    const handled = await applyTransferReversed(client,
      { id: 'tr_1', amount: 9000, amount_reversed: 9000, reversed: true });
    expect(handled).toBe(true);
    expect(client.query.mock.calls[0][0]).toMatch(/payment_hold_status/);
    expect(client.query.mock.calls[0][1]).toEqual(['tr_1', true, 9000]);
    expect(client.query.mock.calls[1][0]).toMatch(/payout_status = 'reversed'/);
  });

  test('applyTransferReversed ignores transfers with no job payment', async () => {
    const client = { query: jest.fn().mockResolvedValue({ rows: [] }) };
    await expect(applyTransferReversed(client,
      { id: 'tr_x', amount: 100, amount_reversed: 100, reversed: true }))
      .resolves.toBe(false);
    expect(client.query).toHaveBeenCalledTimes(1);
  });
});

describe('G4R2-B2 platform-hold writer guard', () => {
  function fakeClient(updateRowCount, freshRow = null) {
    return {
      query: jest.fn(async (sql) => {
        if (/connect_accounts/.test(sql)) return { rows: [{ payouts_enabled: true }] };
        if (/SELECT \* FROM payments WHERE id = \$1 FOR UPDATE/.test(sql)) {
          return { rows: [freshRow || { ...paymentRow, status: 'authorized' }], rowCount: 1 };
        }
        if (/UPDATE payments/.test(sql)) return { rows: [], rowCount: updateRowCount };
        return { rows: [], rowCount: 0 };
      }),
    };
  }
  const paymentRow = {
    id: 9, job_id: JOB, amount: 100, currency: 'USD',
    charge_model: 'platform_hold', destination_account_id: 'acct_1',
    stripe_payment_intent_id: 'pi_1', capture_amount_cents: null,
    metadata: { platform_fee_cents: 1000 },
  };

  test('net<=0 hold with no transfer does not mark the job paid', async () => {
    mockStripe.paymentIntents.retrieve.mockResolvedValue({
      id: 'pi_1', status: 'succeeded', amount_received: 1000, amount: 1000,
      currency: 'usd', latest_charge: 'ch_1', metadata: {},
    });
    const client = fakeClient(1,
      { ...paymentRow, status: 'authorized', amount: 10, metadata: { platform_fee_cents: 1000 } });
    const out = await settlePlatformHold(client,
      { ...paymentRow, amount: 10, metadata: { platform_fee_cents: 1000 } });
    expect(out.transferId).toBeNull();
    expect(mockStripe.transfers.create).not.toHaveBeenCalled();
    expect(client.query.mock.calls.some(([sql]) => /UPDATE jobs SET payout_status = 'paid'/.test(sql))).toBe(false);
  });

  test('0-row guarded update fails loud and does not mark the job paid even with a transfer', async () => {
    mockStripe.paymentIntents.retrieve.mockResolvedValue({
      id: 'pi_1', status: 'succeeded', amount_received: 10000, amount: 10000,
      currency: 'usd', latest_charge: 'ch_1', metadata: {},
    });
    mockStripe.transfers.create.mockResolvedValue({ id: 'tr_1' });
    const client = fakeClient(0);
    // Fix round 8: the row was locked and authorized, so a
    // 0-row transition is a state move that must surface as a
    // 409 for reconciliation, never a settle success.
    await expect(settlePlatformHold(client, paymentRow))
      .rejects.toMatchObject({ code: 'payment_hold_state_invalid', statusCode: 409 });
    expect(mockStripe.transfers.create).toHaveBeenCalled();
    expect(client.query.mock.calls.some(([sql]) => /UPDATE jobs SET payout_status = 'paid'/.test(sql))).toBe(false);
  });

  test('matched full settle with transfer marks the job paid', async () => {
    mockStripe.paymentIntents.retrieve.mockResolvedValue({
      id: 'pi_1', status: 'succeeded', amount_received: 10000, amount: 10000,
      currency: 'usd', latest_charge: 'ch_1', metadata: {},
    });
    mockStripe.transfers.create.mockResolvedValue({ id: 'tr_1' });
    const client = fakeClient(1);
    await settlePlatformHold(client, paymentRow);
    expect(client.query.mock.calls.some(([sql]) => /UPDATE jobs SET payout_status = 'paid'/.test(sql))).toBe(true);
  });
});

describe('G4R2-B1 guarded payout request creation', () => {
  function queueTx(balanceRows, insertRow) {
    mockQuery
      .mockResolvedValueOnce({ rows: [] }) // BEGIN
      .mockResolvedValueOnce({ rows: [] }) // advisory lock
      .mockResolvedValueOnce({ rows: [{ id: HELPER }] }) // user FOR UPDATE
      .mockResolvedValueOnce({ rows: balanceRows })
      .mockResolvedValueOnce({ rows: insertRow ? [insertRow] : [] })
      .mockResolvedValueOnce({ rows: [] }); // COMMIT/ROLLBACK
  }
  const eur = { earned_cents: 20000, job_pending_cents: 0, paid_cents: 0, requested_cents: 0, available_cents: 20000, currency_code: 'EUR' };
  const htg = { earned_cents: 50000, job_pending_cents: 0, paid_cents: 0, requested_cents: 0, available_cents: 50000, currency_code: 'HTG' };

  test('balances are per-currency, never summed under MAX(currency_code)', async () => {
    mockQuery.mockResolvedValueOnce({ rows: [eur, htg] });
    const balances = await mainAppContracts.getPayoutBalances(HELPER);
    const sql = mockQuery.mock.calls[0][0];
    expect(sql).toMatch(/GROUP BY pd\.currency_code/);
    expect(sql).not.toMatch(/MAX\(j\.currency_code\)/);
    expect(balances.currencies).toHaveLength(2);
    expect(balances.currency_code).toBe('EUR');
    expect(balances.available_cents).toBe(20000);
  });

  test('request currency the helper never earned in is refused, no conversion', async () => {
    queueTx([eur, htg]);
    const res = mockResponse(); const next = jest.fn();
    await ctrl.requestPayout(
      { user: { id: HELPER }, body: { amountCents: 12500, currencyCode: 'USD', payoutMethod: 'bank_transfer' }, get: () => null },
      res, next);
    expect(res.status).toHaveBeenCalledWith(409);
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({
      error: expect.objectContaining({ code: 'payout_currency_mismatch' }),
    }));
    expect(mockQuery.mock.calls.some(([sql]) => /INSERT INTO main_app_payout_requests/.test(sql))).toBe(false);
    expect(next).not.toHaveBeenCalled();
  });

  test('omitted currency with two available currencies requires a choice', async () => {
    queueTx([eur, htg]);
    const res = mockResponse(); const next = jest.fn();
    await ctrl.requestPayout(
      { user: { id: HELPER }, body: { amountCents: 12500, payoutMethod: 'bank_transfer' }, get: () => null },
      res, next);
    expect(res.status).toHaveBeenCalledWith(409);
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({
      error: expect.objectContaining({ code: 'payout_currency_required' }),
    }));
    expect(next).not.toHaveBeenCalled();
  });

  test('amount is checked against its own currency only', async () => {
    queueTx([eur, htg]);
    const res = mockResponse(); const next = jest.fn();
    await ctrl.requestPayout(
      { user: { id: HELPER }, body: { amountCents: 30000, currencyCode: 'EUR', payoutMethod: 'bank_transfer' }, get: () => null },
      res, next);
    expect(res.status).toHaveBeenCalledWith(409);
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({
      error: expect.objectContaining({
        code: 'insufficient_withdrawable_balance', availableCents: 20000, currencyCode: 'EUR',
      }),
    }));
    expect(next).not.toHaveBeenCalled();
  });

  test('idempotency key replays the original request without a second insert', async () => {
    const existing = {
      id: 55, amount_cents: 12500, currency_code: 'EUR', payout_method: 'bank_transfer',
      status: 'pending', note: null, requested_at: new Date(), processed_at: null,
      cancelled_at: null, idempotency_key: 'key-1',
    };
    mockQuery
      .mockResolvedValueOnce({ rows: [] }) // BEGIN
      .mockResolvedValueOnce({ rows: [] }) // advisory lock
      .mockResolvedValueOnce({ rows: [{ id: HELPER }] })
      .mockResolvedValueOnce({ rows: [existing] }) // idempotency lookup
      .mockResolvedValueOnce({ rows: [] }); // COMMIT
    const res = mockResponse(); const next = jest.fn();
    await ctrl.requestPayout(
      { user: { id: HELPER }, body: { amountCents: 12500, currencyCode: 'EUR', payoutMethod: 'bank_transfer' }, get: () => 'key-1' },
      res, next);
    expect(res.status).toHaveBeenCalledWith(202);
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({
      replayed: true,
      request: expect.objectContaining({ id: '55', idempotencyKey: 'key-1' }),
    }));
    expect(mockQuery.mock.calls.some(([sql]) => /INSERT INTO main_app_payout_requests/.test(sql))).toBe(false);
    expect(next).not.toHaveBeenCalled();
  });
});

describe('G4R2-B5 aggregate earnings agreement', () => {
  function fakeDb(responses) {
    const queries = [];
    return {
      queries,
      connect: async () => ({
        query: async (sql, params) => { queries.push({ sql, params }); return responses.shift() || { rows: [] }; },
        release: () => {},
      }),
    };
  }

  test('settlement-currency scope, requests subtracted, terminal excluded from lifetime', async () => {
    const db = fakeDb([
      { rows: [] }, // BEGIN
      { rows: [{ currency_code: 'EUR', jobs: 2 }] },
      { rows: [{ count: 2, unpriced: 0, lifetime: 18000, week: 0, month: 0, available: 4000, pending: 5000, paid: 9000, requested: 5000 }] },
      { rows: [{ id: JOB, title: 'Fix sink', completed_at: null, amount_cents: 9000, currency_code: 'EUR', payout_status: 'earned', rail: 'credit', paid_cents: 0, pending_cents: 0, earned_cents: 9000, refunded_cents: 0 }] },
      { rows: [] }, { rows: [] }, { rows: [] }, // weekly, monthly, COMMIT
    ]);
    const out = await helperEarnings(db, HELPER, {});
    expect(out.summary).toMatchObject({
      currencyCode: 'EUR', availableCents: 4000, pendingCents: 5000,
      paidCents: 9000, requestedCents: 5000,
    });
    expect(out.jobs[0]).toMatchObject({ payoutStatus: 'earned', rail: 'credit', earnedCents: 9000 });
    const allSql = db.queries.map((q) => q.sql).join('\n');
    expect(allSql).toMatch(/settlement_currency/);
    expect(allSql).toMatch(/IS NOT DISTINCT FROM \$2/);
    expect(allSql).toMatch(/main_app_payout_requests/);
    expect(allSql).toMatch(/pd\.status NOT IN \('failed', 'reversed', 'cancelled'\)/);
    expect(allSql).not.toMatch(/UPPER\(j\.currency_code\)=\$2/);
  });

  test('null-currency Credit account stays visible instead of falling to a preference', async () => {
    const db = fakeDb([
      { rows: [] }, // BEGIN
      { rows: [{ currency_code: null, jobs: 1 }] },
      { rows: [{ count: 1, unpriced: 0, lifetime: 9000, week: 0, month: 0, available: 9000, pending: 0, paid: 0, requested: 0 }] },
      { rows: [{ id: JOB, title: 'Fix sink', completed_at: null, amount_cents: 9000, currency_code: null, payout_status: 'earned', rail: 'credit', paid_cents: 0, pending_cents: 0, earned_cents: 9000, refunded_cents: 0 }] },
      { rows: [] }, { rows: [] }, { rows: [] },
    ]);
    const out = await helperEarnings(db, HELPER, {});
    expect(out.summary.currencyCode).toBeNull();
    expect(out.summary.availableCents).toBe(9000);
    expect(out.jobs).toHaveLength(1);
    // No preferred-currency lookup: the null account is the scope.
    expect(db.queries.some((q) => /preferred_currency/.test(q.sql))).toBe(false);
    expect(db.queries[2].params).toEqual([HELPER, null]);
  });
});
