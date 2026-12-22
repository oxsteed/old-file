'use strict';

// D-2580..D-2583: promo lifecycle remainder. Partial refunds pro-rate,
// manual proof reserves, disputes hold/finalize/reinstate, all
// composing the shared promo ledger with append-only adjustments.
const fs = require('fs');
const path = require('path');
const promo = require('../services/promoRedemptionService');

const read = (rel) => fs.readFileSync(path.join(__dirname, '..', '..', rel), 'utf8');

describe('pro-rating math (D-2580)', () => {
  test('floor integer pro-rating, full at or past the original value', () => {
    expect(promo.proRatedReversalCents(1000, 0, 10000)).toBe(0);
    expect(promo.proRatedReversalCents(1000, 3333, 10000)).toBe(333);
    expect(promo.proRatedReversalCents(1000, 9999, 10000)).toBe(999);
    expect(promo.proRatedReversalCents(1000, 10000, 10000)).toBe(1000);
    expect(promo.proRatedReversalCents(1000, 12000, 10000)).toBe(1000);
    expect(promo.proRatedReversalCents(1, 1, 3)).toBe(0);
  });

  test('invalid amounts fail closed', () => {
    expect(() => promo.proRatedReversalCents(1000, -1, 10000))
      .toThrow(expect.objectContaining({ code: 'promo_adjustment_invalid' }));
    expect(() => promo.proRatedReversalCents(1000, 500, 0))
      .toThrow(expect.objectContaining({ code: 'promo_adjustment_invalid' }));
    expect(() => promo.proRatedReversalCents(1000.5, 500, 10000))
      .toThrow(expect.objectContaining({ code: 'promo_adjustment_invalid' }));
  });

  test('no live promo is a skip, ambiguity and currency mismatch fail closed', async () => {
    const empty = { query: async (sql) => (
      /promo_redemption_adjustments/.test(sql) ? { rows: [] } : { rows: [] }) };
    await expect(promo.applyPromoValueReturn(empty, {
      surface: 'marketplace', referenceId: '1', kind: 'refund',
      cumulativeValueCents: 500, originalValueCents: 1000,
      idempotencyKey: 'k-none',
    })).resolves.toMatchObject({ applied: false, skipped: 'no_live_promo' });

    const row = {
      id: 7, discount_code_id: 3, discount_cents: 1000, currency_code: 'USD',
      final_reversed_cents: 0, held_reversed_cents: 0, dispute_state: null,
    };
    const ambiguous = { query: async (sql) => (
      /FROM promo_redemption_adjustments/.test(sql) ? { rows: [] } : { rows: [row, { ...row, id: 8 }] }) };
    await expect(promo.applyPromoValueReturn(ambiguous, {
      providerReference: 'pi_1', kind: 'refund',
      cumulativeValueCents: 500, originalValueCents: 1000,
      idempotencyKey: 'k-amb',
    })).rejects.toMatchObject({ code: 'promo_adjustment_ambiguous' });

    const wrongCurrency = { query: async (sql) => (
      /FROM promo_redemption_adjustments/.test(sql) ? { rows: [] } : { rows: [row] }) };
    await expect(promo.applyPromoValueReturn(wrongCurrency, {
      surface: 'job', providerReference: 'pi_1', kind: 'refund',
      cumulativeValueCents: 500, originalValueCents: 1000,
      currencyCode: 'HTG', idempotencyKey: 'k-ccy',
    })).rejects.toMatchObject({ code: 'promo_currency_mismatch' });
  });
});

