'use strict';
// Batch C gate (2026-12-23): Express Checkout marketplace wiring,
// cashback tender exclusion, disk 70/85 + health DB/migrations.
const fs = require('fs');
const path = require('path');
const {
  tenderEligibleMinor, tendersEligibleMinor, proRataEligibleBase,
} = require('../services/cashbackTenderBase');
const { retailEarnInputs } = require('../services/retailCashbackService');
const { foodEarnInputs } = require('../services/foodCashbackService');
const { stripeEarnInputs, creditEarnInputs } = require('../services/jobCashbackService');
const { diskLevel, checkDisk, usedPercentFromStatfs } = require('../services/diskHealth');
const { collectHealth } = require('../services/healthService');
const { probeComponentStatus } = require('../services/statusProbes');
const { expectedMigrationFiles } = require('../services/readinessService');

const read = (rel) => fs.readFileSync(path.join(__dirname, '..', '..', rel), 'utf8');

describe('cashback tender classification', () => {
  test('par Credit and card keep earning in full', () => {
    expect(tenderEligibleMinor({ kind: 'card', amountMinor: 1000 })).toBe(1000);
    expect(tenderEligibleMinor({ kind: 'credit_par', amountMinor: 1000 })).toBe(1000);
    expect(tenderEligibleMinor({ kind: 'credit', amountMinor: 1000, parBps: 10000 })).toBe(1000);
  });

  test('Bonus, comp, promo, cash and unverified manual earn zero', () => {
    for (const kind of ['bonus', 'comp', 'promo', 'cash', 'manual_unverified', 'referral_credit']) {
      expect(tenderEligibleMinor({ kind, amountMinor: 1000 })).toBe(0);
    }
    expect(tenderEligibleMinor({ kind: 'manual', amountMinor: 1000, verified: false })).toBe(0);
    expect(tenderEligibleMinor({ kind: 'manual', amountMinor: 1000, verified: true })).toBe(1000);
    expect(tenderEligibleMinor({ kind: 'mystery', amountMinor: 1000 })).toBe(0);
  });

  test('below-par Credit earns only on the par share, pro-rata', () => {
    expect(tenderEligibleMinor({ kind: 'credit_below_par', amountMinor: 10000, parBps: 9700 })).toBe(9700);
    expect(tenderEligibleMinor({ kind: 'credit', amountMinor: 10000, parBps: 9000 })).toBe(9000);
    expect(tenderEligibleMinor({ kind: 'credit_below_par', amountMinor: 10000, parBps: null })).toBe(0);
    expect(proRataEligibleBase({
      baseMinor: 9000, dueMinor: 10000,
      tenders: [
        { kind: 'card', amountMinor: 5000 },
        { kind: 'comp', amountMinor: 5000 },
      ],
    })).toBe(4500);
  });

  test('retail base excludes bonus/promo and comp/manual shares pro-rata', () => {
    const order = {
      currency_code: 'USD', subtotal_cents: 10000, discount_cents: 1000,
      total_cents: 11000, platform_fee_cents: 0, bonus_paid_minor: 500,
      credit_paid_minor: 0,
    };
    // Card settles the whole due (11000-500): base 8500 kept.
    expect(retailEarnInputs({
      order, transaction: { currency: 'usd', amount_cents: 10500, payment_intent_id: 'pi_1' },
      sellerBusinessIds: [7],
    }).eligibleBaseMinor).toBe(8500);
    // Half the due settled by unverified manual: half the base leaves.
    expect(retailEarnInputs({
      order: { ...order, manual_paid_minor: 5250, manual_verified: false },
      transaction: { currency: 'usd', amount_cents: 5250, payment_intent_id: 'pi_1' },
      sellerBusinessIds: [7],
    }).eligibleBaseMinor).toBe(4250);
    // Par Credit in full keeps the base; below-par cuts pro-rata.
    expect(retailEarnInputs({
      order: { ...order, credit_paid_minor: 10500 },
      transaction: { currency: 'usd', amount_cents: 0, payment_intent_id: 'credit:1' },
      sellerBusinessIds: [7],
    }).eligibleBaseMinor).toBe(8500);
    expect(retailEarnInputs({
      order: { ...order, credit_paid_minor: 10500, credit_par_bps: 5000 },
      transaction: { currency: 'usd', amount_cents: 0, payment_intent_id: 'credit:1' },
      sellerBusinessIds: [7],
    }).eligibleBaseMinor).toBe(4250);
  });

  test('food and job inputs keep card/par Credit, exclude the rest', () => {
    const food = foodEarnInputs({
      order: {
        currency_code: 'USD', subtotal_cents: 10000, discount_cents: 1000,
        total_cents: 11000, platform_fee_cents: 0, bonus_paid_minor: 500,
        payment_status: 'paid', metadata: { paymentMode: 'card' },
      },
      manualUnverifiedCents: 5500,
    });
    expect(food.eligibleBaseMinor).toBe(4250);
    const stripe = stripeEarnInputs({
      job: { settlement_currency: 'USD', bonus_paid_minor: 500, platform_fee_cents: 700 },
      payment: {
        currency: 'usd', amount: '95.00', platform_fee: '7.00',
        metadata: { platform_fee_cents: 700, promo_discount_cents: 500, manual_paid_minor: 2000 },
      },
    });
    expect(stripe.eligibleBaseMinor).toBe(9500);
    const credit = creditEarnInputs({
      job: { job_value_cents: 10000, bonus_paid_minor: 500 },
      payment: { currency: 'usd', amount_minor: 9500, platform_fee_minor: 700 },
    });
    expect(credit.eligibleBaseMinor).toBe(9500);
  });
});

