'use strict';
/**
 * OxSteed pricing registry: the single server-side pricing truth.
 *
 * Every fee, commission, cashback rule, verification price, station band,
 * featured placement model and Pro placeholder is defined here once,
 * versioned and effective-dated in the pricing_rules table (seeded from
 * SEED_RULES by migration), and read by the public /pricing page, checkout
 * preview, receipts, dashboards, admin and help. Client pages must never
 * hardcode a fee literal; scripts/check-hardcoded-fees.cjs enforces that.
 *
 * Money is integer minor units. Rates are basis points. Flat/min/max
 * amounts are stored in USD minor units (2 decimals) and scaled by the
 * quote currency's minor-unit decimals until a country/currency specific
 * rule row overrides them (flippable decision D-P3).
 *
 * Seed rates mirror the rates actually in force in code at build time
 * (feeCalculator Tier 3, feeService plan tiers, FOOD_CARD_FEE_BPS default
 * 0, retail no application fee). The legacy fee_config seed values that
 * drifted from code (10% tier3, $29 Pro) are NOT adopted here: changing a
 * live money rate is an admin two-approval act, never a migration side
 * effect.
 */
const { minorUnitDecimals, isValidCurrencyCode } = require('../utils/currencyPrecision');
const { PRO_PLAN } = require('../validation/pricingPlans');

const REGISTRY_VERSION = 1;

// Stripe Tax product tax codes per category (docs.stripe.com/tax/tax-codes,
// verified 2026-12-18). The account preset is General - Services, which is
// correct only for services: it must never classify products or food, or
// Ohio (and every other jurisdiction) taxes them as services. Every
// checkout line resolves its code here; an unknown category fails closed.
const STRIPE_TAX_CODES = Object.freeze({
  service: 'txcd_20030000', // General - Services
  product: 'txcd_99999999', // General - Tangible Goods
  retail: 'txcd_99999999', // General - Tangible Goods
  food: 'txcd_40060003', // Food for Immediate Consumption (prepared food)
  verify: 'txcd_10000000', // General - Electronically Supplied Services
  station: 'txcd_00000000', // Nontaxable: Credit top-up / cash-out is money movement, not a sale. Counsel to confirm.
  featured: 'txcd_10701000', // Website Advertising
  subscription: 'txcd_10000000', // Electronically supplied service (Pro)
});

function resolveStripeTaxCode(category) {
  const code = STRIPE_TAX_CODES[String(category || '').toLowerCase()];
  if (!code) {
    const err = new Error(`Unknown pricing tax category: ${category}`);
    err.code = 'pricing_unknown_tax_category';
    throw err;
  }
  return code;
}

// Verification pricing is locked by Emile (2026-12-17): $1 optional,
// $0.90 in OxSteed Credit, first required verification free.
const VERIFY_PRICING = Object.freeze({
  optionalMinorUsd: 100,
  optionalCreditMinorUsd: 90,
  firstRequiredMinorUsd: 0,
  currency: 'USD',
});

// Credit cashback: 5% Bonus Credit, capped at one third of commission,
// vests after the dispute window, clawed back on refund.
const CASHBACK = Object.freeze({ rateBps: 500, capNumerator: 1, capDenominator: 3 });

const PERSONAS = Object.freeze([
  'customers', 'helpers', 'businesses', 'restaurants', 'retail', 'stations', 'verify',
]);

