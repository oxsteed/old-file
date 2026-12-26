'use strict';
/**
 * OxSteed pricing registry: the single server-side pricing truth
 * (D-2487, pricing-truth review 2026-12-22).
 *
 * Long-term system: every published OxSteed fee is defined once here,
 * versioned and effective-dated in pricing_rules, and the charge paths
 * that can read it synchronously (job/QR Tier-3 fee, food and invoice
 * application fees, delivery platform fee, verification price, station
 * cash-out band) read the same active rules through currentRule().
 * pricingService.loadRules() refreshes the in-process cache from the DB
 * at startup, on every public/quote/admin read, and after an approval,
 * so an approved draft changes the public page, quotes and those charge
 * paths together instead of only the page. Channels whose exact price
 * is set per transaction (consultant assigned cut, station spread,
 * featured placement) publish their default/band here and must show the
 * exact assigned value before the user confirms; they are never
 * presented as a fixed exact rate.
 *
 * Money is integer minor units. Rates are basis points. Flat and
 * minimum amounts are USD-denominated: they are never silently
 * re-denominated as the same nominal amount in HTG/JPY/KWD. A flat
 * channel quotes only in USD (or in a currency a scoped rule row
 * explicitly prices); a commission minimum applies only in USD unless
 * a scoped rule prices that currency. No FX rate is invented here.
 */
const { isValidCurrencyCode } = require('../utils/currencyPrecision');
const { bpsOf } = require('../validation/money');
const { PRO_PLAN } = require('../validation/pricingPlans');

const REGISTRY_VERSION = 2;

