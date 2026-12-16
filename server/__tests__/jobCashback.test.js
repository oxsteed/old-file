'use strict';
// Jobs cashback pure earn-input derivation (slice B, D-2223..D-2226).
const {
  stripeEarnInputs, creditEarnInputs, fractionBps, vestAtFor, isOfflineJob,
} = require('../services/jobCashbackService');

describe('stripe earn inputs', () => {
  test('captured discounted charge is the base; net metadata fee is commission', () => {
    // Gross 100.00, promo 5.00 + applied credit 3.00 funded from the
    // fee: charge 92.00, net fee 15.00 - 8.00 = 7.00.
    const r = stripeEarnInputs({
      job: { platform_fee_cents: 1500, bonus_paid_minor: null },
      payment: {
        amount: '92.00', currency: 'usd', platform_fee: '7.00',
        metadata: { platform_fee_cents: 700, promo_discount_cents: 500, applied_credit_cents: 300 },
      },
    });
    expect(r).toMatchObject({ capturedMinor: 9200, commissionMinor: 700, eligibleBaseMinor: 9200 });
  });
  test('bonus tender portion never earns (charge already reduced)', () => {
    // Gross 100.00, bonus tender paid 20.00 at hire, so the card
    // charge itself is 80.00. The eligible base is the cash
    // remainder; subtracting bonus again would double-count.
    const r = stripeEarnInputs({
      job: { bonus_paid_minor: 2000 },
      payment: { amount: '80.00', currency: 'USD', metadata: { platform_fee_cents: 1500, bonus_paid_minor: 2000 } },
    });
    expect(r.eligibleBaseMinor).toBe(8000);
    expect(r.commissionMinor).toBe(1500);
  });
  test('capture ceiling caps captured and prorates commission', () => {
    const r = stripeEarnInputs({
      job: {},
      payment: {
        amount: '100.00', currency: 'USD', capture_amount_cents: 4000,
        metadata: { platform_fee_cents: 1500 },
      },
    });
    expect(r.capturedMinor).toBe(4000);
    // Only 40% captured, so only 40% of the fee was kept.
    expect(r.commissionMinor).toBe(600);
  });
  test('capture ceiling of 0 or null means no ceiling', () => {
    for (const capture_amount_cents of [0, null, undefined]) {
      const r = stripeEarnInputs({
        job: {},
        payment: { amount: '100.00', currency: 'USD', capture_amount_cents, metadata: { platform_fee_cents: 1500 } },
      });
      expect(r.capturedMinor).toBe(10000);
    }
  });
  test('JPY exponent: amount is whole yen', () => {
    const r = stripeEarnInputs({
      job: {},
      payment: { amount: '10000', currency: 'jpy', metadata: { platform_fee_cents: 1500 } },
    });
    expect(r).toMatchObject({ currencyCode: 'JPY', capturedMinor: 10000, eligibleBaseMinor: 10000 });
  });
  test('fee falls back to payments.platform_fee then jobs.platform_fee_cents', () => {
    expect(stripeEarnInputs({
      job: { platform_fee_cents: 999 },
      payment: { amount: '50.00', currency: 'USD', platform_fee: '7.50', metadata: {} },
    }).commissionMinor).toBe(750);
    expect(stripeEarnInputs({
      job: { platform_fee_cents: 999 },
      payment: { amount: '50.00', currency: 'USD', platform_fee: null, metadata: {} },
    }).commissionMinor).toBe(999);
  });
});

describe('credit earn inputs', () => {
  test('mirrors capture: min(job value, hold), fee stamped at capture, helper net', () => {
    // Hold backs only the cash remainder (8000 - 1000 bonus); the
    // bonus portion is topped up to the helper at capture, so the
    // helper net is gross minus fee.
    const r = creditEarnInputs({
      job: { job_value_cents: 8000, bonus_paid_minor: 1000 },
      payment: { amount_minor: 7000, currency: 'USD', platform_fee_minor: 1200 },
    });
    expect(r).toMatchObject({
      capturedMinor: 7000, commissionMinor: 1200,
      eligibleBaseMinor: 7000, helperNetMinor: 6800,
    });
  });
});

describe('credit partial capture', () => {
  test('gross settled below job value prorates commission', () => {
    const r = creditEarnInputs({
      job: { job_value_cents: 10000, bonus_paid_minor: 1000 },
      payment: { amount_minor: 4000, currency: 'USD', platform_fee_minor: 1500 },
    });
    // Gross settled 5000 of 10000: half the fee kept.
    expect(r.commissionMinor).toBe(750);
    expect(r.helperNetMinor).toBe(4250);
  });
});

describe('refund fraction and vesting', () => {
  test('cumulative fraction floors and caps at 10000', () => {
    expect(fractionBps(2500, 10000)).toBe(2500);
    expect(fractionBps(3333, 10000)).toBe(3333);
    expect(fractionBps(12000, 10000)).toBe(10000);
    expect(fractionBps(0, 10000)).toBe(0);
    expect(fractionBps(500, 0)).toBe(0);
  });
  test('vest is completion plus configured dispute window', () => {
    const completed = new Date('2026-12-15T00:00:00Z');
    expect(vestAtFor(completed, { vest_delay_days_jobs: 3 }).toISOString())
      .toBe('2026-12-18T00:00:00.000Z');
    expect(vestAtFor(completed, {}).toISOString()).toBe('2026-12-18T00:00:00.000Z');
  });
  test('offline detection covers rail and legacy payment method', () => {
    expect(isOfflineJob({ payment_rail: 'offline' })).toBe(true);
    expect(isOfflineJob({ payment_method: 'off_platform' })).toBe(true);
    expect(isOfflineJob({ payment_rail: 'stripe' })).toBe(false);
  });
});