// channel: calculator/checkout channel. persona: public tab that owns it.
// rateBps null + flatMinorUsd null means priced elsewhere in the registry
// flow (featured) and quotes fail closed until an admin sets a price.
const SEED_RULES = Object.freeze([
  { channel: 'job', persona: 'helpers', taxCategory: 'service', feeType: 'commission', rateBps: 710, flatMinorUsd: null, minMinorUsd: 500, maxMinorUsd: null, payer: 'seller' },
  { channel: 'consulting_starter', persona: 'businesses', taxCategory: 'service', feeType: 'commission', rateBps: 1800, flatMinorUsd: null, minMinorUsd: null, maxMinorUsd: null, payer: 'seller' },
  { channel: 'consulting_pro', persona: 'businesses', taxCategory: 'service', feeType: 'commission', rateBps: 1400, flatMinorUsd: null, minMinorUsd: null, maxMinorUsd: null, payer: 'seller' },
  { channel: 'consulting_elite', persona: 'businesses', taxCategory: 'service', feeType: 'commission', rateBps: 1000, flatMinorUsd: null, minMinorUsd: null, maxMinorUsd: null, payer: 'seller' },
  { channel: 'consulting_broker', persona: 'businesses', taxCategory: 'service', feeType: 'commission', rateBps: 2200, flatMinorUsd: null, minMinorUsd: null, maxMinorUsd: null, payer: 'seller' },
  { channel: 'food', persona: 'restaurants', taxCategory: 'food', feeType: 'commission', rateBps: 0, flatMinorUsd: null, minMinorUsd: null, maxMinorUsd: null, payer: 'seller' },
  { channel: 'retail', persona: 'retail', taxCategory: 'retail', feeType: 'commission', rateBps: 0, flatMinorUsd: null, minMinorUsd: null, maxMinorUsd: null, payer: 'seller' },
  { channel: 'qr', persona: 'businesses', taxCategory: 'service', feeType: 'commission', rateBps: 0, flatMinorUsd: null, minMinorUsd: null, maxMinorUsd: null, payer: 'seller' },
  { channel: 'logistics', persona: 'businesses', taxCategory: 'service', feeType: 'commission', rateBps: 0, flatMinorUsd: null, minMinorUsd: null, maxMinorUsd: null, payer: 'seller' },
  { channel: 'verify_optional', persona: 'verify', taxCategory: 'verify', feeType: 'flat', rateBps: null, flatMinorUsd: VERIFY_PRICING.optionalMinorUsd, minMinorUsd: null, maxMinorUsd: null, payer: 'customer' },
  { channel: 'verify_optional_credit', persona: 'verify', taxCategory: 'verify', feeType: 'flat', rateBps: null, flatMinorUsd: VERIFY_PRICING.optionalCreditMinorUsd, minMinorUsd: null, maxMinorUsd: null, payer: 'customer' },
  { channel: 'verify_first_required', persona: 'verify', taxCategory: 'verify', feeType: 'flat', rateBps: null, flatMinorUsd: 0, minMinorUsd: null, maxMinorUsd: null, payer: 'customer' },
  // Station cash-out spread band: agents set a spread inside the band.
  { channel: 'station_cashout', persona: 'stations', taxCategory: 'station', feeType: 'band', rateBps: null, flatMinorUsd: null, minMinorUsd: null, maxMinorUsd: null, maxRateBps: 100, payer: 'customer' },
  // D-P4: featured placements are fixed-price, registry-driven. No price is
  // invented here; an admin draft sets flatMinorUsd before quotes open.
  { channel: 'featured_placement', persona: 'businesses', taxCategory: 'featured', feeType: 'flat', rateBps: null, flatMinorUsd: null, minMinorUsd: null, maxMinorUsd: null, payer: 'seller' },
  // D-P5: Pro placeholder price lives in the registry; Pro stays
  // invite-only and no public price shows until control-state graduation.
  { channel: 'pro_subscription', persona: 'helpers', taxCategory: 'subscription', feeType: 'flat', rateBps: null, flatMinorUsd: PRO_PLAN.monthlyMinorUsd, minMinorUsd: null, maxMinorUsd: null, payer: 'seller', inviteOnly: true },
  { channel: 'pro_subscription_yearly', persona: 'helpers', taxCategory: 'subscription', feeType: 'flat', rateBps: null, flatMinorUsd: PRO_PLAN.yearlyMinorUsd, minMinorUsd: null, maxMinorUsd: null, payer: 'seller', inviteOnly: true },
  { channel: 'templates', persona: 'businesses', taxCategory: 'service', feeType: 'flat', rateBps: null, flatMinorUsd: 0, minMinorUsd: null, maxMinorUsd: null, payer: 'seller' },
].map((r) => Object.freeze({
  country: null, currency: null, version: REGISTRY_VERSION, status: 'active',
  effectiveFrom: '2026-12-18T00:00:00.000Z', effectiveTo: null,
  maxRateBps: null, inviteOnly: false, ...r,
  stripeTaxCode: resolveStripeTaxCode(r.taxCategory),
})));

function scaleUsdMinor(minorUsd, currency) {
  if (minorUsd == null) return null;
  const decimals = minorUnitDecimals(currency);
  return Math.round(minorUsd * (10 ** (decimals - 2)));
}

function findRule(rules, { channel, country = null, currency = null, at = null }) {
  const when = at ? new Date(at).getTime() : Date.now();
  const candidates = (rules || SEED_RULES).filter((r) => {
    if (r.channel !== channel || r.status !== 'active') return false;
    if (r.effectiveFrom && new Date(r.effectiveFrom).getTime() > when) return false;
    if (r.effectiveTo && new Date(r.effectiveTo).getTime() <= when) return false;
    return true;
  });
  // Most specific wins: country+currency, then currency, then country, then global.
  const score = (r) => (r.country && country && r.country === country ? 2 : 0)
    + (r.currency && currency && r.currency === currency ? 1 : 0);
  const usable = candidates.filter((r) => (!r.country || r.country === country)
    && (!r.currency || r.currency === currency));
  usable.sort((a, b) => score(b) - score(a) || (b.version || 0) - (a.version || 0));
  return usable[0] || null;
}

/**
 * One quote engine for pricing page, checkout preview, receipt and seller
 * payout preview, so the four surfaces agree to the minor unit by
 * construction. D-P2: the OxSteed fee is always its own line.
 */
