'use strict';

// D-2477..D-2479: marketplace promo funding/redemption lifecycle.
// The legacy cart path validated codes read-only and never recorded
// usage, so limits never consumed and no ledger proved funding; the
// checkout session carried a promoCode no input could set. Marketplace
// now runs the shared redemption engine (platform-funded), reserves in
// the order transaction, redeems on paid, reverses on retire/cancel/
// expiry/full refund, and the checkout exposes exactly one promo entry.
const fs = require('fs');
const path = require('path');
const promo = require('../services/promoRedemptionService');

const read = (rel) => fs.readFileSync(path.join(__dirname, '..', '..', rel), 'utf8');

const PROMO = { id: 9, code: 'MKT10', description: null, discount_type: 'percentage',
  discount_amount: '10', max_discount_cents: null, usage_limit: null, usage_count: 0,
  min_order_cents: '0', max_order_cents: null, status: 'active', per_user_limit: null,
  currency_code: null, applicable_surfaces: null, applicable_categories: null,
  applicable_products: null, started: true, not_expired: true };

function dbWith(promoRow, counts = { total: 0, mine: 0 }) {
  const calls = [];
  return { calls, query: async (sql, params) => {
    calls.push([String(sql), params]);
    if (/FROM discount_codes/.test(sql)) return { rows: promoRow ? [promoRow] : [] };
    if (/COUNT\(\*\) FILTER/.test(sql)) return { rows: [counts] };
    if (/INSERT INTO promo_redemptions/.test(sql)) {
      return { rows: [{ id: 42, discount_cents: params[8], status: 'reserved' }] };
    }
    return { rows: [] };
  } };
}
const ev = (db, over = {}) => promo.evaluatePromo(db, {
  code: 'mkt10', userId: 'u1', surface: 'marketplace', currency: 'USD',
  grossCents: 10000, fundableCents: 10000, ...over });

describe('marketplace promo engine (D-2477)', () => {
  test('marketplace is a platform-funded surface capped at the fundable subtotal', async () => {
    expect(promo.SURFACES).toContain('marketplace');
    expect(promo.FUNDED_BY.marketplace).toBe('platform');
    await expect(ev(dbWith(PROMO))).resolves.toMatchObject({
      discountCents: 1000, fundedBy: 'platform', limited: false });
    await expect(ev(dbWith(PROMO), { fundableCents: 250 })).resolves.toMatchObject({
      discountCents: 250, limited: true });
    await expect(ev(dbWith(PROMO), { fundableCents: 0 }))
      .rejects.toMatchObject({ code: 'promo_not_fundable' });
  });

  test('invalid, surface-restricted, and limit-exhausted codes fail closed', async () => {
    await expect(ev(dbWith(null))).rejects.toMatchObject({ code: 'promo_invalid' });
    await expect(ev(dbWith({ ...PROMO, applicable_surfaces: ['food'] })))
      .rejects.toMatchObject({ code: 'promo_surface_not_supported' });
    await expect(ev(dbWith({ ...PROMO, usage_limit: 1 }), {}))
      .resolves.toBeTruthy();
    await expect(promo.evaluatePromo(dbWith({ ...PROMO, usage_limit: 1 }, { total: 1, mine: 0 }), {
      code: 'MKT10', userId: 'u1', surface: 'marketplace', currency: 'USD',
      grossCents: 10000, fundableCents: 10000 }))
      .rejects.toMatchObject({ code: 'promo_usage_limit_reached' });
  });

  test('category/product restrictions are never silently widened', async () => {
    const cat = { ...PROMO, applicable_categories: ['Tools'] };
    await expect(ev(dbWith(cat))).rejects.toMatchObject({ code: 'promo_not_applicable' });
    await expect(ev(dbWith(cat), { eligibleCategories: ['tools'] })).resolves.toBeTruthy();
    const prod = { ...PROMO, applicable_products: ['p-1'] };
    await expect(ev(dbWith(prod), { eligibleProductIds: ['p-2'] }))
      .rejects.toMatchObject({ code: 'promo_not_applicable' });
    await expect(ev(dbWith(prod), { eligibleProductIds: ['p-1'] })).resolves.toBeTruthy();
    // A restricted code on a surface that cannot prove eligibility
    // (job/food callers pass no lines) also fails closed.
    await expect(promo.evaluatePromo(dbWith(prod), {
      code: 'MKT10', userId: 'u1', surface: 'job', currency: 'USD',
      grossCents: 10000, fundableCents: 1000 }))
      .rejects.toMatchObject({ code: 'promo_not_applicable' });
  });

  test('reservation writes the marketplace ledger row platform-funded', async () => {
    const db = dbWith(PROMO);
    const client = { query: async (sql, params) => {
      if (/idempotency_key = \$1/.test(sql)) return { rows: [] };
      return db.query(sql, params);
    } };
    const r = await promo.reservePromo(client, {
      code: 'MKT10', userId: 'u1', surface: 'marketplace', referenceId: 123,
      idempotencyKey: 'marketplace:123:promo', currency: 'USD',
      grossCents: 10000, fundableCents: 10000 });
    expect(r.discountCents).toBe(1000);
    const insert = db.calls.find(([sql]) => /INSERT INTO promo_redemptions/.test(sql));
    expect(insert[1].slice(3, 6)).toEqual(['marketplace', '123', 'marketplace:123:promo']);
    expect(insert[1][10]).toBe('platform');
  });
});

