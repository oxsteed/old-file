// One session-failure truth (D-2762, 2026-12-22).
//
// Only a definitive server answer that the session is dead may clear the
// stored session or render a sign-out. Everything else (network, timeout,
// 408/429/5xx, CSRF bootstrap, country/feature gates, unknown codes) is
// "verification unavailable": the page keeps its destination and offers
// recovery instead of a false logout on reload. Before this, any
// non-transient status (a 403 CSRF-missing on the refresh POST after a
// reload, a country-gate flap) cleared the session hint and read as
// "reload logs me out".

const DEFINITIVE_CODES = new Set([
  'no_token',
  'token_expired',
  'token_reuse',
  'token_revoked',
  'invalid_token',
  'invalid_token_type',
  'idle_timeout',
  'user_not_found',
  'account_inactive',
  'account_suspended',
  'session_allowlist_mismatch',
  'session_invalid',
]);

export function isDefinitiveSessionFailure(error) {
  const code = error?.response?.data?.code;
  if (typeof code === 'string' && code) return DEFINITIVE_CODES.has(code);
  // No code: only a bare 401 from a credential endpoint is definitive, and
  // callers already exclude those. Unknown failures preserve the session.
  return false;
}

// Preserve a session when the identity service is temporarily unavailable.
// Kept as the inverse of the definitive check so existing callers and the
// recovery surfaces share one classification.
export function isTransientRefreshFailure(error) {
  return !isDefinitiveSessionFailure(error);
}

export { DEFINITIVE_CODES };
