'use strict';

/**
 * Starter limits that grow with tenure and verification (#73, D-1564).
 *
 * Everyone sees the same screens; only the numbers differ. There is no
 * "restricted mode" wording: a request above the current limit gets the
 * normal limit message with the current numbers.
 *
 * Tiers (all thresholds are environment-tunable):
 *   starter      new account (< 30 days) or identity not verified
 *   growing      30+ days with a verified identity
 *   established  90+ days, verified identity, Credit KYC tier >= 2, and no
 *                card/bank chargeback opened against them in 180 days
 *
 * Each tier scales the base limit data (credit_limit_rules) by a factor:
 * starter 25%, growing 50%, established 100%.
 *
 * Cooling rules (#52 load cooling, #13 payout security cool-down) are NOT
 * here; they belong to other slices of the same build.
 */

const pool = require('../../db');
const AppError = require('../../utils/appError');

const num = (name, fallback) => {
  const v = Number.parseFloat(process.env[name]);
  return Number.isFinite(v) && v >= 0 ? v : fallback;
};

function config() {
  return {
    growingDays: num('OXSTEED_CREDIT_TIER_GROWING_DAYS', 30),
    establishedDays: num('OXSTEED_CREDIT_TIER_ESTABLISHED_DAYS', 90),
    chargebackLookbackDays: num('OXSTEED_CREDIT_TIER_CHARGEBACK_LOOKBACK_DAYS', 180),
    factors: {
      starter: Math.min(1, num('OXSTEED_CREDIT_TIER_STARTER_FACTOR', 0.25)),
      growing: Math.min(1, num('OXSTEED_CREDIT_TIER_GROWING_FACTOR', 0.5)),
      established: 1,
    },
  };
}

const TIERS = Object.freeze(['starter', 'growing', 'established']);

/** Pure tier rule from facts. */
function tierFromFacts({ createdAt, diditVerified, kycTier = 0, recentChargebacks = 0 }, now = Date.now()) {
  const cfg = config();
  const created = createdAt ? new Date(createdAt).getTime() : NaN;
  const ageDays = Number.isFinite(created) ? (now - created) / 86_400_000 : 0;
  if (!diditVerified || ageDays < cfg.growingDays) return 'starter';
  if (ageDays >= cfg.establishedDays && Number(kycTier) >= 2 && Number(recentChargebacks) === 0) return 'established';
  return 'growing';
}

async function factsFor(client, userId) {
  const db = client || pool;
  const { rows } = await db.query(
    'SELECT created_at, didit_status FROM users WHERE id = $1',
    [userId],
  );
  const user = rows[0] || {};
  let kycTier = 0;
  try {
    const { getCustomerVerificationTier } = require('../identityVerificationService');
    kycTier = Number((await getCustomerVerificationTier(db, userId))?.tier || 0);
  } catch {
    kycTier = 0;
  }
  let recentChargebacks = 0;
  try {
    const { rows: cb } = await db.query(
      `SELECT COUNT(*)::int AS n FROM oxsteed_credit_disputes
        WHERE customer_id = $1 AND dispute_type = 'chargeback'
          AND created_at > NOW() - ($2::int * INTERVAL '1 day')`,
      [userId, config().chargebackLookbackDays],
    );
    recentChargebacks = Number(cb[0]?.n || 0);
  } catch {
    // Unknown chargeback history never promotes anyone.
    recentChargebacks = 1;
  }
  return {
    createdAt: user.created_at || null,
    diditVerified: String(user.didit_status || '').toLowerCase() === 'verified',
    kycTier,
    recentChargebacks,
  };
}

async function tierFor(client, userId) {
  if (!userId) return 'starter';
  return tierFromFacts(await factsFor(client, userId));
}

function scaleLimit(baseMinor, tier) {
  const factor = config().factors[tier] ?? config().factors.starter;
  return Math.floor(Number(baseMinor) * factor);
}

/** The scaled limit for one person (limit data x tier factor). */
async function personalLimitMinor(client, userId, limitKey, scope) {
  const { resolveLimitMinor } = require('./limitRules');
  const tier = await tierFor(client, userId);
  return { tier, limit: scaleLimit(resolveLimitMinor(limitKey, scope), tier) };
}

/**
 * #73: a new card/bank load must fit today's personal issuance limit,
 * counting loads already completed, pending or still clearing.
 */
async function assertTopupWithinPersonalLimit(client, { customerId, amountCents, currencyCode }) {
  const { tier, limit } = await personalLimitMinor(client, customerId, 'daily_customer_issuance', { currency: currencyCode });
  const { rows } = await client.query(
    `SELECT COALESCE(SUM(amount_cents), 0)::bigint AS n FROM oxsteed_credit_topups
      WHERE customer_id = $1 AND currency_code = $2
        AND status IN ('pending', 'processing', 'completed')
        AND funded_by_business_id IS NULL
        AND created_at >= CURRENT_DATE`,
    [customerId, currencyCode],
  );
  const used = Number(rows[0]?.n || 0);
  if (used + Number(amountCents) > limit) {
    throw new AppError('Daily add-money limit reached', 409, 'credit_daily_issuance_limit', {
      issuedTodayCents: String(used),
      requestedCents: String(amountCents),
      maxDailyIssuanceCents: String(limit),
      remainingCents: String(Math.max(0, limit - used)),
      tier,
    });
  }
}

module.exports = {
  TIERS,
  config,
  tierFromFacts,
  tierFor,
  scaleLimit,
  personalLimitMinor,
  assertTopupWithinPersonalLimit,
};
