'use strict';
/**
 * Business tax id (EIN) field encryption: encryption Phase 2 identity-tax
 * slice (spec 6.1 + 7, D-2447). First applied blind-index column.
 *
 * Storage contract:
 *   businesses.ein_encrypted   v2 envelope, purpose "tax", AAD bound to
 *                              table/column/business id (transplant fails).
 *   businesses.ein_blind_index HMAC blind index (purpose identity-tax,
 *                              identifier normalizer) for dedupe/lookup
 *                              without decrypting candidate rows.
 *   businesses.ein_last4       display only; the full value is never
 *                              returned by a serializer (spec: last-4
 *                              display, full value behind step-up+audit,
 *                              which no current surface needs).
 *   businesses.ein             legacy plaintext, dual-read only. New
 *                              writes never populate it; the plaintext
 *                              sweeper converts and nulls it, and a later
 *                              checkpoint drops it after zero-plaintext
 *                              proof in production. No production sweep
 *                              runs from this module.
 *
 * Fail closed: encrypting without a configured keyring/blind-index key
 * throws; a write that cannot encrypt must not fall back to plaintext.
 */
const { encryptValue, decryptValue } = require('../utils/encryptionKeyring');
const { blindIndex } = require('../utils/blindIndex');

const EIN_CONTEXT = Object.freeze({
  purpose: 'tax', table: 'businesses', column: 'ein_encrypted',
});

/** Trimmed tax id or null. Blank means "not provided / keep existing". */
function normalizeEinInput(value) {
  if (value === null || value === undefined) return null;
  const trimmed = String(value).trim();
  if (!trimmed) return null;
  return trimmed;
}

function einLast4(value) {
  const alnum = String(value || '').replace(/[^a-zA-Z0-9]/g, '');
  return alnum ? alnum.slice(-4) : null;
}

/**
 * Validate shape without assuming one country's format (global-first):
 * tax ids are short alphanumeric identifiers, optionally punctuated.
 * Returns an error string or null.
 */
function einValidationError(value) {
  const normalized = normalizeEinInput(value);
  if (!normalized) return null;
  if (normalized.length > 20) return 'Tax ID must be 20 characters or less';
  if (!/^[a-zA-Z0-9][a-zA-Z0-9 .\-/]*$/.test(normalized)) {
    return 'Tax ID may only contain letters, numbers, spaces, dashes, dots, and slashes';
  }
  if (normalized.replace(/[^a-zA-Z0-9]/g, '').length < 4) {
    return 'Tax ID must contain at least 4 letters or numbers';
  }
  return null;
}

/** Columns to persist for a new/updated tax id. Throws if keys missing. */
function encryptEin(businessId, value, env = process.env) {
  const normalized = normalizeEinInput(value);
  if (!normalized) {
    return { ein_encrypted: null, ein_blind_index: null, ein_last4: null };
  }
  return {
    ein_encrypted: encryptValue(normalized, { ...EIN_CONTEXT, rowId: businessId }, env),
    ein_blind_index: blindIndex('identity-tax', 'identifier', normalized, env),
    ein_last4: einLast4(normalized),
  };
}

/** Blind index for a lookup/dedupe query; null for blank input. */
function einBlindIndex(value, env = process.env) {
  const normalized = normalizeEinInput(value);
  return normalized ? blindIndex('identity-tax', 'identifier', normalized, env) : null;
}

/**
 * Decrypt for an authorized server-side use only. Never call this to
 * build an API response; serializers expose ein_last4/ein_on_file.
 * Legacy plaintext rows dual-read until swept.
 */
function decryptEin(row, env = process.env) {
  if (!row) return null;
  if (row.ein_encrypted) {
    return decryptValue(row.ein_encrypted, { ...EIN_CONTEXT, rowId: row.id }, env);
  }
  return normalizeEinInput(row.ein);
}

function einOnFile(row) {
  return Boolean(row && (row.ein_encrypted || normalizeEinInput(row.ein)));
}

function einDisplayLast4(row) {
  if (!row) return null;
  return row.ein_last4 || einLast4(row.ein);
}

/**
 * Strip every tax-id storage form from a row copy headed for an API
 * response or a JSONB audit snapshot (spec 8: S2 values never ride in
 * audit JSONB; reference by last-4/on-file only). Ciphertext and the
 * blind index are stripped too: neither belongs in a response or an
 * audit trail, where copies multiply beyond the row's own protections.
 */
function stripEinFields(row) {
  if (!row || typeof row !== 'object') return row;
  const { ein, ein_encrypted, ein_blind_index, ...rest } = row;
  const loaded = ['ein', 'ein_encrypted', 'ein_blind_index', 'ein_last4', 'ein_on_file']
    .some((key) => key in row);
  if (!loaded) return rest; // never invent ein_on_file:false for unloaded rows
  return {
    ...rest,
    ein_last4: einDisplayLast4(row),
    // Respect a precomputed flag from list queries that select only
    // ein_last4/ein_on_file and never load the storage forms.
    ein_on_file: einOnFile(row) || row.ein_on_file === true,
  };
}

module.exports = {
  EIN_CONTEXT,
  normalizeEinInput,
  einValidationError,
  encryptEin,
  einBlindIndex,
  decryptEin,
  einOnFile,
  einDisplayLast4,
  stripEinFields,
};
