'use strict';

require('./setup');

const fs = require('fs');
const path = require('path');
const {
  quoteCheckoutTax, assertCollectibleTax,
} = require('../services/checkoutTaxEngine');

const usLine = (amountCents = 10000) => ({ amountCents, sellerCountry: 'US' });
const htLine = (amountCents = 10000, registered = true) => ({
  amountCents, sellerCountry: 'HT', sellerTcaRegistered: registered,
});

describe('funding-source tax base (collect gross when reimbursed)', () => {
  test('platform-funded promo taxes the gross subtotal', () => {
    const snap = quoteCheckoutTax({
      lines: [usLine()], destination: { country: 'US', state: 'OH' },
      promoDiscountCents: 1000, promoFundedBy: 'platform',
    });
    expect(snap.taxableBaseCents).toBe(10000);
    expect(snap.taxCents).toBe(575);
    expect(snap.collectGross).toBe(true);
    expect(snap.reimbursedGrossCents).toBe(1000);
    expect(snap.netSubtotalCents).toBe(9000);
  });

  test('seller-funded promo taxes the net subtotal', () => {
    for (const fundedBy of ['seller', 'restaurant', 'merchant']) {
      const snap = quoteCheckoutTax({
        lines: [usLine()], destination: { country: 'US', state: 'OH' },
        promoDiscountCents: 1000, promoFundedBy: fundedBy,
      });
      expect(snap.taxableBaseCents).toBe(9000);
      expect(snap.taxCents).toBe(518); // round(9000 * 5.75%)
      expect(snap.collectGross).toBe(false);
      expect(snap.reimbursedGrossCents).toBe(0);
    }
  });

  test('unknown promo funding fails closed', () => {
    expect(() => quoteCheckoutTax({
      lines: [usLine()], destination: { country: 'US', state: 'OH' },
      promoDiscountCents: 1000, promoFundedBy: null,
    })).toThrow(expect.objectContaining({ code: 'checkout_tax_funding_unknown' }));
    expect(() => quoteCheckoutTax({
      lines: [usLine()], destination: { country: 'US', state: 'OH' },
      promoDiscountCents: 1000, promoFundedBy: 'affiliate',
    })).toThrow(expect.objectContaining({ code: 'checkout_tax_funding_unknown' }));
  });

  test('Bonus and Credit tender never reduce the taxable base', () => {
    const bare = quoteCheckoutTax({
      lines: [usLine()], destination: { country: 'US', state: 'OH' },
    });
    const tendered = quoteCheckoutTax({
      lines: [usLine()], destination: { country: 'US', state: 'OH' },
      bonusPaidMinor: 4000, creditPaidMinor: 3000,
    });
    expect(tendered.taxableBaseCents).toBe(bare.taxableBaseCents);
    expect(tendered.taxCents).toBe(bare.taxCents);
    expect(tendered.bonusFundingSource).toBe('platform_bonus');
    expect(tendered.creditFundingSource).toBe('oxsteed_credit');
    expect(tendered.tenderReducesTaxBase).toBe(false);
  });

  test('seller-funded allocation across lines sums exactly', () => {
    const snap = quoteCheckoutTax({
      lines: [usLine(3333), usLine(3333), usLine(3334)],
      destination: { country: 'US', state: 'OH' },
      promoDiscountCents: 1000, promoFundedBy: 'seller',
    });
    expect(snap.lineBasesCents.reduce((a, b) => a + b, 0)).toBe(9000);
    expect(snap.taxableBaseCents).toBe(9000);
  });
});

describe('Haiti domestic TCA engine', () => {
  test('registered HT seller charges final 10% TCA', () => {
    const snap = quoteCheckoutTax({
      lines: [htLine()], destination: { country: 'HT' },
    });
    expect(snap.kind).toBe('haiti_tca_domestic');
    expect(snap.rateBp).toBe(1000);
    expect(snap.taxCents).toBe(1000);
    expect(snap.collectible).toBe(true);
    expect(snap.isEstimate).toBe(false);
    expect(assertCollectibleTax(snap)).toBe(snap);
  });

  test('franchise HT seller charges no TCA', () => {
    const snap = quoteCheckoutTax({
      lines: [htLine(10000, false)], destination: { country: 'HT' },
    });
    expect(snap.rateBp).toBe(0);
    expect(snap.taxCents).toBe(0);
    expect(snap.collectible).toBe(true);
  });

  test('mixed registered/franchise sellers tax per line', () => {
    const snap = quoteCheckoutTax({
      lines: [htLine(10000, true), htLine(10000, false)],
      destination: { country: 'HT' },
      promoDiscountCents: 2000, promoFundedBy: 'seller',
    });
    expect(snap.mixedFranchise).toBe(true);
    expect(snap.rateBp).toBeNull();
    // Net bases 9000 + 9000; only the registered line carries TCA.
    expect(snap.taxableBaseCents).toBe(18000);
    expect(snap.taxCents).toBe(900);
  });

  test('unknown seller TCA status fails closed', () => {
    expect(() => quoteCheckoutTax({
      lines: [{ amountCents: 10000, sellerCountry: 'HT', sellerTcaRegistered: null }],
      destination: { country: 'HT' },
    })).toThrow(expect.objectContaining({
      code: 'checkout_tax_seller_status_unknown',
    }));
  });

  test('platform promo in Haiti collects TCA on gross', () => {
    const snap = quoteCheckoutTax({
      lines: [htLine()], destination: { country: 'HT' },
      promoDiscountCents: 2500, promoFundedBy: 'platform',
      bonusPaidMinor: 1000,
    });
    expect(snap.taxableBaseCents).toBe(10000);
    expect(snap.taxCents).toBe(1000);
  });
});

