'use strict';
/**
 * Bearer-token hashing home (encryption hardening spec 6.5, D-2640).
 *
 * One issuance/lookup contract for every compared-not-read-back token:
 * the plaintext (256-bit CSPRNG, hex) is shown exactly once to its
 * holder; only `v1.<sha256(domain:token)>` is stored. A database copy
 * therefore holds no usable link. Lookups present candidates so legacy
 * rows keep working during the dual-read window:
 *   1. the current v1 domain-separated hash (new writes),
 *   2. the bare SHA-256 some surfaces already stored (reset and
 *      email-change tokens predate this home),
 *   3. the presented value itself (legacy plaintext rows only,
 *      converted by the plaintext sweeper).
 * A presented value shaped like the stored v1 hash yields NO
 * candidates: real tokens are 64-hex, so a leaked stored hash can
 * never be replayed as the token itself.
 * The sweeper converts legacy plaintext to form 1 guarded on the exact
 * old value; form 2 cannot be recomputed and stays dual-read until the
 * token expires or is consumed, which is bounded by each surface TTL.
 *
 * Low-entropy codes (6-digit SMS opt-in) must never use a bare hash:
 * hashLowEntropyCode is HMAC under a server secret and fails closed
 * when no secret is configured.
 */
const crypto = require('crypto');

const STORED_RE = /^v1\.[a-f0-9]{64}$/;

function assertToken(token) {
  if (typeof token !== 'string' || token.length === 0 || token.length > 512) {
    throw new Error('bearer token must be a non-empty string (fail closed)');
  }
  return token;
}

/** Stored form for a plaintext bearer token. Never store the input. */
function hashBearerToken(token) {
  const digest = crypto.createHash('sha256')
    .update(`oxsteed-bearer-token:v1:${assertToken(token)}`)
    .digest('hex');
  return `v1.${digest}`;
}

/** Issue a fresh token: plaintext for the holder, hash for the row. */
function issueBearerToken() {
  const token = crypto.randomBytes(32).toString('hex');
  return { token, stored: hashBearerToken(token) };
}

/**
 * Candidate stored forms for a presented token, for
 * `WHERE token = ANY($n::text[])` dual-read lookups. Invalid input
 * yields no candidates (matches nothing) instead of throwing on a
 * public endpoint.
 */
function bearerTokenCandidates(token, { legacyPlaintext = true } = {}) {
  if (typeof token !== 'string' || token.length === 0 || token.length > 512) return [];
  if (isStoredBearerHash(token)) return [];
  const bare = crypto.createHash('sha256').update(token).digest('hex');
  // Surfaces that already stored bare hashes (reset, email-change) pass
  // legacyPlaintext:false so the plaintext never reaches the database,
  // its query log, or a parameter dump.
  const forms = legacyPlaintext ? [hashBearerToken(token), bare, token] : [hashBearerToken(token), bare];
  return [...new Set(forms)];
}

function isStoredBearerHash(value) {
  return typeof value === 'string' && STORED_RE.test(value);
}

/**
 * In-memory dual-read compare for surfaces that load the row by id and
 * compare the presented token (chat quotes). A stored hash presented as
 * the token never matches: bearerTokenCandidates yields no candidates
 * for it, so a leaked hash cannot be replayed.
 */
function matchesBearerToken(presented, stored) {
  if (typeof stored !== 'string' || stored === '') return false;
  return bearerTokenCandidates(presented).includes(stored);
}

/**
 * Serializer guard for read-back surfaces (D-2820): returns a copy of
 * the row with the stored token form deleted and an on-file flag in its
 * place. Shown-once responses add the plaintext back explicitly under
 * its own field; list/detail reads can never hand back a usable link.
 */
function withoutBearerToken(row, field = 'token', onFileField = 'tokenOnFile') {
  if (!row || typeof row !== 'object') return row;
  const { [field]: stored, create_request_id: _requestId, create_request_digest: _requestDigest, ...rest } = row;
  return { ...rest, [onFileField]: Boolean(stored) };
}

/**
 * HMAC hash for low-entropy codes. Secret separation mirrors the OTP
 * paths (OTP_HMAC_SECRET, falling back to JWT_SECRET so no new host
 * value is required); with neither set this fails closed rather than
 * storing an enumerable bare hash.
 */