function quote({ channel, amountMinor, currency = 'USD', country = null, paymentMethod = 'card', rules = null, at = null }) {
  const code = String(currency || '').toUpperCase();
  if (!isValidCurrencyCode(code)) {
    const err = new Error(`Unknown currency: ${currency}`);
    err.code = 'pricing_unknown_currency';
    throw err;
  }
  const amount = Number(amountMinor);
  if (!Number.isSafeInteger(amount) || amount < 0) {
    const err = new Error('amountMinor must be a non-negative integer of minor units');
    err.code = 'pricing_invalid_amount';
    throw err;
  }
  const rule = findRule(rules, { channel, country, currency: code, at });
  if (!rule) {
    const err = new Error(`No active pricing rule for channel: ${channel}`);
    err.code = 'pricing_rule_missing';
    throw err;
  }
  const stripeTaxCode = resolveStripeTaxCode(rule.taxCategory);
  let feeMinor;
  if (rule.feeType === 'flat') {
    if (rule.flatMinorUsd == null) {
      const err = new Error(`Channel ${channel} has no registry price yet`);
      err.code = 'pricing_unpriced_channel';
      throw err;
    }
    feeMinor = scaleUsdMinor(rule.flatMinorUsd, code);
  } else if (rule.feeType === 'band') {
    // Calculator shows the band ceiling; the agent-set spread is quoted at
    // transaction time and snapshotted then.
    feeMinor = Math.floor((amount * (rule.maxRateBps || 0)) / 10000);
  } else {
    feeMinor = Math.round((amount * (rule.rateBps || 0)) / 10000);
    const min = scaleUsdMinor(rule.minMinorUsd, code);
    const max = scaleUsdMinor(rule.maxMinorUsd, code);
    if (min != null && amount > 0) feeMinor = Math.max(feeMinor, min);
    if (max != null) feeMinor = Math.min(feeMinor, max);
    feeMinor = Math.min(feeMinor, amount);
  }
  const cashbackMinor = Math.min(
    Math.floor((amount * CASHBACK.rateBps) / 10000),
    Math.floor((feeMinor * CASHBACK.capNumerator) / CASHBACK.capDenominator),
  );
  const customerPaysMinor = rule.payer === 'customer' && rule.feeType === 'flat'
    ? feeMinor : amount;
  const sellerReceivesMinor = rule.payer === 'seller' ? amount - feeMinor : amount;
  return Object.freeze({
    channel, currency: code, country: country || null, paymentMethod,
    amountMinor: amount,
    feeMinor, feePayer: rule.payer, feeType: rule.feeType,
    rateBps: rule.rateBps, maxRateBps: rule.maxRateBps || null,
    customerPaysMinor, sellerReceivesMinor,
    oxsteedKeepsMinor: feeMinor,
    cashbackMinor,
    stripeTaxCode, taxCategory: rule.taxCategory,
    ruleVersion: rule.version, registryVersion: REGISTRY_VERSION,
    payoutTiming: 'after_completion',
  });
}

function verifyPrice({ required = false, firstRequired = false, paymentMethod = 'card' } = {}) {
  if (required && firstRequired) return { ...VERIFY_PRICING, priceMinorUsd: 0, reason: 'first_required_free' };
  if (paymentMethod === 'oxsteed_credit') {
    return { ...VERIFY_PRICING, priceMinorUsd: VERIFY_PRICING.optionalCreditMinorUsd, reason: 'optional_credit' };
  }
  return { ...VERIFY_PRICING, priceMinorUsd: VERIFY_PRICING.optionalMinorUsd, reason: 'optional' };
}

// Public payload: exact rates published (D-P1). Invite-only rules are
// omitted entirely under control-state (D-2472): unseen, not teaser-priced.
function publicRegistry(rules = null) {
  const source = rules || SEED_RULES;
  return {
    registryVersion: REGISTRY_VERSION,
    personas: PERSONAS,
    verify: VERIFY_PRICING,
    cashback: CASHBACK,
    rules: source.filter((r) => r.status === 'active' && !r.inviteOnly).map((r) => ({
      channel: r.channel, persona: r.persona, feeType: r.feeType,
      rateBps: r.rateBps, maxRateBps: r.maxRateBps || null,
      flatMinorUsd: r.inviteOnly ? null : r.flatMinorUsd,
      minMinorUsd: r.inviteOnly ? null : r.minMinorUsd,
      maxMinorUsd: r.maxMinorUsd, payer: r.payer,
      country: r.country, currency: r.currency,
      inviteOnly: Boolean(r.inviteOnly), version: r.version,
      effectiveFrom: r.effectiveFrom,
    })),
  };
}

module.exports = {
  REGISTRY_VERSION, STRIPE_TAX_CODES, resolveStripeTaxCode,
  VERIFY_PRICING, CASHBACK, PERSONAS, SEED_RULES,
  scaleUsdMinor, findRule, quote, verifyPrice, publicRegistry,
};
