'use strict';

/**
 * Control-state slice 2 (D-1237/D-1238): the Didit identity gate for
 * invite-only feature USE.
 *
 * Slice 1 mints the grant on email verification; this gate decides whether
 * the holder may actually USE an invite-only feature. It is enforced
 * server-side inside featureRegistry.resolveAccess / resolveSectorAccess,
 * the single choke points every invite-only path already flows through
 * (featureAccessGate middleware, launchGate, launchVisibility, discover,
 * access-control status endpoints, invite-request flow).
 *
 * Freshness rule, verified firsthand in server/utils/diditGate.js: a stored
 * verified status counts with NO re-verification while
 * isDiditVerificationFresh holds, i.e. didit_verified_at is within the
 * 2-year TTL (verifiedDate > now - 2 years). Anything else denies.
 *
 * The gate never consults the email-age flag (D-1240): email age is a
 * review signal for the two admins, never a block.
 */

const pool = require('../../db');
const logger = require('../../utils/logger');
const { isDiditVerificationFresh } = require('../../utils/diditGate');

const REASONS = Object.freeze({
  OK: 'ok',
  REQUIRED: 'identity_verification_required',
  STALE: 'identity_verification_stale',
  UNAVAILABLE: 'identity_check_unavailable',
});

/**
 * Pure evaluation over a user's stored Didit state.
 * @param {object} didit { didit_status, didit_verified_at }
 * @param {Date} [now]
 * @returns {{ allowed:boolean, reason:string }}
 */
function evaluateIdentityGate(didit, now = new Date()) {
  const status = String(didit?.didit_status || '').toLowerCase();
  if (status !== 'verified') return { allowed: false, reason: REASONS.REQUIRED };
  if (!isDiditVerificationFresh(didit?.didit_verified_at, now)) {
    return { allowed: false, reason: REASONS.STALE };
  }
  return { allowed: true, reason: REASONS.OK };
}

/**
 * Gate over a featureRegistry userContext (which carries diditStatus /
 * diditVerifiedAt). Synchronous: no extra query per request.
 */
function identityGateForContext(ctx, now = new Date()) {
  return evaluateIdentityGate(
    { didit_status: ctx?.diditStatus, didit_verified_at: ctx?.diditVerifiedAt },
    now,
  );
}

/**
 * Standalone gate for callers outside the registry: loads the user's stored
 * Didit state and evaluates it. Fail closed on any read failure.
 * @param {string} userId
 * @param {string} feature feature key, for logging context only
 * @param {object} [opts] { client } a pool/client with .query (default pool)
 * @returns {Promise<{ allowed:boolean, reason:string, feature:string }>}
 */
async function requireVerifiedIdentityForInviteFeature(userId, feature, opts = {}) {
  const client = opts.client || pool;
  try {
    const { rows } = await client.query(
      'SELECT didit_status, didit_verified_at FROM users WHERE id = $1',
      [userId],
    );
    const row = rows?.[0];
    if (!row) return { allowed: false, reason: REASONS.REQUIRED, feature };
    const result = evaluateIdentityGate(row);
    return { ...result, feature };
  } catch (err) {
    // Fail closed: an unreadable identity state never opens the feature.
    logger.warn?.('[inviteIdentityGate] identity read failed', { userId, feature, error: err.message });
    return { allowed: false, reason: REASONS.UNAVAILABLE, feature };
  }
}

module.exports = {
  evaluateIdentityGate,
  identityGateForContext,
  requireVerifiedIdentityForInviteFeature,
  REASONS,
};
