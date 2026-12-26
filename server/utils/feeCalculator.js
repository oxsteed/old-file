/**
 * OxSteed Fee Calculator
 * Single source of truth for all platform fees.
 * Import this anywhere fees are calculated - never hardcode fees elsewhere.
 *
 * Payment model: Stripe Connect direct charges on helper's connected account.
 * Helper is merchant of record. OxSteed collects revenue via application_fee.
 * Card processing fees and chargebacks are the helper's responsibility.
 */

// ─── Fee Constants ────────────────────────────────────────────
// Rates come from the pricing registry (server/pricing/pricingRegistry.js),
// the single pricing truth. Do not reintroduce literals here.
const { currentRule } = require('../pricing/pricingRegistry');

// Tier 3 / QR application fee, read from the active registry rule on
// every calculation so an approved pricing draft changes the charge,
// the public page and the quote together (D-2487). Seed rules are the
// fallback until the DB cache warms at startup.
function tier3Rule(channel = 'job') {
  const rule = currentRule(channel, { currency: 'USD' });
  return {
    platform_pct: (rule.rateBps || 0) / 10000,
    platform_min: rule.minMinorUsd || 0,
    platform_cap_pct: rule.maxRateBps == null ? null : rule.maxRateBps / 10000,
    description: 'OxSteed Protection - coordinated card payment with dispute mediation',
  };
}

/**
 * Calculate fees for a Tier 3 OxSteed Protection job.
 *
 * Direct-charge model:
 *   - Customer is charged `jobValueCents` on the helper's connected account.
 *   - OxSteed's `application_fee_amount` = the registry job rate (with its minimum).
 *   - Stripe deducts card processing fees from the helper's charge.
 *   - Helper receives: jobValueCents - application_fee - stripe_processing_fee.
 *   - OxSteed receives: application_fee (deposited to platform account).
 *
 * @param {number} jobValueCents - Agreed job value in cents (what the customer pays)
 * @returns {object} Full fee breakdown in cents
 */
exports.calculateTier3Fees = (jobValueCents, channel = 'job') => {
  if (!jobValueCents || jobValueCents <= 0) {
    throw new Error('Job value must be a positive number.');
  }

  const f = tier3Rule(channel);

  // Registry rate with its USD minimum, capped at the charge itself:
  // an application fee can never exceed the amount Stripe carries,
  // matching the pricing quote engine to the minor unit.
  let platformFeeCents = Math.max(f.platform_min, Math.round(jobValueCents * f.platform_pct));
  if (f.platform_cap_pct != null) {
    platformFeeCents = Math.min(platformFeeCents, Math.floor(jobValueCents * f.platform_cap_pct));
  }
  platformFeeCents = Math.min(jobValueCents, platformFeeCents);

  // Effective take rate (before Stripe processing fees)
  const effectiveTakeRatePct =
    (platformFeeCents / jobValueCents) * 100;

  return {
    job_value_cents:         jobValueCents,
    platform_fee_cents:      platformFeeCents,
    application_fee_cents:   platformFeeCents,  // same thing - platform fee IS the application fee
    customer_charged_cents:  jobValueCents,
    effective_take_rate_pct: parseFloat(effectiveTakeRatePct.toFixed(2)),

    // Human-readable (dollars)
    display: {
      job_value:        `$${(jobValueCents / 100).toFixed(2)}`,
      platform_fee:     `$${(platformFeeCents / 100).toFixed(2)}`,
      customer_charged: `$${(jobValueCents / 100).toFixed(2)}`,
      take_rate:        `${effectiveTakeRatePct.toFixed(1)}%`,
    },
  };
};

/**
 * Get subscription price in cents for a given plan slug.
 * @param {'pro'} planSlug
 */
exports.getSubscriptionPrice = (planSlug) => {
  if (planSlug !== 'pro') throw new Error(`Unknown plan slug: ${planSlug}`);
  return currentRule('pro_subscription', { currency: 'USD' }).flatMinorUsd;
};

/**
 * Validate a fee breakdown returned from the database matches
 * what the calculator expects - used before capturing payment.
 */
exports.validateFeeBreakdown = (storedBreakdown, jobValueCents) => {
  const expected = exports.calculateTier3Fees(jobValueCents);
  const discrepancies = [];

  if (storedBreakdown.platform_fee_cents !== expected.platform_fee_cents) {
    discrepancies.push({
      field: 'platform_fee_cents',
      stored: storedBreakdown.platform_fee_cents,
      expected: expected.platform_fee_cents,
    });
  }

  return {
    valid: discrepancies.length === 0,
    discrepancies,
    expected,
  };
};

exports.tier3Rule = tier3Rule;

/**
 * Apply a platform-credit discount (referral/promo credit) to a job payment.
 *
 * The discount is funded by the PLATFORM out of its own fee, never by the
 * helper (P2-6-F09). Fees are computed on the gross job value; the helper's
 * net (gross minus platform fee minus Stripe processing) is identical with
 * or without the discount.
 *
 * Fail-closed bounds:
 * - the discount can never exceed the platform's fee on the job (the
 *   platform cannot fund more than it earns; applicationFeeCents >= 0);
 * - the customer charge never drops below the $0.50 Stripe minimum.
 *
 * @param {object} args
 * @param {number} args.rawJobValueCents - agreed gross job value
 * @param {number} args.availableCreditCents - customer's spendable credit balance
 * @param {number} args.platformFeeCents - platform fee computed on the GROSS value
 * @param {number} args.applicationFeeCents - Stripe application fee on the GROSS value
 * @returns {{ appliedCreditCents: number, chargeCents: number, applicationFeeCents: number }}
 */
exports.applyPlatformFundedDiscount = ({
  rawJobValueCents,
  availableCreditCents,
  platformFeeCents,
  applicationFeeCents,
}) => {
  const raw = Math.max(0, Math.round(Number(rawJobValueCents) || 0));
  const available = Math.max(0, Math.round(Number(availableCreditCents) || 0));
  const platformFee = Math.max(0, Math.round(Number(platformFeeCents) || 0));
  const applicationFee = Math.max(0, Math.round(Number(applicationFeeCents) || 0));
  if (raw <= 0) throw new Error('Job value must be a positive number.');
  const appliedCreditCents = Math.min(available, Math.max(0, raw - 50), platformFee);
  return {
    appliedCreditCents,
    chargeCents: raw - appliedCreditCents,
    applicationFeeCents: Math.max(0, applicationFee - appliedCreditCents),
  };
};
