/**
 * Central rules for Didit identity gating (API + skip endpoint).
 *
 * DIDIT_ALLOW_USER_SKIP - default 'true': users may POST /didit/skip to set
 * didit_status=skipped even when DIDIT_API_KEY is set. Set to 'false' to
 * require Didit whenever the integration is configured (legacy strict mode).
 *
 * didit_enforcement_required (per user) - when true, only verified satisfies
 * the gate; skip is blocked and API routes require verified.
 */

function diditAllowUserSkip() {
  return process.env.DIDIT_ALLOW_USER_SKIP !== 'false';
}

// Didit approvals are valid for two years from the provider-approved time.
// Keep this fixed and fail closed when the timestamp is missing or malformed;
// callers must require a fresh verification before granting protected access.
const DIDIT_VERIFICATION_TTL_YEARS = 2;

function isDiditVerificationFresh(verifiedAt, now = new Date()) {
  if (!verifiedAt) return false;
  const verifiedDate = new Date(verifiedAt);
  if (Number.isNaN(verifiedDate.getTime())) return false;
  const cutoff = new Date(now);
  cutoff.setUTCFullYear(cutoff.getUTCFullYear() - DIDIT_VERIFICATION_TTL_YEARS);
  return verifiedDate > cutoff;
}

/** User row must include didit_status and didit_enforcement_required */
function isDiditIdentitySatisfied(user) {
  if (!user) return false;
  const ds = user.didit_status || 'pending';
  if (user.didit_enforcement_required) {
    return ds === 'verified' && isDiditVerificationFresh(user.didit_verified_at);
  }
  return (ds === 'verified' && isDiditVerificationFresh(user.didit_verified_at)) || ds === 'skipped';
}

/**
 * SQL form of the fresh-Didit predicate: a verified Didit record inside
 * the same 2-year window `isDiditVerificationFresh` enforces. Use this
 * (never `users.is_verified`) wherever a gate needs identity: Dec 2 audit
 * batch (D-1101) retires the super-admin-flippable flag as a gate. Keep
 * the interval in sync with isDiditVerificationFresh.
 */
function diditVerifiedSql(alias) {
  return `(${alias}.didit_status = 'verified' AND ${alias}.didit_verified_at > NOW() - INTERVAL '${DIDIT_VERIFICATION_TTL_YEARS} years')`;
}

module.exports = {
  diditAllowUserSkip,
  isDiditVerificationFresh,
  isDiditIdentitySatisfied,
  diditVerifiedSql,
  DIDIT_VERIFICATION_TTL_YEARS,
};
