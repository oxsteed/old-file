'use strict';

/**
 * Security review 2026-11-10 F-05: personal data must not end up in logs or
 * error telemetry, which sit outside the database's privacy and erasure
 * controls. Shared by utils/logger.js and the Sentry scrubber.
 *
 * - Email addresses keep only the domain (`***@example.com`) so delivery
 *   problems per provider stay diagnosable.
 * - Phone numbers in E.164 (+15551234567) or common North American formats
 *   keep only the last two digits.
 * - Long digit runs (15 to 19 digits: card and many account numbers) are
 *   replaced. Shorter runs are left alone because IDs, amounts and epoch
 *   milliseconds look the same.
 * - Keys that always hold financial identifiers are redacted outright.
 */

const EMAIL = /[A-Za-z0-9._%+-]+@([A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,})/g;
const E164 = /\+\d[\d\s-]{6,16}\d/g;
const NANP = /\(?\b\d{3}\)?[\s.-]\d{3}[\s.-]\d{4}\b/g;
const LONG_DIGITS = /\b\d{15,19}\b/g;
// Spec section 11 (D-2504): a JWT-shaped string anywhere in a log line
// is a bearer credential, whatever key it arrived under.
const JWT_SHAPED = /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g;
// Connection strings with embedded passwords (postgres/redis/amqp...).
const DSN_WITH_PASSWORD = /\b([a-z][a-z0-9+.-]*:\/\/[^:\s/@]+:)[^@\s/]+@/gi;

const FINANCIAL_KEYS = new Set([
  'account_number', 'accountnumber', 'bank_account', 'bankaccount', 'bank_account_number',
  'routing_number', 'routingnumber', 'iban', 'swift', 'bic', 'card_number', 'cardnumber',
  'pan', 'cvc', 'cvv', 'ssn', 'tin', 'ein', 'tax_id', 'taxid', 'national_id', 'nationalid',
  'last4_ssn', 'dob', 'date_of_birth',
  // Spec section 11: secret-bearing key names redacted outright.
  'private_key', 'privatekey', 'pepper', 'webhook_secret', 'dsn',
  'signature_data', 'plate', 'ein_encrypted', 'plate_encrypted',
]);

function maskPhone(match) {
  const digits = match.replace(/\D/g, '');
  return `[phone…${digits.slice(-2)}]`;
}

function redactPiiInString(value) {
  if (typeof value !== 'string' || !value) return value;
  return value
    .replace(EMAIL, (_m, domain) => `***@${domain}`)
    .replace(E164, maskPhone)
    .replace(NANP, maskPhone)
    .replace(LONG_DIGITS, '[number]')
    .replace(JWT_SHAPED, '[jwt]')
    .replace(DSN_WITH_PASSWORD, '$1[redacted]@');
}

function isFinancialKey(key) {
  return FINANCIAL_KEYS.has(String(key || '').toLowerCase());
}

module.exports = { redactPiiInString, isFinancialKey, FINANCIAL_KEYS };
