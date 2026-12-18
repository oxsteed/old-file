'use strict';
/**
 * Phase 2 checkpoint 2A (spec 6.5): usable secrets that are read back or
 * warehoused. One AAD contract per surface, shared by writers, readers,
 * and the plaintext sweeper so contexts can never drift:
 *   - CCPA export content: purpose "exports", bound to the subject user.
 *   - Mobile push tokens: purpose "tokens", bound to the owning user;
 *     lookup/dedupe runs on a SHA-256 hash, never the plaintext.
 *   - Business integration auth tokens: purpose "tokens", bound to the
 *     business. Legacy plaintext rows are swept to v2 in place.
 * Dual-read: legacy plaintext stays readable until the sweeper converts
 * it (counted in the sweep report); every new write is v2 ciphertext.
 * Decrypt failures throw; callers fail closed, never fall back to a
 * guessed or partial value.
 */
const crypto = require('crypto');
const { encrypt, decrypt, classifyCiphertext } = require('../utils/encryption');

const CCPA_CONTEXT = (userId) => ({
  purpose: 'exports', table: 'ccpa_data_exports', column: 'content', rowId: userId,
});
const PUSH_CONTEXT = (userId) => ({
  purpose: 'tokens', table: 'mobile_push_tokens', column: 'token_encrypted', rowId: userId,
});
const INTEGRATION_CONTEXT = (businessId, column) => ({
  purpose: 'tokens', table: 'business_integrations', column, rowId: businessId,
});

function isCiphertext(value) {
  const { format } = classifyCiphertext(value);
  return format === 'v2' || format === 'v1';
}

/** Encrypt a compiled CCPA export for storage. Plaintext never persists. */
function encryptCcpaContent(content, userId) {
  return encrypt(String(content), CCPA_CONTEXT(userId));
}

/**
 * Read a stored CCPA export. v2/v1 ciphertext decrypts (fail closed on
 * tamper or wrong binding); legacy plaintext JSON dual-reads until the
 * sweeper converts or deletes the row.
 */
function decryptCcpaContent(stored, userId) {
  if (isCiphertext(stored)) return decrypt(stored, CCPA_CONTEXT(userId));
  return String(stored);
}

function hashPushToken(token) {
  return crypto.createHash('sha256').update(String(token)).digest('hex');
}
function encryptPushToken(token, userId) {
  return encrypt(String(token), PUSH_CONTEXT(userId));
}
/**
 * Resolve the plaintext push token for a row carrying token_encrypted
 * and/or the legacy plaintext token. Returns null when neither exists;
 * throws on undecryptable ciphertext so the caller skips the device
 * instead of sending to a guessed value.
 */
function resolvePushToken(row) {
  if (row.token_encrypted) return decrypt(row.token_encrypted, PUSH_CONTEXT(row.user_id));
  return row.token || null;
}

function encryptIntegrationToken(token, businessId, column) {
  return encrypt(String(token), INTEGRATION_CONTEXT(businessId, column));
}

module.exports = {
  CCPA_CONTEXT,
  PUSH_CONTEXT,
  INTEGRATION_CONTEXT,
  isCiphertext,
  encryptCcpaContent,
  decryptCcpaContent,
  hashPushToken,
  encryptPushToken,
  resolvePushToken,
  encryptIntegrationToken,
};