function hashLowEntropyCode(code, env = process.env) {
  const secret = env.OTP_HMAC_SECRET || env.JWT_SECRET;
  if (!secret) {
    throw new Error('low-entropy code hashing requires OTP_HMAC_SECRET or JWT_SECRET (fail closed)');
  }
  const digest = crypto.createHmac('sha256', secret)
    .update(`oxsteed-low-entropy-code:v1:${assertToken(String(code))}`)
    .digest('hex');
  return `v1.${digest}`;
}

/** Candidates for a presented low-entropy code (new HMAC, legacy bare
 *  SHA-256, legacy plaintext). Throws only when no secret is set and
 *  the caller is on a write/verify path that must fail closed. */
function lowEntropyCodeCandidates(code, env = process.env) {
  if (code === null || code === undefined || String(code) === '') return [];
  const value = String(code);
  if (isStoredBearerHash(value)) return []; // stored hash is never a code
  const bare = crypto.createHash('sha256').update(value).digest('hex');
  return [...new Set([hashLowEntropyCode(value, env), bare, value])];
}

/** Surfaces whose legacy plaintext the sweeper converts in place.
 *  `expiryColumn` rows past expiry are deleted instead of converted
 *  where the surface already treats them as dead; null means convert
 *  regardless (the row still proves history). */
const BEARER_TOKEN_SURFACES = Object.freeze([
  { key: 'pendingRegistrations', table: 'pending_registrations', column: 'token', pk: 'id' },
  { key: 'emailVerifyTokens', table: 'users', column: 'email_verify_token', pk: 'id' },
  { key: 'businessInviteTokens', table: 'business_invite_tokens', column: 'token', pk: 'id' },
  { key: 'emailUnsubscribeTokens', table: 'email_unsubscribe_tokens', column: 'token', pk: 'id' },
  { key: 'newsletterUnsubscribeTokens', table: 'newsletter_subscribers', column: 'unsubscribe_token', pk: 'id' },
  { key: 'learnerPortfolioLinks', table: 'learner_portfolio_links', column: 'token', pk: 'id' },
  { key: 'learnerResultLinks', table: 'learner_application_result_links', column: 'token', pk: 'id' },
  // Read-back public links (D-2820..D-2823): shown once at issuance or
  // rotation, authenticated redesign for in-app reads, legacy plaintext
  // dual-reads until this sweeper converts it in place.
  { key: 'sharedCartLinks', table: 'shared_carts', column: 'share_token', pk: 'id' },
  { key: 'businessQuoteLinks', table: 'business_quotes', column: 'token', pk: 'id' },
  { key: 'helperQuoteLinks', table: 'helper_quotes', column: 'token', pk: 'id' },
  { key: 'businessInvoiceLinks', table: 'business_invoices', column: 'public_token', pk: 'id' },
  // Booking + chat-agreement slice (D-2860, D-2861): recipient/status/
  // sponsor/delivery links shown once at issuance, replacement, renewal
  // or delivery; account parties use authenticated access and internal
  // notifications carry no token. Chat agreement markers/cards carry no
  // token; participant/guest access is the read path. Legacy plaintext
  // dual-reads until this sweeper converts it in place.
  { key: 'bookingRecipientLinks', table: 'booking_requests', column: 'recipient_token', pk: 'id' },
  { key: 'bookingStatusLinks', table: 'booking_requests', column: 'status_token', pk: 'id' },
  { key: 'bookingSponsorLinks', table: 'booking_sponsorships', column: 'invite_token', pk: 'id' },
  { key: 'bookingDeliveryLinks', table: 'booking_link_deliveries', column: 'token', pk: 'id' },
  { key: 'chatAgreementLinks', table: 'chat_agreements', column: 'token', pk: 'id' },
]);

module.exports = {
  issueBearerToken,
  hashBearerToken,
  bearerTokenCandidates,
  isStoredBearerHash,
  matchesBearerToken,
  withoutBearerToken,
  hashLowEntropyCode,
  lowEntropyCodeCandidates,
  BEARER_TOKEN_SURFACES,
};
