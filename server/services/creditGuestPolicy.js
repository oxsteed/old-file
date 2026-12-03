'use strict';

/**
 * Phase 3 — Credit Everywhere: guest risk-limits policy (Emile decision #2).
 *
 * Guest Credit is platform-funded promotional spend: platform_treasury →
 * partner_payable. Caps and velocity are configurable via platform_config.
 *
 * Sessions are bound by a fingerprint (SHA-256 of server session id + IP +
 * user agent). Never trust a client-supplied session id without binding it
 * to the server session on the spend path.
 */

const crypto = require('crypto');
const { AppError } = require('../middleware/errorHandler');
const logger = require('../utils/logger');
const { loadGuestCreditConfig, DEFAULTS } = require('./creditGuestConfig');

// Back-compat constants (defaults); live enforcement uses loadGuestCreditConfig.
const GUEST_MAX_TICKET_CENTS = DEFAULTS.credit_guest_max_ticket_cents;
const GUEST_DAILY_CAP_CENTS = DEFAULTS.credit_guest_daily_cap_cents;
const GUEST_LIFETIME_CAP_CENTS = DEFAULTS.credit_guest_lifetime_cap_cents;

function buildGuestFingerprint({ sessionId, ip, userAgent }) {
  const sid = String(sessionId || '').trim();
  if (!sid) {
    throw new AppError('Guest session is required for guest Credit', 400, 'credit_guest_session_required');
  }
  const material = [sid, String(ip || '').trim(), String(userAgent || '').trim().slice(0, 200)].join('|');
  return crypto.createHash('sha256').update(material).digest('hex');
}

/**
 * Reject client-supplied guest session ids that do not match the server session.
 */
function assertServerBoundGuestSession({ serverSessionId, boundSessionId }) {
  const server = String(serverSessionId || '').trim();
  const bound = String(boundSessionId || '').trim();
  if (!server || !bound || server !== bound) {
    throw new AppError('Guest session must match the server session', 403, 'credit_guest_session_mismatch');
  }
}

async function assertGuestVelocityAllowed(client, { fingerprint, hourlyTxCap }) {
  const { rows } = await client.query(
    `SELECT COUNT(*)::int AS n
       FROM credit_guest_spend_tracking
      WHERE session_fingerprint = $1
        AND last_spend_at > NOW() - INTERVAL '1 hour'`,
    [fingerprint]
  );
  const n = Number(rows[0]?.n || 0);
  if (n >= hourlyTxCap) {
    throw new AppError(
      'Guest Credit velocity limit reached for this session',
      403,
      'credit_guest_velocity_exceeded',
      { hourlyTxCap, recentCount: n }
    );
  }
}

async function assertGuestSpendAllowed(client, { fingerprint, amountCents }) {
  const caps = await loadGuestCreditConfig(client);
  const amount = Number(amountCents);
  if (!Number.isSafeInteger(amount) || amount <= 0) {
    throw new AppError('Amount must be a positive integer number of cents', 400, 'credit_amount_invalid');
  }
  if (amount > caps.maxTicketCents) {
    throw new AppError(
      `Guest Credit is limited to $${(caps.maxTicketCents / 100).toFixed(0)} per order`,
      403,
      'credit_guest_ticket_cap_exceeded',
      { capCents: caps.maxTicketCents }
    );
  }

  await assertGuestVelocityAllowed(client, { fingerprint, hourlyTxCap: caps.hourlyTxCap });

  const { rows } = await client.query(
    `SELECT daily_spent_cents, lifetime_spent_cents
       FROM credit_guest_spend_tracking
      WHERE session_fingerprint = $1 AND spend_date = CURRENT_DATE
      FOR UPDATE`,
    [fingerprint]
  );
  const dailySpent = Number(rows[0]?.daily_spent_cents || 0);
  const { rows: lifetimeRows } = await client.query(
    `SELECT COALESCE(SUM(daily_spent_cents), 0) AS lifetime
       FROM credit_guest_spend_tracking
      WHERE session_fingerprint = $1`,
    [fingerprint]
  );
  const lifetimeSpent = Number(lifetimeRows[0]?.lifetime || 0);

  if (dailySpent + amount > caps.dailyCapCents) {
    throw new AppError(
      `Guest Credit daily limit reached ($${(caps.dailyCapCents / 100).toFixed(0)}/day)`,
      403,
      'credit_guest_daily_cap_exceeded',
      { capCents: caps.dailyCapCents, spentCents: dailySpent }
    );
  }
  if (lifetimeSpent + amount > caps.lifetimeCapCents) {
    throw new AppError(
      'Guest Credit lifetime limit reached for this session',
      403,
      'credit_guest_lifetime_cap_exceeded',
      { capCents: caps.lifetimeCapCents, spentCents: lifetimeSpent }
    );
  }
  return { dailySpent, lifetimeSpent, caps };
}

async function recordGuestSpend(client, { fingerprint, amountCents }) {
  await client.query(
    `INSERT INTO credit_guest_spend_tracking
       (session_fingerprint, spend_date, daily_spent_cents, lifetime_spent_cents, last_spend_at, updated_at)
     VALUES ($1, CURRENT_DATE, $2, $2, NOW(), NOW())
     ON CONFLICT (session_fingerprint, spend_date)
     DO UPDATE SET
       daily_spent_cents = credit_guest_spend_tracking.daily_spent_cents + EXCLUDED.daily_spent_cents,
       lifetime_spent_cents = credit_guest_spend_tracking.lifetime_spent_cents + EXCLUDED.daily_spent_cents,
       last_spend_at = NOW(),
       updated_at = NOW()`,
    [fingerprint, amountCents]
  );
  logger.info('credit_guest_spend.recorded', { fingerprint: fingerprint.slice(0, 12), amountCents });
}

async function getGuestSpendRemaining(client, { fingerprint }) {
  const caps = await loadGuestCreditConfig(client);
  const { rows } = await client.query(
    `SELECT COALESCE(SUM(CASE WHEN spend_date = CURRENT_DATE THEN daily_spent_cents ELSE 0 END), 0) AS daily,
            COALESCE(SUM(daily_spent_cents), 0) AS lifetime
       FROM credit_guest_spend_tracking
      WHERE session_fingerprint = $1`,
    [fingerprint]
  );
  const daily = Number(rows[0]?.daily || 0);
  const lifetime = Number(rows[0]?.lifetime || 0);
  return {
    ticketRemainingCents: caps.maxTicketCents,
    dailyRemainingCents: Math.max(0, caps.dailyCapCents - daily),
    lifetimeRemainingCents: Math.max(0, caps.lifetimeCapCents - lifetime),
    caps,
  };
}

async function getGuestCapsForDisplay() {
  return loadGuestCreditConfig();
}

module.exports = {
  GUEST_MAX_TICKET_CENTS,
  GUEST_DAILY_CAP_CENTS,
  GUEST_LIFETIME_CAP_CENTS,
  buildGuestFingerprint,
  assertServerBoundGuestSession,
  assertGuestSpendAllowed,
  recordGuestSpend,
  getGuestSpendRemaining,
  getGuestCapsForDisplay,
};