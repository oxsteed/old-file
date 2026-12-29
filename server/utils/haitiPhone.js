'use strict';

/**
 * Haitian phone numbers for the clinic module.
 *
 * Haiti's country code is +509 and national numbers are 8 digits: mobile
 * numbers start with 3 or 4, landlines with 2. Patients and staff write
 * numbers in many shapes ("509 3456 7890", "3456-7890", "+50934567890"),
 * so every phone that enters the clinic module is normalized to E.164
 * (+509XXXXXXXX) before it is encrypted or blind-indexed. Anything that
 * cannot be a Haitian number is rejected rather than stored mangled.
 */

const HAITI_CALLING_CODE = '509';

function normalizeHaitiPhone(input) {
  if (input === null || input === undefined) return null;
  const raw = String(input).trim();
  if (!raw) return null;
  const digits = raw.replace(/\D/g, '');
  let national = null;
  if (digits.length === 8) {
    national = digits;
  } else if (digits.length === 11 && digits.startsWith(HAITI_CALLING_CODE)) {
    national = digits.slice(3);
  } else {
    return null;
  }
  if (!/^[234]/.test(national)) return null;
  return `+${HAITI_CALLING_CODE}${national}`;
}

function isValidHaitiPhone(input) {
  return normalizeHaitiPhone(input) !== null;
}

/** Display shape for staff screens and printed documents: +509 3456 7890. */
function formatHaitiPhone(e164) {
  const normalized = normalizeHaitiPhone(e164);
  if (!normalized) return null;
  const national = normalized.slice(4);
  return `+509 ${national.slice(0, 4)} ${national.slice(4)}`;
}

module.exports = { normalizeHaitiPhone, isValidHaitiPhone, formatHaitiPhone };
