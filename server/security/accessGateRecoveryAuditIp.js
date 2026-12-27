'use strict';

/**
 * Phase 4 code checkpoint for the two write-only recovery audit IP
 * fields. Never use these pseudonyms as access-gate scope/lockout keys.
 */
const crypto = require('node:crypto');

const RECOVERY_AUDIT_IP_HMAC_ENABLED = false;
const FIELDS = new Set(['requested_ip', 'used_ip']);
const KEY_PATTERN = /^[0-9a-f]{64}$/i;
const ID_PATTERN = /^[a-z][a-z0-9-]{0,16}$/;

function dedicatedConfig(env) {
  const raw = env.OXSTEED_ACCESS_GATE_IP_HMAC_KEY;
  const keyId = env.OXSTEED_ACCESS_GATE_IP_HMAC_KEY_ID;
  if (typeof raw !== 'string' || !KEY_PATTERN.test(raw) ||
      typeof keyId !== 'string' || !ID_PATTERN.test(keyId)) {
    throw new Error('Recovery audit IP HMAC requires dedicated key configuration');
  }
  const key = Buffer.from(raw, 'hex');
  for (const name of [
    'OXSTEED_KEK', 'ENCRYPTION_KEY', 'OXSTEED_BLIND_INDEX_KEY', 'OXSTEED_TIN_HMAC_KEY',
    'OXSTEED_IP_HMAC_KEY', 'CAREERS_IP_PEPPER', 'GROWTH_SUBJECT_PEPPER', 'JWT_SECRET',
  ]) {
    const other = env[name];
    if (typeof other === 'string' && KEY_PATTERN.test(other.trim()) &&
        key.equals(Buffer.from(other.trim(), 'hex'))) {
      throw new Error('Recovery audit IP HMAC requires dedicated key configuration');
    }
  }
  return { key, keyId };
}

function hmacRecoveryAuditIp(field, normalizedObservation, env) {
  if (!FIELDS.has(field)) throw new Error('Invalid recovery audit IP field');
  const { key, keyId } = dedicatedConfig(env);
  // The caller supplies the exact current rateLimit.normalizeIp result.
  // It can be a proxy observation or the existing "unknown" sentinel;
  // this is a pseudonym, not a claim that it is a trusted/canonical IP.
  if (typeof normalizedObservation !== 'string' || !normalizedObservation ||
      normalizedObservation.length > 64 || normalizedObservation.includes('\0')) {
    throw new Error('Invalid recovery audit IP observation');
  }
  const digest = crypto.createHmac('sha256', key)
    .update(`oxsteed-ip-hmac|h1|access-gate-recovery-audit|${field}|${keyId}|${normalizedObservation}`, 'utf8')
    .digest('base64url');
  // At most 3 + 17 + 1 + 43 = 64 characters, no truncation.
  return `h1.${keyId}.${digest}`;
}

function recoveryAuditIp(field, normalizedObservation) {
  if (!RECOVERY_AUDIT_IP_HMAC_ENABLED) return normalizedObservation;
  return hmacRecoveryAuditIp(field, normalizedObservation, process.env);
}

module.exports = { recoveryAuditIp, _test: { hmacRecoveryAuditIp } };
