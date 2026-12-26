'use strict';
const fs = require('fs');
const path = require('path');
const registry = require('../pricing/pricingRegistry');
const service = require('../pricing/pricingService');
const feeCalculator = require('../utils/feeCalculator');

afterEach(() => registry.setActiveRules(registry.SEED_RULES));

describe('pricing truth: published rates match charged rates (D-2487)', () => {
  test('QR is 0% at launch and charges 0', () => {
    const q = registry.quote({ channel: 'qr', amountMinor: 10000, currency: 'USD' });
    expect(q.rateBps).toBe(0);
    expect(q.feeMinor).toBe(0);
    expect(q.sellerReceivesMinor).toBe(10000);
    expect(feeCalculator.calculateTier3Fees(10000, 'qr').platform_fee_cents).toBe(0);
  });

  test('jobs: 7.1% with $1 minimum capped at 15% of the job amount', () => {
    const fee = (a) => registry.quote({ channel: 'job', amountMinor: a, currency: 'USD' }).feeMinor;
    expect(fee(10000)).toBe(710);
    expect(fee(2000)).toBe(142);
    expect(fee(1000)).toBe(100);
    expect(fee(500)).toBe(75);
    expect(fee(100)).toBe(15);
    expect(registry.quote({ channel: 'job', amountMinor: 500 }).feeCapped).toBe(true);
    for (const a of [100, 500, 1000, 2000, 10000]) {
      expect(feeCalculator.calculateTier3Fees(a).platform_fee_cents).toBe(fee(a));
    }
  });

  test('logistics disclosed 10% default, delivery 12%, food/retail 0', () => {
    expect(registry.quote({ channel: 'logistics', amountMinor: 10000 })).toMatchObject({
      rateBps: 1000, feeMinor: 1000, isDefaultRate: true, customerPaysMinor: 11000,
    });
    const { resolveMarkup } = require('../services/logisticsPricingService');
    expect(resolveMarkup([], {})).toBe(0.1);
    expect(registry.quote({ channel: 'delivery', amountMinor: 10000 }).rateBps).toBe(1200);
    expect(registry.quote({ channel: 'food', amountMinor: 10000 }).feeMinor).toBe(0);
    expect(registry.quote({ channel: 'retail', amountMinor: 10000 }).feeMinor).toBe(0);
  });

  test('consulting is one default cut, retired plan tiers are gone', () => {
    const pub = registry.publicRegistry();
    expect(pub.rules.find((r) => r.channel === 'consulting')).toMatchObject({
      rateBps: 2000, isDefaultRate: true,
    });
    for (const dead of ['consulting_starter', 'consulting_pro', 'consulting_elite', 'consulting_broker']) {
      expect(pub.rules.find((r) => r.channel === dead)).toBeUndefined();
      expect(() => registry.quote({ channel: dead, amountMinor: 10000 })).toThrow(/No active pricing rule/);
    }
    const { defaultCutBps } = require('../services/consultantCutService');
    expect(defaultCutBps()).toBe(2000);
  });

  test('delivery fee is customer-paid on top, with its minimum', () => {
    const q = registry.quote({ channel: 'delivery', amountMinor: 1500, currency: 'USD' });
    expect(q.feeMinor).toBe(299);
    expect(q.customerPaysMinor).toBe(1799);
    expect(q.minimumFeeApplied).toBe(true);
    const { calculateLocalDeliveryPrice } = require('../services/localDeliveryPricing');
    const priced = calculateLocalDeliveryPrice({ distanceMiles: 1 });
    expect(priced.cents.platformFee).toBe(299);
    expect(priced.cents.customerTotal).toBe(priced.cents.deliverySubtotal + 299);
  });

  test('job quote and feeCalculator agree, including below the minimum', () => {
    for (const amountMinor of [100, 499, 500, 1000, 10000, 123456]) {
      const q = registry.quote({ channel: 'job', amountMinor, currency: 'USD' });
      expect(feeCalculator.calculateTier3Fees(amountMinor).platform_fee_cents).toBe(q.feeMinor);
      expect(q.feeMinor).toBeLessThanOrEqual(amountMinor);
      expect(q.sellerReceivesMinor + q.oxsteedKeepsMinor).toBe(amountMinor);
      expect(q.sellerReceivesMinor).toBeGreaterThanOrEqual(0);
    }
  });

  test('approved DB rule changes the synchronous charge path', () => {
    registry.setActiveRules(registry.SEED_RULES.map((r) => (
      r.channel === 'job' ? { ...r, rateBps: 800, minMinorUsd: 600, maxRateBps: null } : r
    )));
    expect(feeCalculator.calculateTier3Fees(10000).platform_fee_cents).toBe(800);
    expect(registry.currentRule('job').rateBps).toBe(800);
  });
});