describe('marketplace promo lifecycle wiring (D-2478)', () => {
  const cart = read('server/controllers/cartCheckoutController.js');
  test('legacy read-only discount service is deleted, engine is the only path', () => {
    expect(fs.existsSync(path.join(__dirname, '..', 'services', 'discountService.js'))).toBe(false);
    expect(cart).not.toMatch(/discountService|validateAndApplyDiscount|recordDiscountUsage/);
    expect(cart).toMatch(/promoRedemption\.evaluatePromo\(pool/);
    expect(cart).toMatch(/promoRedemption\.reservePromo\(client/);
    expect(cart).toMatch(/surface: 'marketplace'/);
  });
  test('reserve mismatch rolls back; invalid fails closed as a field error', () => {
    expect(cart).toMatch(/promo_terms_changed/);
    expect(cart).toMatch(/sendValidationError\(res, \{ discountCode:/);
  });
  test('redeem on paid paths, reverse on retire/cancel/expiry/full refund', () => {
    // All actual paid entry points now delegate to the same transactional
    // settlement, including the zero-card and cancel-time recovery paths.
    const canonical=read('server/services/marketplacePaymentSettlement.js');
    expect(canonical).toMatch(/markRedeemed\(client,\s*\{surface:'marketplace',referenceId:order\.id\}\)/);
    expect(canonical).toMatch(/async function settleCardInTransaction[\s\S]*await transitionPaid\(client,order,terms,req\)/);
    expect(canonical).toMatch(/async function settleZeroInTransaction[\s\S]*await transitionPaid\(client,order,terms,req\)/);
    expect(cart).toMatch(/settlement\.settleCard\(pool,/);
    expect(cart).toMatch(/settlement\.settleZeroInTransaction\(client,/);
    expect(cart).not.toMatch(/markRedeemed\(client,\s*\{\s*surface:\s*'marketplace'/);
    // D-3170: retire paths consolidated into retirePendingOrder.
    expect(cart).toMatch(/async function retirePendingOrder/);
    expect((cart.match(/reversePromo\(client/g) || []).length).toBeGreaterThanOrEqual(2);
    expect(read('server/controllers/webhookController.js'))
      .toMatch(/marketplacePaymentSettlement'\)\.settleCard\(pool,\{orderId,paymentIntent\}\)/);
    expect(read('server/services/marketplaceStock.js'))
      .toMatch(/marketplacePaymentSettlement'\)\.settleCard\(pool,\{orderId,paymentIntent:intent\}\)/);
    expect(read('server/services/marketplaceRefundService.js'))
      .toMatch(/reversePromo\(client, \{\s*surface: 'marketplace'/);
    expect(read('server/services/retailCashbackService.js'))
      .toMatch(/order_refunded_external/);
    expect(read('server/jobs/marketplacePendingOrderExpiry.js'))
      .toMatch(/reason: 'checkout_expired'/);
    expect(read('server/controllers/ordersController.js')).toMatch(/reason: 'order_cancelled'/);
    expect(read('server/controllers/adminOrdersController.js'))
      .toMatch(/reason: 'order_cancelled_admin'/);
  });
  test('migration widens surface/funding constraints, no fabricated backfill', () => {
    const mig = read('server/migrations/20261222060000_marketplace_promo_surface.sql');
    expect(mig).toMatch(/'job', 'booking', 'food', 'marketplace'/);
    expect(mig).toMatch(/discount_codes_surfaces_check/);
    expect(mig).not.toMatch(/INSERT INTO promo_redemptions/);
  });
  test('admin stats read the ledger split by funder', () => {
    const admin = read('server/controllers/discountCodesController.js');
    expect(admin).toMatch(/platform_funded_cents/);
    expect(admin).toMatch(/status = 'redeemed'/);
    expect(admin).not.toMatch(/discountService/);
  });
});

describe('checkout promo entry (D-2479)', () => {
  const page = read('client/src/pages/CheckoutPage.jsx');
  test('exactly one promo input, edits flow through the session machine', () => {
    expect((page.match(/id="ox-checkout-promo"/g) || [])).toHaveLength(1);
    expect(page).toMatch(/edit\(\{ promoCode: e\.target\.value/);
    expect(page).toMatch(/edit\(\{ promoCode: '' \}\)/);
    expect(page).toMatch(/checkout\.promoPending/);
    expect(page).toMatch(/paidInFull/);
  });
  test('five locales carry the promo entry strings', () => {
    for (const loc of ['en', 'es', 'fr', 'ht', 'ar']) {
      const d = JSON.parse(read(`client/src/locales/${loc}.json`));
      for (const k of ['promo', 'promoPlaceholder', 'promoHint', 'promoRemove', 'promoPending', 'promoInvalid']) {
        expect(typeof d.checkout[k]).toBe('string');
        expect(d.checkout[k].length).toBeGreaterThan(0);
      }
    }
  });
});