describe('cross-border honest estimate + digital counsel gate', () => {
  test('foreign seller into HT is estimate-only, never collectible', () => {
    const snap = quoteCheckoutTax({
      lines: [usLine()], destination: { country: 'HT' },
    });
    expect(snap.kind).toBe('haiti_tca_cross_border_estimate');
    expect(snap.taxCents).toBe(1000);
    expect(snap.isEstimate).toBe(true);
    expect(snap.collectible).toBe(false);
    expect(snap.dutiesExcluded).toBe(true);
    expect(() => assertCollectibleTax(snap))
      .toThrow(expect.objectContaining({ code: 'checkout_tax_estimate_only' }));
  });

  test('unknown seller into HT is also estimate-only', () => {
    const snap = quoteCheckoutTax({
      lines: [{ amountCents: 5000, sellerCountry: null }],
      destination: { country: 'HT' },
    });
    expect(snap.collectible).toBe(false);
    expect(snap.taxCents).toBe(500);
  });

  test('digital into HT fails closed, domestic and cross-border', () => {
    expect(() => quoteCheckoutTax({
      lines: [{ ...htLine(), isDigital: true }], destination: { country: 'HT' },
    })).toThrow(expect.objectContaining({
      code: 'checkout_digital_tax_counsel_gated',
    }));
    expect(() => quoteCheckoutTax({
      lines: [{ ...usLine(), isDigital: true }], destination: { country: 'HT' },
    })).toThrow(expect.objectContaining({
      code: 'checkout_digital_tax_counsel_gated',
    }));
  });

  test('unknown jurisdiction still refuses, never an invented rate', () => {
    expect(() => quoteCheckoutTax({
      lines: [usLine()], destination: { country: 'FR' },
    })).toThrow(expect.objectContaining({ code: 'checkout_tax_unavailable' }));
    expect(() => quoteCheckoutTax({
      lines: [usLine()], destination: { country: 'US', state: 'XX' },
    })).toThrow(expect.objectContaining({ code: 'checkout_tax_unavailable' }));
  });
});

describe('snapshot gate (wiring contract)', () => {
  const read = (rel) => fs.readFileSync(path.join(__dirname, '..', rel), 'utf8');

  test('order insert persists tax_snapshot and reuse compares it', () => {
    const controller = read('controllers/cartCheckoutController.js');
    expect(controller).toMatch(/credit_paid_minor, tax_snapshot,\s*shipping_policy_version,\s*checkout_tender_request_hash\)/);
    expect(controller).toMatch(/JSON\.stringify\(taxSnapshot\),\s*shippingPolicyVersion,\s*tenderRequestHash/);
    expect(controller).toMatch(/pending\.checkout_tender_request_hash!==tenderRequestHash/);
    expect(controller).toMatch(/canonicalJson\(pending\.tax_snapshot/);
    expect(controller).toMatch(/taxSnapshot,\s*tenderRequestHash,\s*receiptEmail,\n\s+promoCode: promoFields\.promoCode/);
    expect(controller).toMatch(/termsHash:snapshotHash/);
    expect(controller).toMatch(/assertCollectibleTax\(quoteCheckoutTax\(/);
    expect(controller).not.toMatch(/calculateCheckoutTax/);
  });

  test('manual proof prices through the same engine and snapshot', () => {
    const manual = read('services/manualProofPromoService.js');
    expect(manual).toMatch(/quoteCheckoutTax/);
    expect(manual).toMatch(/assertCollectibleTax/);
    expect(manual).not.toMatch(/calculateCheckoutTax/);
    const mainApp = read('controllers/mainAppController.js');
    expect(mainApp).toMatch(/checkoutTaxSnapshot: checkoutManual\.priced\.taxSnapshot/);
  });

  test('migration adds snapshot, seller TCA status, digital flag', () => {
    const migration = read(
      'migrations/20261223145000_checkout_tax_snapshot_haiti.sql');
    expect(migration).toMatch(/tax_snapshot JSONB/);
    expect(migration).toMatch(/tca_registered BOOLEAN/);
    expect(migration).toMatch(/is_digital BOOLEAN NOT NULL DEFAULT FALSE/);
  });

  test('legacy invented-rate helpers are deleted', () => {
    const taxService = read('services/taxService.js');
    expect(taxService).not.toMatch(/0\.08/);
    expect(taxService).not.toMatch(/INTERNATIONAL_TAX_RATES/);
  });
});
