'use strict';

/**
 * Load cooling and payout security cool-down (D-1573, D-1574).
 *
 * Money added by card or bank cannot leave the wallet until it cools:
 * 72 h (starter), 48 h (growing) or 24 h (established); bank-debit loads
 * (ACH, SEPA, ACSS, Bacs, AU BECS) always cool for the 168 h return
 * window. After a new payout destination is added, every cash-out waits
 * a 24 h security cool-down.
 *
 * Tiers (all thresholds are environment-tunable):
 *   starter      new account (< 30 days) or identity not verified
 *   growing      30+ days with a verified identity
 *   established  90+ days, verified identity, Credit KYC tier >= 2, and no
 *                card/bank chargeback opened against them in 180 days
 *
 * This module lives apart from `starterLimits` on purpose: the starter
 * limits themselves (item 73) belong to another slice of the same build,
 * and sharing the file would collide at merge. Only the cooling rules
 * this slice owns live here.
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
    coolingHours: {
      starter: num('OXSTEED_CREDIT_LOAD_COOLING_STARTER_HOURS', 72),
      growing: num('OXSTEED_CREDIT_LOAD_COOLING_GROWING_HOURS', 48),
      established: num('OXSTEED_CREDIT_LOAD_COOLING_ESTABLISHED_HOURS', 24),
    },
    bankCoolingHours: num('OXSTEED_CREDIT_LOAD_COOLING_BANK_HOURS', 168),
    securityCooldownHours: num('OXSTEED_CREDIT_PAYOUT_SECURITY_COOLDOWN_HOURS', 24),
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
          AND opened_at > NOW() - ($2::int * INTERVAL '1 day')`,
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

/**
 * D-1573: money loaded by card or bank cannot leave the wallet (cash-out,
 * transfer to another member, settlement) until it cools. Returns the
 * amount still cooling and when the oldest part becomes free.
 *
 * Slice C (D-1598): the 168 h bank window covers every bank debit in the
 * Slice A method table (ACH, SEPA, ACSS, Bacs, AU BECS), not just
 * `us_bank_account`. A SEPA load used to cool for only 24-72 h because
 * the query keyed the long window on the ACH type alone.
 */
async function coolingAmount(client, { customerId, currencyCode, tier }) {
  const cfg = config();
  const hours = cfg.coolingHours[tier] ?? cfg.coolingHours.starter;
  const { BANK_DEBIT_TYPES } = require('../stripePaymentMethodTypes');
  const { rows } = await client.query(
    `SELECT COALESCE(SUM(amount_cents), 0)::bigint AS n,
            MIN(updated_at + (CASE WHEN payment_method_type = ANY($5::text[])
                  THEN $4::int ELSE $3::int END) * INTERVAL '1 hour') AS free_at
       FROM oxsteed_credit_topups
      WHERE customer_id = $1 AND currency_code = $2 AND status = 'completed'
        AND updated_at > NOW() - (CASE WHEN payment_method_type = ANY($5::text[])
              THEN $4::int ELSE $3::int END) * INTERVAL '1 hour'`,
    [customerId, currencyCode, Math.round(hours), Math.round(cfg.bankCoolingHours), [...BANK_DEBIT_TYPES]],
  );
  return { coolingCents: Number(rows[0]?.n || 0), freeAt: rows[0]?.free_at || null, hours };
}

async function assertLoadCooled(client, { customerId, amountCents, currencyCode }) {
  const tier = await tierFor(client, customerId);
  const { coolingCents, freeAt } = await coolingAmount(client, { customerId, currencyCode, tier });
  if (!coolingCents) return;
  const { rows } = await client.query(
    `SELECT COALESCE(SUM(balance_cents - COALESCE(reserved_cents, 0)), 0)::bigint AS n
       FROM oxsteed_credit_accounts
      WHERE account_type = 'customer_wallet' AND customer_id = $1 AND currency_code = $2`,
    [customerId, currencyCode],
  );
  const movable = Math.max(0, Number(rows[0]?.n || 0) - coolingCents);
  if (Number(amountCents) > movable) {
    throw new AppError('Recently added money can be sent a little later', 409, 'credit_recent_load_cooling', {
      movableCents: String(movable),
      coolingCents: String(coolingCents),
      availableAt: freeAt ? new Date(freeAt).toISOString() : null,
    });
  }
}

/**
 * D-1574: after a new payout destination is added, every cash-out waits a
 * security cool-down (the owner is alerted at once and can react).
 * Direct guard for callers that need a hard rejection. The cash-out
 * request path enforces the same window as an availability delay on the
 * first payout instead (loadPayableDestination), so the unverified
 * destination error keeps precedence and a new destination never freezes
 * cash-outs to proven ones.
 */
async function assertPayoutSecurityCooldown(client, { userId }) {
  const hours = config().securityCooldownHours;
  if (!hours) return;
  const { rows } = await client.query(
    `SELECT MAX(created_at) + ($2::int * INTERVAL '1 hour') AS until
       FROM credit_payout_destinations
      WHERE user_id = $1 AND created_at > NOW() - ($2::int * INTERVAL '1 hour')`,
    [userId, Math.round(hours)],
  );
  const until = rows[0]?.until;
  if (until) {
    throw new AppError('Cash-out to a new payout account opens shortly', 409, 'cashout_security_cooldown', {
      availableAt: new Date(until).toISOString(),
    });
  }
}

module.exports = {
  TIERS,
  config,
  tierFromFacts,
  tierFor,
  coolingAmount,
  assertLoadCooled,
  assertPayoutSecurityCooldown,
};