describe('disk alerts 70/85, honest unknown', () => {
  test('thresholds', () => {
    expect(diskLevel(69.9)).toBe('ok');
    expect(diskLevel(70)).toBe('warning');
    expect(diskLevel(84.9)).toBe('warning');
    expect(diskLevel(85)).toBe('critical');
    expect(diskLevel(NaN)).toBe('unknown');
    expect(usedPercentFromStatfs({ blocks: 100, bfree: 30, bavail: 25 })).toBe(75);
    expect(usedPercentFromStatfs({ blocks: 0, bavail: 0 })).toBeNull();
  });

  test('checkDisk worst path wins; unmeasurable is unknown, never ok', async () => {
    const env = { DISK_HEALTH_PATHS: '/a,/b' };
    const warn = await checkDisk({
      env,
      statfsFn: async (p) => (p === '/a'
        ? { blocks: 100, bavail: 50 } : { blocks: 100, bavail: 20 }),
    });
    expect(warn).toMatchObject({ status: 'degraded', level: 'warning', usedPercent: 80 });
    const critical = await checkDisk({
      env, statfsFn: async () => ({ blocks: 100, bavail: 10 }),
    });
    expect(critical).toMatchObject({ status: 'critical', level: 'critical', usedPercent: 90 });
    const unknown = await checkDisk({
      env, statfsFn: async () => { throw new Error('nope'); },
    });
    expect(unknown).toMatchObject({ status: 'unknown', usedPercent: null });
    await expect(probeComponentStatus('disk', {
      pool: { query: async () => ({ rows: [] }) },
      env: { DISK_HEALTH_PATHS: '/definitely/not/a/real/path/xyz' },
    })).resolves.toBe('unknown');
  });
});

describe('health proves DB and migrations', () => {
  const migratedPool = {
    query: async (sql) => (String(sql).includes('_migrations')
      ? { rows: expectedMigrationFiles().map((filename) => ({ filename })) }
      : { rows: [] }),
  };
  const okDisk = async () => ({ blocks: 100, bavail: 90 });

  test('ok only when DB, migrations and disk prove out', async () => {
    const health = await collectHealth({ pool: migratedPool, env: {}, statfsFn: okDisk });
    expect(health.status).toBe('ok');
    expect(health.checks).toMatchObject({ database: 'ok', migrations: 'ok', disk: 'ok' });
  });

  test('pending migrations degrade even when SELECT 1 works', async () => {
    const pool = {
      query: async (sql) => (String(sql).includes('_migrations')
        ? { rows: [] } : { rows: [] }),
    };
    const health = await collectHealth({ pool, env: {}, statfsFn: okDisk });
    expect(health.status).toBe('degraded');
    expect(health.checks.migrations).toBe('degraded');
    expect(health.checks.migrationsPending).toBeGreaterThan(0);
  });

  test('unknown disk is reported unknown, critical disk degrades', async () => {
    const unknown = await collectHealth({
      pool: migratedPool, env: {},
      statfsFn: async () => { throw new Error('no statfs'); },
    });
    expect(unknown.checks.disk).toBe('unknown');
    expect(unknown.checks.diskUsedPercent).toBeNull();
    const critical = await collectHealth({
      pool: migratedPool, env: {},
      statfsFn: async () => ({ blocks: 100, bavail: 5 }),
    });
    expect(critical.status).toBe('degraded');
    expect(critical.checks.disk).toBe('critical');
  });
});

describe('express checkout marketplace wiring', () => {
  test('client renders wallets only when Stripe reports availability', () => {
    const page = read('client/src/pages/CheckoutPage.jsx');
    expect(page).toContain('ExpressCheckoutElement');
    expect(page).toContain("applePay: 'auto', googlePay: 'auto', link: 'never'");
    expect(page).toContain('availablePaymentMethods?.applePay');
    expect(page).toContain('aria-hidden={!expressAvailable}');
    expect(page).toContain('clientSecret: intent.clientSecret');
    expect(page).toContain('stripe.confirmPayment({');
    // Same server confirm as card; no client-asserted total.
    expect(page).toContain('await confirmWithServer();');
    expect(page).not.toMatch(/confirmPayment\([^)]*amount/);
  });

  test('server confirm recomputes ledger equality before paid', () => {
    const controller = read('server/controllers/cartCheckoutController.js');
    expect(controller).toContain('settlement.settleCard');
    const canonical=read('server/services/marketplacePaymentSettlement.js');
    expect(canonical).toContain('total-bonus-credit');
    expect(canonical).toContain('checkout_ledger_mismatch');
    expect(controller).toContain("payment_method_types: ['card']");
  });

  test('five locales carry the express and disk strings', () => {
    for (const loc of ['en', 'es', 'fr', 'ht', 'ar']) {
      const catalog = JSON.parse(read(`client/src/locales/${loc}.json`));
      const flat = JSON.stringify(catalog);
      expect(flat).toContain('expressPayTitle');
      expect(flat).toContain('expressPayFailed');
      expect(flat).toContain('checkDiskLabel');
    }
  });
});
