'use strict';

// Batch B: parent/child suborder allocation, per-seller Credit
// caps, and manual proof duplicate fingerprints.

const fs = require('fs');
const path = require('path');
const {
  allocateMinor, allocateCappedMinor, planSuborders, proofFingerprints,
} = require('../services/marketplaceSuborders');
const { allocateCreditAmount } = require('../services/marketplaceCreditTender');

const read = (rel) => fs.readFileSync(path.join(__dirname, '..', '..', rel), 'utf8');

describe('suborder allocation', () => {
  test('largest remainder splits to the cent, deterministically', () => {
    expect(allocateMinor(100, [1, 1, 1])).toEqual([34, 33, 33]);
    expect(allocateMinor(401, [2000, 3000])).toEqual([160, 241]);
    expect(allocateMinor(0, [5, 5])).toEqual([0, 0]);
    expect(allocateMinor(7, [0, 0])).toEqual([7, 0]);
  });

  test('capped allocation redistributes past a capped seller', () => {
    // Seller 1 caps at 100; the rest flows to seller 2.
    expect(allocateCappedMinor(1000, [500, 500], [100, 2000])).toEqual([100, 900]);
    // Total beyond every cap allocates only what fits.
    expect(allocateCappedMinor(5000, [500, 500], [100, 200])).toEqual([100, 200]);
  });

  test('multi-seller plan reconciles every component to the parent', () => {
    const plan = planSuborders({
      lines: [
        { sellerBusinessId: 2, quantity: 1, unit_price_cents: 3001 },
        { sellerBusinessId: 1, quantity: 2, unit_price_cents: 1000 },
        { sellerBusinessId: null, quantity: 1, unit_price_cents: 499 },
      ],
      subtotalCents: 5500, taxCents: 441, shippingCents: 99,
      discountCents: 250, bonusPaidMinor: 500, creditPaidMinor: 2000,
    });
    expect(plan.map((p) => p.sellerBusinessId)).toEqual([1, 2, null]);
    const sum = (f) => plan.reduce((a, p) => a + p[f], 0);
    expect(sum('subtotalCents')).toBe(5500);
    expect(sum('taxCents')).toBe(441);
    expect(sum('shippingCents')).toBe(99);
    expect(sum('discountCents')).toBe(250);
    expect(sum('bonusPaidMinor')).toBe(500);
    expect(sum('creditPaidMinor')).toBe(2000);
    expect(sum('totalCents')).toBe(5500 + 441 + 99 - 250);
    for (const child of plan) {
      expect(child.totalCents).toBe(
        child.subtotalCents + child.taxCents + child.shippingCents - child.discountCents);
      expect(child.bonusPaidMinor + child.creditPaidMinor).toBeLessThanOrEqual(child.totalCents);
    }
  });

  test('quote-decided credit allocations land only on eligible sellers', () => {
    const basis = [
      { sellerBusinessId: 1, netMinor: 2000, capMinor: 2000 },
      { sellerBusinessId: 2, netMinor: 3000, capMinor: 0 }, // ineligible
      { sellerBusinessId: 3, netMinor: 1000, capMinor: 400 }, // max ticket
    ];
    const allocations = allocateCreditAmount(basis, 2000);
    expect(allocations).toEqual([
      { sellerBusinessId: 1, amountMinor: 1600 },
      { sellerBusinessId: 3, amountMinor: 400 },
    ]);
    const plan = planSuborders({
      lines: [
        { sellerBusinessId: 1, quantity: 1, unit_price_cents: 2000 },
        { sellerBusinessId: 2, quantity: 1, unit_price_cents: 3000 },
        { sellerBusinessId: 3, quantity: 1, unit_price_cents: 1000 },
      ],
      subtotalCents: 6000, creditPaidMinor: 2000,
      creditAllocations: new Map(allocations.map(
        (a) => [String(a.sellerBusinessId), a.amountMinor])),
    });
    expect(plan.map((p) => p.creditPaidMinor)).toEqual([1600, 0, 400]);
  });

  test('a plan that cannot reconcile refuses instead of persisting', () => {
    expect(() => planSuborders({
      lines: [{ sellerBusinessId: 1, quantity: 1, unit_price_cents: 1000 }],
      subtotalCents: 999,
    })).toThrow(/does not reconcile/);
  });
});

