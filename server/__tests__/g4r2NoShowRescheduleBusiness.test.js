'use strict';
// G4R2-B3/B4/B6 + G4-4 regression tests (mock/unit only; no shared DB).
const { mockQuery, resetMocks } = require('./setup');

jest.mock('../services/paymentRails/creditRail', () => ({
  releasePayment: jest.fn().mockResolvedValue({ released: true }),
}));
jest.mock('../services/jobChangeOrderFinance', () => ({
  releaseCollateralHold: jest.fn().mockResolvedValue(undefined),
}));
jest.mock('../services/stripeChargeModel', () => ({
  releaseIntent: jest.fn().mockResolvedValue(true),
}));

const chargeModel = require('../services/stripeChargeModel');
const { markNoShow, confirmNoShowReport } = require('../services/jobNoShowService');
const availability = require('../services/helperAvailabilityService');
const { checkBusinessSlotFree, validateBookingSlot } = require('../services/bookingRequestLifecycle');

const HELPER = '00000000-0000-4000-8000-000000000999';
const CLIENT = '00000000-0000-4000-8000-000000000111';
const JOB = '00000000-0000-4000-8000-000000000222';
const REPORT = '00000000-0000-4000-8000-000000000333';
const baseJob = {
  id: JOB, client_id: CLIENT, assigned_helper_id: HELPER, status: 'accepted',
  arrived_at: null, attendance_confirmed_at: null, metadata: {},
};
const pastGuard = async () => ({ startAt: new Date(Date.now() - 3600e3), nowAt: new Date() });

function routeQueries({ job = baseJob, livePayments = [], report = null } = {}) {
  const calls = [];
  mockQuery.mockImplementation(async (sql, params) => {
    calls.push({ sql, params });
    if (/FROM job_no_show_reports/.test(sql) && /SELECT/.test(sql)) {
      // Joined row carries the job parties for the membership check.
      return { rows: report ? [{ client_id: CLIENT, assigned_helper_id: HELPER, ...report }] : [] };
    }
    if (/INSERT INTO job_no_show_reports/.test(sql)) {
      return { rows: [{ id: REPORT, job_id: JOB, reporter_id: params[1], subject_id: params[2], reason: params[3], status: 'pending' }] };
    }
    if (/FROM jobs/.test(sql) && /FOR UPDATE/.test(sql)) return { rows: [job] };
    if (/FROM payments WHERE job_id/.test(sql)) return { rows: livePayments };
    if (/FROM job_credit_payments/.test(sql)) return { rows: [] };
    if (/FROM offline_payment_confirmations/.test(sql)) return { rows: [] };
    if (/UPDATE jobs SET status = 'no_show'/.test(sql)) {
      return { rows: [{ ...job, status: 'no_show', no_show_by: params[1], no_show_subject_id: params[3] }] };
    }
    if (/UPDATE payments/.test(sql)) return { rows: [], rowCount: 1 };
    return { rows: [] };
  });
  return calls;
}

beforeEach(() => {
  resetMocks();
  jest.clearAllMocks();
  chargeModel.releaseIntent.mockResolvedValue(true);
});

