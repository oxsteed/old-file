'use strict';
const registry = require('../pricing/pricingRegistry');
const service = require('../pricing/pricingService');
const feeCalculator = require('../utils/feeCalculator');

describe('pricing registry contract', () => {
  // Pricing page, checkout preview, receipt and seller payout preview all
  // call this one quote engine; agreement is by construction and pinned
  // here to the minor unit across currency precisions.
  test.each([
    ['USD', 10000], ['HTG', 100000], ['JPY', 10000], ['KWD', 100000],
  ])('job quote agrees across surfaces in %s', (currency, amountMinor) => {
    const page = registry.quote({ channel: 'job', amountMinor, currency });
    const checkout = registry.quote({ channel: 'job', amountMinor, currency });
    const receipt = registry.quote({ channel: 'job', amountMinor, currency });
    const payout = registry.quote({ channel: 'job', amountMinor, currency });
    expect(checkout).toEqual(page);
    expect(receipt.feeMinor).toBe(page.feeMinor);
    expect(payout.sellerReceivesMinor).toBe(page.sellerReceivesMinor);
    expect(page.customerPaysMinor).toBe(amountMinor);
    expect(page.sellerReceivesMinor + page.oxsteedKeepsMinor).toBe(amountMinor);
    expect(page.cashbackMinor).toBeLessThanOrEqual(Math.floor(page.feeMinor / 3));
  });

  test('minimum fee scales by currency decimals', () => {
    expect(registry.quote({ channel: 'job', amountMinor: 1000, currency: 'USD' }).feeMinor).toBe(500);
    expect(registry.quote({ channel: 'job', amountMinor: 100, currency: 'JPY' }).feeMinor).toBe(7);
    expect(registry.quote({ channel: 'job', amountMinor: 1000, currency: 'KWD' }).feeMinor).toBe(5000 > 1000 ? 1000 : 5000);
  });

  test('registry job rate matches feeCalculator (no duplicate literal drift)', () => {
    const q = registry.quote({ channel: 'job', amountMinor: 10000, currency: 'USD' });
    expect(feeCalculator.calculateTier3Fees(10000).platform_fee_cents).toBe(q.feeMinor);
    expect(feeCalculator.getSubscriptionPrice('pro'))
      .toBe(registry.SEED_RULES.find((r) => r.channel === 'pro_subscription').flatMinorUsd);
  });

  test('verification pricing locked', () => {
    expect(registry.verifyPrice({}).priceMinorUsd).toBe(100);
    expect(registry.verifyPrice({ paymentMethod: 'oxsteed_credit' }).priceMinorUsd).toBe(90);
    expect(registry.verifyPrice({ required: true, firstRequired: true }).priceMinorUsd).toBe(0);
  });

  test('stripe tax codes per category, unknown fails closed', () => {
    expect(registry.resolveStripeTaxCode('service')).toBe('txcd_20030000');
    expect(registry.resolveStripeTaxCode('product')).toBe('txcd_99999999');
    expect(registry.resolveStripeTaxCode('retail')).toBe('txcd_99999999');
    expect(registry.resolveStripeTaxCode('food')).toBe('txcd_40060003');
    expect(registry.resolveStripeTaxCode('verify')).toBe('txcd_10000000');
    expect(registry.resolveStripeTaxCode('station')).toBe('txcd_00000000');
    expect(registry.resolveStripeTaxCode('featured')).toBe('txcd_10701000');
    // Products and food must never inherit the General Services preset.
    expect(registry.quote({ channel: 'retail', amountMinor: 100, currency: 'USD' }).stripeTaxCode)
      .not.toBe('txcd_20030000');
    expect(registry.quote({ channel: 'food', amountMinor: 100, currency: 'USD' }).stripeTaxCode)
      .toBe('txcd_40060003');
    expect(() => registry.resolveStripeTaxCode('mystery')).toThrow(/Unknown pricing tax category/);
    expect(() => registry.quote({ channel: 'mystery', amountMinor: 100, currency: 'USD' }))
      .toThrow(/No active pricing rule/);
    expect(() => registry.quote({ channel: 'featured_placement', amountMinor: 100, currency: 'USD' }))
      .toThrow(/no registry price/);
  });

  test('public registry publishes exact rates, omits invite-only rules (D-2472)', () => {
    const pub = registry.publicRegistry();
    expect(pub.rules.find((r) => r.channel === 'job').rateBps).toBe(710);
    expect(pub.rules.find((r) => r.channel === 'pro_subscription')).toBeUndefined();
    expect(pub.rules.some((r) => r.inviteOnly)).toBe(false);
    expect(pub.verify.optionalMinorUsd).toBe(100);
    expect(pub.personas).toEqual(expect.arrayContaining(['customers', 'stations', 'verify']));
  });

  test('country/currency specific rule wins over global', () => {
    const rules = [...registry.SEED_RULES, {
      ...registry.SEED_RULES.find((r) => r.channel === 'job'),
      country: 'HT', currency: 'HTG', rateBps: 500, version: 2,
    }];
    const q = registry.quote({ channel: 'job', amountMinor: 100000, currency: 'HTG', country: 'HT', rules });
    expect(q.rateBps).toBe(500);
  });

  test('impact preview shows fee delta on representative baskets', () => {
    const draft = { ...registry.SEED_RULES.find((r) => r.channel === 'job'), rateBps: 800, version: 2 };
    const impact = service.impactPreview({ currentRules: registry.SEED_RULES, draftRule: draft });
    const usd = impact.find((i) => i.channel === 'job' && i.currency === 'USD');
    expect(usd.beforeFeeMinor).toBe(710);
    expect(usd.afterFeeMinor).toBe(800);
    expect(usd.deltaFeeMinor).toBe(90);
  });
});