const STRIPE_TAX_CODES = Object.freeze({
  service: 'txcd_20030000',
  product: 'txcd_99999999',
  retail: 'txcd_99999999',
  food: 'txcd_40060003',
  verify: 'txcd_10000000',
  station: 'txcd_00000000',
  featured: 'txcd_10701000',
  subscription: 'txcd_10000000',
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

const VERIFY_PRICING = Object.freeze({
  optionalMinorUsd: 100,
  optionalCreditMinorUsd: 90,
  firstRequiredMinorUsd: 0,
  currency: 'USD',
});

// Headline Bonus Credit cashback. The cashback service may pay less
// (config, eligibility, merchant funding) or more (loyalty tiers), so
// quotes label this an estimate, never a promise.
const CASHBACK = Object.freeze({ rateBps: 500, capNumerator: 1, capDenominator: 3 });

const PERSONAS = Object.freeze([
  'customers', 'helpers', 'businesses', 'restaurants', 'retail', 'stations', 'verify',
]);

const PAYMENT_METHODS = Object.freeze(['card', 'oxsteed_credit', 'cash', 'offline']);

// Agreed launch numbers (Emile, 2026-12-22): jobs 7.1% with a $1
// minimum, capped at 15% of the job amount so small jobs are never
// eaten by the minimum; QR 0% at launch as promised, charged at 0;
// logistics disclosed 10% default markup; delivery 12% disclosed;
// consulting is the consultant's actual assigned cut (20% default),
// never fake plan tiers; food/retail 0.
const SEED_RULES = Object.freeze([
  { channel: 'job', persona: 'helpers', taxCategory: 'service', feeType: 'commission', rateBps: 710, maxRateBps: 1500, flatMinorUsd: null, minMinorUsd: 100, maxMinorUsd: null, payer: 'seller', cashbackEligible: true, payoutTiming: 'after_completion' },
  { channel: 'qr', persona: 'businesses', taxCategory: 'service', feeType: 'commission', rateBps: 0, flatMinorUsd: null, minMinorUsd: null, maxMinorUsd: null, payer: 'seller', cashbackEligible: false, payoutTiming: 'card_settlement' },
  { channel: 'consulting', persona: 'businesses', taxCategory: 'service', feeType: 'commission', rateBps: 2000, flatMinorUsd: null, minMinorUsd: null, maxMinorUsd: null, payer: 'seller', cashbackEligible: false, payoutTiming: 'after_completion', isDefaultRate: true },
  { channel: 'food', persona: 'restaurants', taxCategory: 'food', feeType: 'commission', rateBps: 0, flatMinorUsd: null, minMinorUsd: null, maxMinorUsd: null, payer: 'seller', cashbackEligible: true, payoutTiming: 'card_settlement' },
  { channel: 'retail', persona: 'retail', taxCategory: 'retail', feeType: 'commission', rateBps: 0, flatMinorUsd: null, minMinorUsd: null, maxMinorUsd: null, payer: 'seller', cashbackEligible: true, payoutTiming: 'card_settlement' },
  { channel: 'invoice', persona: 'businesses', taxCategory: 'service', feeType: 'commission', rateBps: 0, flatMinorUsd: null, minMinorUsd: null, maxMinorUsd: null, payer: 'seller', cashbackEligible: false, payoutTiming: 'card_settlement' },
  { channel: 'delivery', persona: 'businesses', taxCategory: 'service', feeType: 'commission', rateBps: 1200, flatMinorUsd: null, minMinorUsd: 299, maxMinorUsd: null, payer: 'customer', cashbackEligible: false, payoutTiming: 'after_completion' },
  { channel: 'logistics', persona: 'businesses', taxCategory: 'service', feeType: 'commission', rateBps: 1000, flatMinorUsd: null, minMinorUsd: null, maxMinorUsd: null, payer: 'customer', cashbackEligible: false, payoutTiming: 'after_completion', isDefaultRate: true },
  { channel: 'verify_optional', persona: 'verify', taxCategory: 'verify', feeType: 'flat', rateBps: null, flatMinorUsd: VERIFY_PRICING.optionalMinorUsd, minMinorUsd: null, maxMinorUsd: null, payer: 'customer', cashbackEligible: false, payoutTiming: 'immediate' },
  { channel: 'verify_optional_credit', persona: 'verify', taxCategory: 'verify', feeType: 'flat', rateBps: null, flatMinorUsd: VERIFY_PRICING.optionalCreditMinorUsd, minMinorUsd: null, maxMinorUsd: null, payer: 'customer', cashbackEligible: false, payoutTiming: 'immediate' },
  { channel: 'verify_first_required', persona: 'verify', taxCategory: 'verify', feeType: 'flat', rateBps: null, flatMinorUsd: 0, minMinorUsd: null, maxMinorUsd: null, payer: 'customer', cashbackEligible: false, payoutTiming: 'immediate' },
  { channel: 'station_cashout', persona: 'stations', taxCategory: 'station', feeType: 'band', rateBps: null, flatMinorUsd: null, minMinorUsd: null, maxMinorUsd: null, maxRateBps: 100, payer: 'customer', cashbackEligible: false, payoutTiming: 'at_station', isDefaultRate: true },
  // Unpriced until an admin draft sets a price; omitted from the public
  // registry while unpriced (orderable-only: never tease a price that
  // cannot be bought).
  { channel: 'featured_placement', persona: 'businesses', taxCategory: 'featured', feeType: 'flat', rateBps: null, flatMinorUsd: null, minMinorUsd: null, maxMinorUsd: null, payer: 'seller', cashbackEligible: false, payoutTiming: 'immediate' },
  { channel: 'pro_subscription', persona: 'helpers', taxCategory: 'subscription', feeType: 'flat', rateBps: null, flatMinorUsd: PRO_PLAN.monthlyMinorUsd, minMinorUsd: null, maxMinorUsd: null, payer: 'seller', inviteOnly: true, cashbackEligible: false, payoutTiming: 'immediate' },
  { channel: 'pro_subscription_yearly', persona: 'helpers', taxCategory: 'subscription', feeType: 'flat', rateBps: null, flatMinorUsd: PRO_PLAN.yearlyMinorUsd, minMinorUsd: null, maxMinorUsd: null, payer: 'seller', inviteOnly: true, cashbackEligible: false, payoutTiming: 'immediate' },
  { channel: 'templates', persona: 'businesses', taxCategory: 'service', feeType: 'flat', rateBps: null, flatMinorUsd: 0, minMinorUsd: null, maxMinorUsd: null, payer: 'seller', cashbackEligible: false, payoutTiming: 'immediate' },
].map((r) => Object.freeze({
  country: null, currency: null, version: REGISTRY_VERSION, status: 'active',
  effectiveFrom: '2026-12-22T00:00:00.000Z', effectiveTo: null,
  maxRateBps: null, inviteOnly: false, isDefaultRate: false, ...r,
  stripeTaxCode: resolveStripeTaxCode(r.taxCategory),
})));

const CHANNEL_META = Object.freeze(Object.fromEntries(
  SEED_RULES.map((r) => [r.channel, Object.freeze({
    cashbackEligible: r.cashbackEligible,
    payoutTiming: r.payoutTiming,
    isDefaultRate: r.isDefaultRate,
  })]),
));

function isEffective(rule, at) {
  const when = at ? new Date(at).getTime() : Date.now();
  if (!Number.isFinite(when)) return false;
  if (rule.effectiveFrom && new Date(rule.effectiveFrom).getTime() > when) return false;
  if (rule.effectiveTo && new Date(rule.effectiveTo).getTime() <= when) return false;
  return true;
}

function findRule(rules, { channel, country = null, currency = null, at = null }) {
  const candidates = (rules || SEED_RULES).filter((r) => (
    r.channel === channel
    && (r.status === 'active' || r.status === 'superseded')
    && isEffective(r, at)
    && (!r.country || r.country === country)
    && (!r.currency || r.currency === currency)
  ));
  const score = (r) => (r.country && country && r.country === country ? 2 : 0)
    + (r.currency && currency && r.currency === currency ? 1 : 0);
  candidates.sort((a, b) => score(b) - score(a) || (b.version || 0) - (a.version || 0));
  return candidates[0] || null;
}

// In-process cache of DB rules for synchronous charge paths. Seed rules
// are the fallback until the first successful DB load; a failed load
// never replaces a good cache with seeds (money fails closed on stale
// truth rather than silently reverting an approved rate).
let activeRulesCache = null;
let activeRulesCacheAt = 0;
function setActiveRules(rules) {
  if (Array.isArray(rules) && rules.length) {
    activeRulesCache = rules;
    activeRulesCacheAt = Date.now();
  }
}
function activeRules() { return activeRulesCache || SEED_RULES; }
function activeRulesAgeMs() { return activeRulesCache ? Date.now() - activeRulesCacheAt : Infinity; }
function currentRule(channel, opts = {}) {
  return findRule(activeRules(), { channel, ...opts })
    || findRule(SEED_RULES, { channel, ...opts });
}

function pricingError(message, code) {
  const err = new Error(message);
  err.code = code;
  return err;
}

/**
 * One quote engine for the pricing page, checkout preview, receipt and
 * seller payout preview. Split semantics by payer, so the three legs
 * always reconcile:
 *  - seller commission: customer pays amount, seller gets amount-fee.
 *  - customer commission (delivery): customer pays amount+fee.
 *  - flat customer price (verify): customer pays the flat price.
 *  - band (station cash-out): customer hands over amount of Credit and
 *    receives amount-fee in cash at the band ceiling; the exact spread
 *    is quoted by the station before confirm.
 * The fee never exceeds the amount on seller-paid channels, matching
 * the application-fee cap Stripe enforces.
 */
function quote({ channel, amountMinor, currency = 'USD', country = null, paymentMethod = 'card', rules = null, at = null }) {
  const code = String(currency || '').toUpperCase();
  if (!isValidCurrencyCode(code)) throw pricingError(`Unknown currency: ${currency}`, 'pricing_unknown_currency');
  if (country != null && country !== '' && !/^[A-Z]{2}$/.test(String(country))) {
    throw pricingError(`Unknown country: ${country}`, 'pricing_unknown_country');
  }
  if (!PAYMENT_METHODS.includes(paymentMethod)) {
    throw pricingError(`Unknown payment method: ${paymentMethod}`, 'pricing_unknown_payment_method');
  }
  const amount = typeof amountMinor === 'number' ? amountMinor
    : typeof amountMinor === 'string' && /^\d+$/.test(amountMinor) ? Number(amountMinor) : NaN;
  if (!Number.isSafeInteger(amount) || amount < 0) {
    throw pricingError('amountMinor must be a non-negative integer of minor units', 'pricing_invalid_amount');
  }
  const rule = findRule(rules, { channel, country: country || null, currency: code, at });
  if (!rule) throw pricingError(`No active pricing rule for channel: ${channel}`, 'pricing_rule_missing');
  const meta = CHANNEL_META[channel] || {};
  const stripeTaxCode = resolveStripeTaxCode(rule.taxCategory);
  const safeAmount = (value) => {
    if (!Number.isSafeInteger(value) || value < 0) {
      throw pricingError('Quoted amount exceeds safe minor-unit range', 'pricing_invalid_amount');
    }
    return value;
  };
  const feeAtRate = (rate, rounding) => {
    if (!Number.isSafeInteger(rate) || rate < 0 || rate > 10000) {
      throw pricingError('Pricing rate is unavailable', 'pricing_registry_unavailable');
    }
    return safeAmount(bpsOf(amount, rate, rounding));
  };
  const boundsApply = rule.feeType === 'commission' && (code === 'USD' || rule.currency === code);
  const minimumFeeMinor = boundsApply && rule.minMinorUsd != null ? safeAmount(rule.minMinorUsd) : null;
  const maximumFeeMinor = boundsApply && rule.maxMinorUsd != null ? safeAmount(rule.maxMinorUsd) : null;
  let feeMinor;
  let minimumFeeApplied = false;
  let feeCapped = false;
  if (rule.feeType === 'flat') {
    if (rule.flatMinorUsd == null) {
      throw pricingError(`Channel ${channel} has no registry price yet`, 'pricing_unpriced_channel');
    }
    if (rule.flatMinorUsd > 0 && code !== 'USD' && rule.currency !== code) {
      throw pricingError(`Channel ${channel} is priced in USD only`, 'pricing_currency_not_supported');
    }
    feeMinor = safeAmount(rule.flatMinorUsd);
  } else if (rule.feeType === 'band') {
    feeMinor = feeAtRate(rule.maxRateBps ?? 0, 'down');
  } else {
    feeMinor = feeAtRate(rule.rateBps ?? 0, 'half_up');
    // USD-denominated minimum/maximum apply in USD, or in the currency
    // a scoped rule explicitly prices. Never nominal-scaled.
    if (minimumFeeMinor != null && amount > 0 && feeMinor < minimumFeeMinor) {
      feeMinor = minimumFeeMinor;
      minimumFeeApplied = true;
    }
    if (maximumFeeMinor != null) feeMinor = Math.min(feeMinor, maximumFeeMinor);
    // Rate cap (jobs: fee never exceeds 15% of the job amount, so the
    // $1 minimum cannot eat a small job).
    if (rule.maxRateBps != null) {
      const capped = feeAtRate(rule.maxRateBps, 'down');
      if (feeMinor > capped) { feeMinor = capped; feeCapped = true; }
    }
    if (rule.payer === 'seller') feeMinor = Math.min(feeMinor, amount);
  }
  const cashbackEligible = Boolean(meta.cashbackEligible)
    && (paymentMethod === 'card' || paymentMethod === 'oxsteed_credit');
  const cashbackMinor = cashbackEligible
    ? Math.min(
      feeAtRate(CASHBACK.rateBps, 'down'),
      Number(BigInt(feeMinor) * BigInt(CASHBACK.capNumerator) / BigInt(CASHBACK.capDenominator)),
    )
    : 0;
  let customerPaysMinor;
  let sellerReceivesMinor;
  if (rule.feeType === 'flat' && rule.payer === 'customer') {
    customerPaysMinor = feeMinor;
    sellerReceivesMinor = 0;
  } else if (rule.feeType === 'band') {
    customerPaysMinor = amount;
    sellerReceivesMinor = amount - feeMinor;
  } else if (rule.payer === 'customer') {
    customerPaysMinor = safeAmount(amount + feeMinor);
    sellerReceivesMinor = amount;
  } else {
    customerPaysMinor = amount;
    sellerReceivesMinor = amount - feeMinor;
  }
  return Object.freeze({
    channel, currency: code, country: country || null, paymentMethod,
    amountMinor: amount,
    feeMinor, feePayer: rule.payer, feeType: rule.feeType,
    rateBps: rule.rateBps, maxRateBps: rule.maxRateBps ?? null,
    isDefaultRate: Boolean(meta.isDefaultRate),
    minimumFeeApplied, feeCapped,
    capRateBps: rule.maxRateBps ?? null,
    minimumFeeMinorUsd: rule.minMinorUsd,
    minimumFeeMinor, minimumFeeCurrency: minimumFeeMinor == null ? null : code,
    maximumFeeMinor, maximumFeeCurrency: maximumFeeMinor == null ? null : code,
    customerPaysMinor, sellerReceivesMinor,
    oxsteedKeepsMinor: feeMinor,
    cashbackMinor, cashbackIsEstimate: true,
    stripeTaxCode, taxCategory: rule.taxCategory,
    ruleVersion: rule.version, registryVersion: REGISTRY_VERSION,
    payoutTiming: meta.payoutTiming || 'after_completion',
  });
}

function verifyPrice({ required = false, firstRequired = false, paymentMethod = 'card' } = {}) {
  const rules = activeRules();
  const flat = (channel, fallback) => {
    const rule = findRule(rules, { channel, currency: 'USD' });
    return rule && rule.flatMinorUsd != null ? rule.flatMinorUsd : fallback;
  };
  const pricing = {
    optionalMinorUsd: flat('verify_optional', VERIFY_PRICING.optionalMinorUsd),
    optionalCreditMinorUsd: flat('verify_optional_credit', VERIFY_PRICING.optionalCreditMinorUsd),
    firstRequiredMinorUsd: flat('verify_first_required', 0),
    currency: 'USD',
  };
  if (required && firstRequired) return { ...pricing, priceMinorUsd: pricing.firstRequiredMinorUsd, reason: 'first_required_free' };
  if (paymentMethod === 'oxsteed_credit') {
    return { ...pricing, priceMinorUsd: pricing.optionalCreditMinorUsd, reason: 'optional_credit' };
  }
  return { ...pricing, priceMinorUsd: pricing.optionalMinorUsd, reason: 'optional' };
}

// Public payload: only rules effective right now, invite-only omitted
// entirely, unpriced channels omitted, verify block derived from the
// same rules the page renders (never a second constant).
function publicRegistry(rules = null, at = null) {
  const source = rules || SEED_RULES;
  const visible = source.filter((r) => (
    (r.status === 'active' || r.status === 'superseded')
    && isEffective(r, at)
    && !r.inviteOnly
    && !(r.feeType === 'flat' && r.flatMinorUsd == null)
  ));
  // One row per channel+scope: the highest effective version wins, the
  // same resolution quote() uses.
  const byScope = new Map();
  for (const r of visible) {
    const key = `${r.channel}|${r.country || ''}|${r.currency || ''}`;
    const prev = byScope.get(key);
    if (!prev || (r.version || 0) > (prev.version || 0)) byScope.set(key, r);
  }
  const flat = (channel) => {
    const rule = findRule(source, { channel, currency: 'USD', at });
    return rule ? rule.flatMinorUsd : null;
  };
  return {
    registryVersion: REGISTRY_VERSION,
    personas: PERSONAS,
    verify: {
      optionalMinorUsd: flat('verify_optional'),
      optionalCreditMinorUsd: flat('verify_optional_credit'),
      firstRequiredMinorUsd: flat('verify_first_required'),
      currency: 'USD',
    },
    cashback: { ...CASHBACK, isEstimate: true },
    rules: [...byScope.values()].map((r) => ({
      channel: r.channel, persona: r.persona, feeType: r.feeType,
      rateBps: r.rateBps, maxRateBps: r.maxRateBps ?? null,
      flatMinorUsd: r.flatMinorUsd,
      minMinorUsd: r.minMinorUsd,
      maxMinorUsd: r.maxMinorUsd, payer: r.payer,
      country: r.country, currency: r.currency,
      isDefaultRate: Boolean((CHANNEL_META[r.channel] || {}).isDefaultRate),
      version: r.version,
      effectiveFrom: r.effectiveFrom,
    })),
  };
}

module.exports = {
  REGISTRY_VERSION, STRIPE_TAX_CODES, resolveStripeTaxCode,
  VERIFY_PRICING, CASHBACK, PERSONAS, PAYMENT_METHODS, SEED_RULES, CHANNEL_META,
  isEffective, findRule, quote, verifyPrice, publicRegistry,
  setActiveRules, activeRules, activeRulesAgeMs, currentRule,
};