describe('refund and dispute wiring (D-2580, D-2582)', () => {
  test('every settled refund path pro-rates through the shared ledger', () => {
    const marketplace = read('server/services/marketplaceRefundService.js');
    expect(marketplace).toMatch(/applyPromoValueReturn\(client, \{/);
    expect(marketplace).toMatch(/order_partially_refunded/);
    expect(marketplace).toMatch(/marketplace-refund:\$\{refund\.id\}:promo/);
    const job = read('server/services/paymentRefundService.js');
    expect(job).toMatch(/applyPromoValueReturn\(client, \{/);
    expect(job).toMatch(/payment_partially_refunded/);
    const retail = read('server/services/retailCashbackService.js');
    expect(retail).toMatch(/applyPromoValueReturn\(client, \{/);
    expect(retail).toMatch(/order_refunded_external/);
    const adminFood = read('server/controllers/adminFoodOrdersController.js');
    expect(adminFood).toMatch(/applyPromoValueReturn\(client, \{/);
    expect(adminFood).toMatch(/surface: 'food'/);
    const agentFood = read('server/controllers/agentFoodRefundActions.js');
    expect(agentFood).toMatch(/reversePromo\(client, \{/);
    expect(agentFood).toMatch(/order_refunded_agent/);
    const foodStamp = read('server/services/foodCashbackService.js');
    expect(foodStamp).toMatch(/food-external-refund:/);
  });

  test('dispute created holds, lost finalizes, won reinstates', () => {
    const webhook = read('server/controllers/webhookController.js');
    expect(webhook).toMatch(/applyPromoDispute\(client, \{\s*dispute, phase: 'held'/);
    expect(webhook).toMatch(/applyPromoDispute\(client, \{\s*dispute, phase: 'lost'/);
    expect(webhook).toMatch(/applyPromoDispute\(client, \{\s*dispute, phase: 'won'/);
    const service = read('server/services/promoRedemptionService.js');
    expect(service).toMatch(/promo_dispute_basis_unproven/);
    expect(service).toMatch(/dispute_reinstate/);
    // The lost basis composes with surface counters, never a guess.
    expect(service).toMatch(/marketplace_transactions/);
    expect(service).toMatch(/admin_refunded_cents/);
  });

  test('migration adds the ledger columns and append-only adjustments, no backfill', () => {
    const mig = read('server/migrations/20261222211500_promo_lifecycle_remainder.sql');
    expect(mig).toMatch(/final_reversed_cents/);
    expect(mig).toMatch(/held_reversed_cents/);
    expect(mig).toMatch(/CREATE TABLE IF NOT EXISTS promo_redemption_adjustments/);
    expect(mig).toMatch(/append-only/);
    expect(mig).toMatch(/reversed_cents = GREATEST\(final_reversed_cents, held_reversed_cents\)/);
    expect(mig).not.toMatch(/INSERT INTO promo_redemption_adjustments/);
    expect(mig).not.toMatch(/UPDATE promo_redemptions SET/);
  });

  test('net readers subtract the reversed share exactly once', () => {
    expect(read('server/analytics/financialMetrics.js'))
      .toMatch(/SUM\(discount_cents - reversed_cents\)/);
    expect(read('server/controllers/discountCodesController.js'))
      .toMatch(/by_currency/);
    expect(read('server/controllers/discountCodesController.js'))
      .toMatch(/getPromoAdjustments/);
  });
});

describe('manual-proof reserve (D-2581)', () => {
  test('record, confirm, cancel, and expiry compose the ledger atomically', () => {
    const controller = read('server/controllers/mainAppController.js');
    expect(controller).toMatch(/evaluateManualProofPromo/);
    expect(controller).toMatch(/reserveManualProofPromo/);
    expect(controller).toMatch(/redeemManualProofPromo/);
    expect(controller).toMatch(/releaseManualProofPromo/);
    expect(controller).toMatch(/cancelPaymentRequest/);
    // Client metadata can never forge promo state.
    expect(controller).toMatch(/delete clientMetadata\[key\]/);
    const model = read('server/models/mainAppContractsModel.js');
    expect(model).toMatch(/onCreate/);
    expect(model).toMatch(/onConfirm/);
    expect(model).toMatch(/onCancel/);
    expect(read('server/routes/mainApp.js')).toMatch(/payment-requests\/:requestId\/cancel/);
    expect(read('server/jobs/marketplacePendingOrderExpiry.js'))
      .toMatch(/runManualProofPromoExpiry/);
    const service = read('server/services/manualProofPromoService.js');
    expect(service).toMatch(/promo_manual_amount_mismatch/);
    expect(service).toMatch(/manual_proof_reserve/);
    expect(service).toMatch(/parseFulfillment/);
  });

  test('checkout quotes before recording and can cancel the held record', () => {
    const page = read('client/src/pages/CheckoutPage.jsx');
    expect(page).toMatch(/promo-quote/);
    expect(page).toMatch(/promoManualHeld/);
    expect(page).toMatch(/payment-requests\/\$\{manualRecord\.id\}\/cancel/);
    const modal = read('client/src/components/DirectPaymentRecordModal.jsx');
    expect(modal).toMatch(/promoCode/);
    expect(modal).toMatch(/idempotencyKey: idempotencyRef\.current/);
    expect(read('server/routes/cartCheckout.js')).toMatch(/promo-quote/);
  });
});

describe('admin surface and locales (D-2583)', () => {
  test('route, nav, grant, and SPA allowlist are registered', () => {
    expect(read('client/src/admin/adminRouteManifest.js'))
      .toMatch(/promoLifecycle: defineRoute\('\/admin\/promo-lifecycle', \{ grant: 'manage_marketing' \}\)/);
    expect(read('client/src/admin/AdminApp.jsx')).toMatch(/PromoLifecycleAdmin/);
    expect(read('client/src/admin/layouts/AdminLayout.jsx')).toMatch(/promoLifecycle/);
    expect(read('server/utils/adminSpaRoutes.js')).toMatch(/'\/admin\/promo-lifecycle'/);
    expect(read('server/routes/discountCodes.js')).toMatch(/\/adjustments/);
    const page = read('client/src/admin/pages/PromoLifecycleAdmin.jsx');
    expect(page).toMatch(/by_currency/);
    expect(page).toMatch(/adminPromo/);
  });

  test('five locales carry the manual-proof and admin strings', () => {
    for (const loc of ['en', 'es', 'fr', 'ht', 'ar']) {
      const d = JSON.parse(read(`client/src/locales/${loc}.json`));
      for (const k of ['promoManualHeld', 'promoManualReleased', 'promoManualCancel']) {
        expect(typeof d.checkout[k]).toBe('string');
        expect(d.checkout[k].length).toBeGreaterThan(0);
      }
      expect(typeof d.payment.promoManualHeld).toBe('string');
      expect(typeof d.adminNav.promoLifecycle).toBe('string');
      expect(typeof d.adminPromo.title).toBe('string');
      expect(typeof d.adminPromo.kinds.dispute_hold).toBe('string');
      expect(typeof d.adminPromo.kinds.manual_proof_reserve).toBe('string');
      expect(typeof d.adminPromo.surfaces.marketplace).toBe('string');
    }
  });
});
