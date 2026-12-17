'use strict';
/**
 * Field encryption entry point (encryption hardening Phase 1).
 *
 * All new writes are v2 envelope ciphertexts (see encryptionKeyring.js):
 *   v2.<keyId>.<iv>.<ciphertext>.<tag>, AES-256-GCM, AAD bound to
 *   purpose + table + column + binding id.
 * Legacy v1 blobs (ivHex:tagHex:cipherHex under ENCRYPTION_KEY) remain
 * readable until the rotation sweeper converts them; nothing writes v1.
 *
 * Callers should pass context { purpose, table, column, rowId } where
 * rowId is the row PK or owning entity id known at both write and read.
 * Where no stable binding id exists at write time (pre-insert rows,
 * generic secret helpers), purpose + table + column AAD is the minimum
 * and is documented per call site in docs/encryption-keyring-runbook.md.
 * Omitting context entirely defaults to purpose "tokens" with no table
 * binding; new code must not rely on that default.
 */
const crypto = require('crypto');
const logger = require('./logger');
const keyring = require('./encryptionKeyring');

if (!process.env.ENCRYPTION_KEY && !process.env.OXSTEED_KEK) {
  logger.error('FATAL: neither OXSTEED_KEK nor ENCRYPTION_KEY is set. Encryption features will not work.');
}

function encrypt(plaintext, context) {
  return keyring.encryptValue(plaintext, context);
}

function decrypt(ciphertext, context) {
  return keyring.decryptValue(ciphertext, context);
}

/**
 * Versioned TIN/fingerprint HMAC under a dedicated key (never the
 * encryption key). Format v2.<keyId>.<hex>; legacy bare-hex values verify
 * through verifyTINHash / tinHashCandidates during the dual-read window.
 */
function hashTIN(tin) {
  return keyring.hashTinValue(tin);
}
function verifyTINHash(tin, stored) {
  return keyring.verifyTinHash(tin, stored);
}
function tinHashCandidates(tin) {
  return keyring.tinHashCandidates(tin);
}

function maskTIN(tin) {
  if (!tin || tin.length < 4) return '***';
  return '***-**-' + tin.slice(-4);
}

function hashIP(ipStr) {
  if (!ipStr) return null;
  // Normalize IPv6-mapped IPv4 addresses (::ffff:1.2.3.4 -> 1.2.3.4) for consistent hashing
  const normalized = ipStr.replace(/^::ffff:/i, '');
  return crypto.createHash('sha256').update(normalized).digest('hex');
}

module.exports = {
  encrypt,
  decrypt,
  hashTIN,
  verifyTINHash,
  tinHashCandidates,
  maskTIN,
  hashIP,
  classifyCiphertext: keyring.classifyCiphertext,
  validateEncryptionKeyring: keyring.validateKeyringOrThrow,
  getKeyringStatus: keyring.keyringStatus,
  ENCRYPTION_PURPOSES: keyring.PURPOSES,
};