describe('manual proof fingerprints', () => {
  const base = {
    provider: 'bank_transfer', payerId: 'payer-1', payeeId: 'payee-1',
    amountMinor: 5000, currencyCode: 'USD',
  };

  test('same proof link duplicates despite signed query rotation', () => {
    const a = proofFingerprints({ ...base, proofLink: 'https://files.example.com/proof/abc?sig=1' });
    const b = proofFingerprints({ ...base, proofLink: 'https://FILES.example.com/proof/abc?sig=2' });
    expect(a.proofFingerprint).toBe(b.proofFingerprint);
    expect(a.proofFingerprint).toMatch(/^[0-9a-f]{64}$/);
  });

  test('confirmation code duplicates only in the same payment context', () => {
    const a = proofFingerprints({ ...base, confirmationCode: 'AB-1234' });
    const b = proofFingerprints({ ...base, confirmationCode: 'ab1234' });
    const otherAmount = proofFingerprints({ ...base, confirmationCode: 'AB1234', amountMinor: 6000 });
    const otherPayee = proofFingerprints({ ...base, confirmationCode: 'AB1234', payeeId: 'payee-2' });
    expect(a.confirmationFingerprint).toBe(b.confirmationFingerprint);
    expect(a.confirmationFingerprint).not.toBe(otherAmount.confirmationFingerprint);
    expect(a.confirmationFingerprint).not.toBe(otherPayee.confirmationFingerprint);
  });

  test('no proof means no fingerprint', () => {
    expect(proofFingerprints(base)).toEqual({
      proofFingerprint: null, confirmationFingerprint: null,
    });
  });
});

describe('batch B wiring contracts', () => {
  test('checkout creates suborders and per-seller holds in the order flow', () => {
    const cart = read('server/controllers/cartCheckoutController.js');
    expect(cart).toContain('createSubordersInTransaction');
    expect(cart).toContain('holdCreditAllocations');
    expect(cart).not.toContain('singleSellerBusinessId(items');
  });

  test('manual checkout creates a full not-guaranteed order record', () => {
    const main = read('server/controllers/mainAppController.js');
    expect(main).toContain('createManualOrderInTransaction');
    expect(main).toContain('confirmManualOrderInTransaction');
    expect(main).toContain('cancelManualOrderInTransaction');
    expect(main).toContain('checkout_manual_duplicate_proof');
    const migration = read('server/migrations/20261223150000_marketplace_suborders_manual_order.sql');
    expect(migration).toContain("CHECK (guarantee_status = 'not_guaranteed')");
    expect(migration).toContain('uq_marketplace_manual_proof_live');
    expect(migration).toContain('marketplace_credit_allocations');
  });

  test('no guarantee badge copy on manual surfaces', () => {
    for (const rel of [
      'client/src/pages/CheckoutPage.jsx',
      'client/src/components/DirectPaymentRecordModal.jsx',
      'client/src/pages/OrderDetailsPage.jsx',
    ]) {
      const src = read(rel);
      expect(src).toContain('manualNotGuaranteed');
      expect(src).not.toMatch(/guarantee(d)? badge/i);
    }
  });

  test('five locales carry the new copy', () => {
    for (const lang of ['en', 'es', 'fr', 'ht', 'ar']) {
      const catalog = JSON.parse(read(`client/src/locales/${lang}.json`));
      expect(catalog.checkout.multiSellerCredit).toBeTruthy();
      expect(catalog.checkout.manualNotGuaranteed).toBeTruthy();
      expect(catalog.orders.subordersTitle).toBeTruthy();
      expect(catalog.orders.manualNotGuaranteed).toBeTruthy();
    }
  });
});