describe('G4R2-B3 no-show authorized direct/destination release', () => {
  test('direct authorized hold is canceled via releaseIntent on the helper account, row canceled', async () => {
    const calls = routeQueries({
      livePayments: [{ id: 9, charge_model: 'direct', status: 'authorized', stripe_payment_intent_id: 'pi_1', stripe_account_id: 'acct_1' }],
    });
    const out = await markNoShow({ jobId: JOB, reporterId: CLIENT, reason: 'absent', startGuard: pastGuard });
    expect(out.status).toBe('no_show');
    expect(out.no_show_subject_id).toBe(HELPER);
    // Fix7: canonical release key shared by every hold-release path
    // (see jobBonusNet.canonicalReleaseKey), not a no-show-specific
    // key, so cross-path replays cannot double-release.
    expect(chargeModel.releaseIntent).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
      intentId: 'pi_1', model: 'direct', stripeAccount: 'acct_1',
      idempotencyKey: 'payment-hold-release:9',
    }));
    const payUpdate = calls.find((c) => /UPDATE payments/.test(c.sql) && /payment_hold_status/.test(c.sql));
    expect(payUpdate.params[1]).toBe('canceled');
  });

  test('destination authorized hold is canceled without a Stripe-Account header', async () => {
    routeQueries({
      livePayments: [{ id: 10, charge_model: 'destination', status: 'authorized', stripe_payment_intent_id: 'pi_2', stripe_account_id: null }],
    });
    const out = await markNoShow({ jobId: JOB, reporterId: HELPER, reason: 'absent', startGuard: pastGuard });
    expect(out.no_show_subject_id).toBe(CLIENT);
    expect(chargeModel.releaseIntent).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
      intentId: 'pi_2', model: 'destination', stripeAccount: undefined,
    }));
  });

  test('direct authorized hold without the connected account refuses fail-closed', async () => {
    routeQueries({
      livePayments: [{ id: 11, charge_model: 'direct', status: 'authorized', stripe_payment_intent_id: 'pi_3', stripe_account_id: null }],
    });
    await expect(markNoShow({ jobId: JOB, reporterId: CLIENT, reason: 'absent', startGuard: pastGuard }))
      .rejects.toMatchObject({ code: 'no_show_money_attached', statusCode: 409 });
    expect(chargeModel.releaseIntent).not.toHaveBeenCalled();
  });

  test('captured direct payment still refuses', async () => {
    routeQueries({
      livePayments: [{ id: 12, charge_model: 'direct', status: 'captured', stripe_payment_intent_id: 'pi_4', stripe_account_id: 'acct_1' }],
    });
    await expect(markNoShow({ jobId: JOB, reporterId: CLIENT, reason: 'absent', startGuard: pastGuard }))
      .rejects.toMatchObject({ code: 'no_show_money_attached' });
    expect(chargeModel.releaseIntent).not.toHaveBeenCalled();
  });

  test('a release that does not happen refuses instead of closing over a live hold', async () => {
    routeQueries({
      livePayments: [{ id: 13, charge_model: 'destination', status: 'authorized', stripe_payment_intent_id: 'pi_5', stripe_account_id: null }],
    });
    chargeModel.releaseIntent.mockResolvedValue(false);
    await expect(markNoShow({ jobId: JOB, reporterId: CLIENT, reason: 'absent', startGuard: pastGuard }))
      .rejects.toMatchObject({ code: 'no_show_money_attached' });
  });

  test('15-minute grace: no-show 5 minutes after start refuses, nothing released', async () => {
    routeQueries({
      livePayments: [{ id: 14, charge_model: 'platform_hold', status: 'authorized', stripe_payment_intent_id: 'pi_6', stripe_account_id: null }],
    });
    const guard = async () => ({ startAt: new Date(Date.now() - 5 * 60e3), nowAt: new Date() });
    await expect(markNoShow({ jobId: JOB, reporterId: CLIENT, reason: 'absent', startGuard: guard }))
      .rejects.toMatchObject({ code: 'no_show_too_early', statusCode: 409 });
    expect(chargeModel.releaseIntent).not.toHaveBeenCalled();
  });

  test('arrival between phases reconciles the refunded row instead of leaving it authorized', async () => {
    const job = { ...baseJob };
    const calls = routeQueries({
      job,
      livePayments: [{ id: 15, charge_model: 'platform_hold', status: 'authorized', stripe_payment_intent_id: 'pi_7', stripe_account_id: null }],
    });
    chargeModel.releaseIntent.mockImplementation(async () => {
      job.arrived_at = new Date(); // helper arrives after the refund
      return true;
    });
    await expect(markNoShow({ jobId: JOB, reporterId: CLIENT, reason: 'absent', startGuard: pastGuard }))
      .rejects.toMatchObject({ code: 'no_show_arrival_recorded' });
    const reconcile = calls.filter((c) => /UPDATE payments/.test(c.sql) && /status = 'authorized'/.test(c.sql));
    expect(reconcile.length).toBeGreaterThan(0);
    expect(reconcile[reconcile.length - 1].params).toEqual([15, 'refunded']);
    expect(calls.some((c) => /UPDATE jobs SET status = 'no_show'/.test(c.sql))).toBe(false);
  });
});