describe('quote semantics', () => {
  test('station band ceiling reconciles: cash received plus spread equals Credit handed over', () => {
    const q = registry.quote({ channel: 'station_cashout', amountMinor: 10000, currency: 'USD' });
    expect(q.feeMinor).toBe(100);
    expect(q.sellerReceivesMinor + q.oxsteedKeepsMinor).toBe(q.customerPaysMinor);
    expect(q.cashbackMinor).toBe(0);
  });

  test('cashback only on eligible channels and payment methods, labeled estimate', () => {
    expect(registry.quote({ channel: 'job', amountMinor: 10000 }).cashbackMinor).toBeGreaterThan(0);
    expect(registry.quote({ channel: 'job', amountMinor: 10000, paymentMethod: 'cash' }).cashbackMinor).toBe(0);
    expect(registry.quote({ channel: 'food', amountMinor: 10000 }).cashbackMinor).toBe(0);
    expect(registry.quote({ channel: 'verify_optional', amountMinor: 100 }).cashbackMinor).toBe(0);
    expect(registry.quote({ channel: 'job', amountMinor: 10000 }).cashbackIsEstimate).toBe(true);
    expect(() => registry.quote({ channel: 'job', amountMinor: 100, paymentMethod: 'barter' }))
      .toThrow(/Unknown payment method/);
  });

  test('USD-denominated minimums and flat prices are never nominal-scaled', () => {
    // HTG job: rate applies, the $1 minimum does not become 1 HTG.
    const htg = registry.quote({ channel: 'job', amountMinor: 10000, currency: 'HTG', country: 'HT' });
    expect(htg.feeMinor).toBe(710);
    expect(htg.minimumFeeApplied).toBe(false);
    expect(() => registry.quote({ channel: 'verify_optional', amountMinor: 100, currency: 'HTG' }))
      .toThrow(/priced in USD only/);
    expect(registry.quote({ channel: 'templates', amountMinor: 0, currency: 'JPY' }).feeMinor).toBe(0);
  });

  test('invalid inputs fail closed', () => {
    expect(() => registry.quote({ channel: 'job', amountMinor: -1 })).toThrow(/non-negative/);
    expect(() => registry.quote({ channel: 'job', amountMinor: 10.5 })).toThrow(/non-negative/);
    expect(() => registry.quote({ channel: 'job', amountMinor: 100, currency: 'XXX' })).toThrow(/Unknown currency/);
    expect(() => registry.quote({ channel: 'job', amountMinor: 100, country: 'USA' })).toThrow(/Unknown country/);
    expect(() => registry.quote({ channel: 'featured_placement', amountMinor: 100 })).toThrow(/no registry price/);
  });

  test('verification pricing from the registry, first required free', () => {
    expect(registry.verifyPrice({}).priceMinorUsd).toBe(100);
    expect(registry.verifyPrice({ paymentMethod: 'oxsteed_credit' }).priceMinorUsd).toBe(90);
    expect(registry.verifyPrice({ required: true, firstRequired: true }).priceMinorUsd).toBe(0);
    const { pricingQuote, resolveRouting } = require('../services/diditWorkflowRouting');
    const quote = pricingQuote(resolveRouting({ purpose: 'optional' }), { priorVerifiedCount: 1 });
    expect(quote.amountMinor).toBe(100);
    expect(quote.creditAmountMinor).toBe(90);
  });

  test('stripe tax codes per category, unknown fails closed', () => {
    expect(registry.resolveStripeTaxCode('food')).toBe('txcd_40060003');
    expect(registry.quote({ channel: 'retail', amountMinor: 100 }).stripeTaxCode).not.toBe('txcd_20030000');
    expect(() => registry.resolveStripeTaxCode('mystery')).toThrow(/Unknown pricing tax category/);
  });
});