describe('G4R2-B6 no-show subject distinct from reporter', () => {
  test('self-report files a pending report and closes nothing', async () => {
    const calls = routeQueries({});
    const out = await markNoShow({
      jobId: JOB, reporterId: HELPER, subjectId: HELPER, reason: 'car broke down', startGuard: pastGuard,
    });
    expect(out).toMatchObject({ pending: true, status: 'no_show_pending_confirmation', subject_id: HELPER });
    expect(calls.some((c) => /UPDATE jobs SET status = 'no_show'/.test(c.sql))).toBe(false);
    expect(chargeModel.releaseIntent).not.toHaveBeenCalled();
  });

  test('reporter cannot confirm their own self-report; the other party can', async () => {
    const report = { id: REPORT, job_id: JOB, reporter_id: HELPER, subject_id: HELPER, reason: 'car broke down', status: 'pending' };
    routeQueries({ report });
    await expect(confirmNoShowReport({ jobId: JOB, confirmerId: HELPER, startGuard: pastGuard }))
      .rejects.toMatchObject({ code: 'no_show_self_confirm_forbidden', statusCode: 403 });
    const out = await confirmNoShowReport({ jobId: JOB, confirmerId: CLIENT, startGuard: pastGuard });
    expect(out.status).toBe('no_show');
    expect(out.no_show_by).toBe(HELPER);
    expect(out.no_show_subject_id).toBe(HELPER);
  });

  test('other party can reject a pending self-report, job untouched', async () => {
    const report = { id: REPORT, job_id: JOB, reporter_id: CLIENT, subject_id: CLIENT, reason: 'forgot', status: 'pending' };
    const calls = routeQueries({ report });
    mockQuery.mockImplementation(async (sql, params) => {
      calls.push({ sql, params });
      if (/FROM job_no_show_reports/.test(sql) && /SELECT/.test(sql)) return { rows: [{ client_id: CLIENT, assigned_helper_id: HELPER, ...report }] };
      if (/UPDATE job_no_show_reports SET status = 'rejected'/.test(sql)) return { rows: [{ ...report, status: 'rejected' }] };
      return { rows: [] };
    });
    const out = await confirmNoShowReport({ jobId: JOB, confirmerId: HELPER, action: 'reject', startGuard: pastGuard });
    expect(out.status).toBe('no_show_report_rejected');
  });

  // SWEEP-G5-1: any authenticated third party could confirm/reject.
  test('third party cannot confirm a pending self-report, job untouched', async () => {
    const report = { id: REPORT, job_id: JOB, reporter_id: HELPER, subject_id: HELPER, reason: 'car broke down', status: 'pending' };
    const calls = routeQueries({ report });
    await expect(confirmNoShowReport({
      jobId: JOB, confirmerId: '00000000-0000-4000-8000-000000000777', startGuard: pastGuard,
    })).rejects.toMatchObject({ code: 'no_show_confirm_not_party', statusCode: 403 });
    expect(calls.some((c) => /UPDATE jobs SET status = 'no_show'/.test(c.sql))).toBe(false);
    expect(chargeModel.releaseIntent).not.toHaveBeenCalled();
  });

  test('third party cannot reject a pending self-report', async () => {
    const report = { id: REPORT, job_id: JOB, reporter_id: CLIENT, subject_id: CLIENT, reason: 'forgot', status: 'pending' };
    const calls = routeQueries({ report });
    await expect(confirmNoShowReport({
      jobId: JOB, confirmerId: '00000000-0000-4000-8000-000000000777', action: 'reject', startGuard: pastGuard,
    })).rejects.toMatchObject({ code: 'no_show_confirm_not_party', statusCode: 403 });
    expect(calls.some((c) => /UPDATE job_no_show_reports SET status = 'rejected'/.test(c.sql))).toBe(false);
  });

  test('subject outside the job parties refuses', async () => {
    routeQueries({});
    await expect(markNoShow({
      jobId: JOB, reporterId: CLIENT, subjectId: '00000000-0000-4000-8000-000000000777',
      reason: 'absent', startGuard: pastGuard,
    })).rejects.toMatchObject({ code: 'no_show_subject_invalid' });
  });
});

describe('G4R2-B4 appointment-less hired jobs in availability', () => {
  const start = new Date(Date.now() + 86400000);
  start.setUTCHours(10, 0, 0, 0);
  const end = new Date(start.getTime() + 3600000);

  function fakeDb({ jobClash = true, booked = null } = {}) {
    const calls = [];
    return {
      calls,
      query: jest.fn(async (sql, params) => {
        calls.push({ sql, params });
        if (/generate_series/.test(sql)) {
          // Daily counts: the SQL must include appointment-less jobs.
          expect(sql).toMatch(/LEFT JOIN jobs j/);
          expect(sql).toMatch(/NOT EXISTS \(SELECT 1 FROM appointments ja/);
          const day = start.toISOString().slice(0, 10);
          return { rows: [{ day, count: booked?.count ?? 0, daily_job_limit: booked?.limit ?? null }] };
        }
        if (/FROM jobs j/.test(sql) && /scheduled_time AS scheduled_start_time/.test(sql)) {
          expect(sql).toMatch(/NOT EXISTS/);
          return { rows: jobClash && !params[3]
            ? [{ scheduled_start_time: start, scheduled_end_time: end }] : [] };
        }
        if (/FROM jobs j/.test(sql)) {
          // No-template conflict probe; excluded job never clashes.
          return { rows: jobClash && !params[4] ? [{ '?column?': 1 }] : [] };
        }
        return { rows: [] };
      }),
    };
  }

  test('overlapping appointment-less hired job conflicts (no template)', async () => {
    const db = fakeDb();
    const out = await availability.isSlotFree(HELPER, start.toISOString(), end.toISOString(), db, 'UTC');
    expect(out).toEqual({ free: false, reason: 'conflict' });
  });

  test('the job being rescheduled is excluded from its own conflict', async () => {
    const db = fakeDb();
    const out = await availability.isSlotFree(HELPER, start.toISOString(), end.toISOString(), db, 'UTC', { excludeJobId: JOB });
    expect(out.free).toBe(true);
    const jobQueries = db.calls.filter((c) => /FROM jobs j/.test(c.sql));
    expect(jobQueries.length).toBeGreaterThan(0);
    expect(jobQueries.every((c) => c.params.includes(JOB))).toBe(true);
  });

  test('daily limit counts appointment-less jobs toward capacity', async () => {
    const db = fakeDb({ jobClash: false, booked: { count: 2, limit: 2 } });
    const out = await availability.isSlotFree(HELPER, start.toISOString(), end.toISOString(), db, 'UTC');
    expect(out).toEqual({ free: false, reason: 'daily_capacity' });
  });
});

describe('G4-4 business capacity and daily limit', () => {
  const start = new Date('2026-12-20T10:00:00Z');
  const end = new Date('2026-12-20T11:00:00Z');

  function fakeDb({ maxCapacity = 2, overlap = 0, dailyLimit = null, dayCount = 0 } = {}) {
    return {
      query: jest.fn(async (sql) => {
        expect(sql).toMatch(/daily_booking_limit/);
        expect(sql).toMatch(/max_capacity/);
        return { rows: [{
          max_capacity: maxCapacity, service_overlap: overlap,
          business_overlap: overlap, daily_booking_limit: dailyLimit,
          day_count: dayCount,
        }] };
      }),
    };
  }

  test('overlap below max_capacity is allowed for the same service', async () => {
    await expect(checkBusinessSlotFree(7, start, end, fakeDb({ maxCapacity: 3, overlap: 2 }), null, { serviceId: 'svc-1' }))
      .resolves.toBeUndefined();
  });

  test('overlap at max_capacity refuses with BUSINESS_CAPACITY', async () => {
    await expect(checkBusinessSlotFree(7, start, end, fakeDb({ maxCapacity: 2, overlap: 2 }), null, { serviceId: 'svc-1' }))
      .rejects.toMatchObject({ code: 'BUSINESS_CAPACITY', status: 409, reason: 'capacity_reached' });
  });

  test('daily limit refuses with BUSINESS_DAILY_LIMIT when set', async () => {
    await expect(checkBusinessSlotFree(7, start, end, fakeDb({ overlap: 0, dailyLimit: 5, dayCount: 5 }), null, { serviceId: 'svc-1' }))
      .rejects.toMatchObject({ code: 'BUSINESS_DAILY_LIMIT', status: 409, reason: 'daily_capacity' });
  });

  test('no daily limit set keeps prior behavior', async () => {
    await expect(checkBusinessSlotFree(7, start, end, fakeDb({ overlap: 0, dailyLimit: null, dayCount: 99 }), null, { serviceId: 'svc-1' }))
      .resolves.toBeUndefined();
  });

  test('validateBookingSlot surfaces stable business codes', async () => {
    const db = fakeDb({ maxCapacity: 2, overlap: 2 });
    const out = await validateBookingSlot(
      { businessId: 7, serviceId: 'svc-1', date: '2026-12-20', start: '10:00', end: '11:00' }, db);
    expect(out).toMatchObject({ ok: false, code: 'business_capacity_reached', reason: 'capacity_reached' });
    // Capacity 1 keeps the historical scheduling-conflict code.
    const single = await validateBookingSlot(
      { businessId: 7, serviceId: 'svc-1', date: '2026-12-20', start: '10:00', end: '11:00' },
      fakeDb({ maxCapacity: 1, overlap: 1 }));
    expect(single).toMatchObject({ ok: false, code: 'slot_conflict' });
  });
});