describe('public registry honesty', () => {
  test('invite-only and unpriced channels are omitted, verify derives from rules', () => {
    const pub = registry.publicRegistry();
    expect(pub.rules.find((r) => r.channel === 'pro_subscription')).toBeUndefined();
    expect(pub.rules.find((r) => r.channel === 'featured_placement')).toBeUndefined();
    expect(pub.verify).toEqual({
      optionalMinorUsd: 100, optionalCreditMinorUsd: 90, firstRequiredMinorUsd: 0, currency: 'USD',
    });
    const repriced = registry.SEED_RULES.map((r) => (
      r.channel === 'verify_optional' ? { ...r, flatMinorUsd: 150 } : r
    ));
    expect(registry.publicRegistry(repriced).verify.optionalMinorUsd).toBe(150);
  });

  test('future-effective rules neither publish nor quote early; superseded rules quote until their window ends', () => {
    const now = new Date('2026-12-22T12:00:00Z');
    const rules = [
      { ...registry.SEED_RULES.find((r) => r.channel === 'job'), status: 'superseded', effectiveTo: '2027-01-01T00:00:00Z', version: 1 },
      { ...registry.SEED_RULES.find((r) => r.channel === 'job'), status: 'active', rateBps: 900, effectiveFrom: '2027-01-01T00:00:00Z', version: 2 },
    ];
    expect(registry.quote({ channel: 'job', amountMinor: 10000, rules, at: now }).rateBps).toBe(710);
    expect(registry.publicRegistry(rules, now).rules.find((r) => r.channel === 'job').rateBps).toBe(710);
    const later = new Date('2027-01-02T00:00:00Z');
    expect(registry.quote({ channel: 'job', amountMinor: 10000, rules, at: later }).rateBps).toBe(900);
  });

  test('seed channels are all seeded by migrations', () => {
    const dir = path.join(__dirname, '..', 'migrations');
    const sql = fs.readdirSync(dir)
      .filter((f) => f.includes('pricing'))
      .map((f) => fs.readFileSync(path.join(dir, f), 'utf8'))
      .join('\n');
    for (const rule of registry.SEED_RULES) {
      expect(sql).toContain(`'${rule.channel}'`);
    }
  });
});

describe('draft validation and impact', () => {
  const base = registry.SEED_RULES.find((r) => r.channel === 'job');
  test('invalid drafts are rejected before any write', () => {
    expect(() => service.validateChanges(base, { rateBps: -1 })).toThrow(/rateBps/);
    expect(() => service.validateChanges(base, { rateBps: 10001 })).toThrow(/rateBps/);
    expect(() => service.validateChanges(base, { rateBps: 7.5 })).toThrow(/rateBps/);
    expect(() => service.validateChanges(base, { payer: 'platform' })).toThrow(/payer/);
    expect(() => service.validateChanges(base, { country: 'USA' })).toThrow(/country/);
    expect(() => service.validateChanges(base, { currency: 'XXX' })).toThrow(/currency/);
    expect(() => service.validateChanges(base, { minMinorUsd: 900, maxMinorUsd: 100 })).toThrow(/minMinorUsd/);
    expect(() => service.validateChanges(base, { surprise: 1 })).toThrow(/Unknown pricing fields/);
    expect(() => service.validateChanges(base, { rateBps: null })).toThrow(/rateBps/);
    const templates = registry.SEED_RULES.find((r) => r.channel === 'templates');
    expect(() => service.validateChanges(templates, { flatMinorUsd: 500 })).toThrow(/free/);
  });

  test('impact preview replaces only the draft scope', () => {
    const draft = { ...base, rateBps: 800, version: 3 };
    const impact = service.impactPreview({ currentRules: registry.SEED_RULES, draftRule: draft });
    const usd = impact.find((i) => i.channel === 'job' && i.currency === 'USD');
    expect(usd).toMatchObject({ beforeFeeMinor: 710, afterFeeMinor: 800, deltaFeeMinor: 90 });
    const qr = impact.find((i) => i.channel === 'qr');
    expect(qr.deltaFeeMinor).toBe(0);
  });

  test('loadRules fails closed on DB error with no cache, serves cache when warm', async () => {
    const brokenDb = { query: async () => { throw new Error('connection reset'); } };
    registry.setActiveRules(registry.SEED_RULES);
    await expect(service.loadRules(brokenDb)).resolves.toBe(registry.SEED_RULES);
    const missingTableDb = {
      query: async () => { const e = new Error('relation "pricing_rules" does not exist'); e.code = '42P01'; throw e; },
    };
    await expect(service.loadRules(missingTableDb)).resolves.toBe(registry.SEED_RULES);
  });
});
