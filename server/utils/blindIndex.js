'use strict';
/**
 * Blind indexes (encryption hardening spec section 7, D-2380).
 *
 * Exact-lookup HMAC index for field-encrypted columns: login by email or
 * phone, uniqueness, dedupe, plate and TIN lookup resolve through the
 * index, then only the matched row is decrypted. One dedicated key per
 * purpose, derived with HKDF domain separation so an index for one
 * purpose can never be replayed against another.
 *
 * Key custody: OXSTEED_BLIND_INDEX_KEY (hex, 32+ bytes) is the dedicated
 * key. Until it is set on the host, the index key is HKDF-derived from
 * ENCRYPTION_KEY under a blind-index-only label; that keeps indexes
 * working without a flag day, and setting the dedicated key plus an
 * index-rebuild sweep is the named rotation path. With neither key set
 * this fails closed: an unkeyed hash of a low-entropy identifier (email,
 * phone) is reversible by enumeration and must never be stored.
 *
 * Normalization is part of the contract and is named per kind; changing
 * a normalizer requires an index rebuild, exactly like rotating the key.
 */
const crypto = require('crypto');

const PURPOSES = Object.freeze([
  'contact-email', 'contact-phone', 'identity-name', 'identity-tax',
  'address', 'payroll-payout', 'background', 'messaging', 'uploads',
]);

const NORMALIZERS = Object.freeze({
  // Casefold + trim. Plus-addressing and dot rules are provider-specific
  // and deliberately NOT folded: folding them would merge distinct
  // accounts on providers that treat them as distinct.
  email: (value) => String(value).trim().toLowerCase(),
  // Digits with a leading + when present (E.164 shape). Formatting,
  // spaces, and punctuation never change identity.
  phone: (value) => {
    const raw = String(value).trim();
    const digits = raw.replace(/\D/g, '');
    return raw.startsWith('+') ? `+${digits}` : digits;
  },
  // Casefold, trim, collapse internal whitespace, strip diacritics so
  // search matches the way people type names.
  name: (value) => String(value)
    .normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
    .trim().toLowerCase().replace(/\s+/g, ' '),
  // Tax ids, plates, document numbers: alphanumerics only, casefolded.
  identifier: (value) => String(value).replace(/[^a-zA-Z0-9]/g, '').toUpperCase(),
  generic: (value) => String(value).trim().toLowerCase(),
});

function rootKey(env = process.env) {
  const dedicated = String(env.OXSTEED_BLIND_INDEX_KEY || '').trim();
  if (/^[a-fA-F0-9]{64,}$/.test(dedicated) && dedicated.length % 2 === 0) {
    return { key: Buffer.from(dedicated, 'hex'), source: 'dedicated' };
  }
  if (dedicated) {
    throw new Error('OXSTEED_BLIND_INDEX_KEY must be hex of at least 32 bytes');
  }
  const encryptionKey = String(env.ENCRYPTION_KEY || '').trim();
  if (/^[a-fA-F0-9]{64}$/.test(encryptionKey)) {
    return { key: Buffer.from(encryptionKey, 'hex'), source: 'derived-from-encryption-key' };
  }
  return null;
}

function purposeKey(purpose, env = process.env) {
  if (!PURPOSES.includes(purpose)) {
    throw new Error(`unknown blind index purpose: ${purpose}`);
  }
  const root = rootKey(env);
  if (!root) {
    throw new Error('blind index key unavailable: set OXSTEED_BLIND_INDEX_KEY or ENCRYPTION_KEY (fail closed, never an unkeyed hash)');
  }
  return crypto.hkdfSync(
    'sha256', root.key,
    Buffer.from('oxsteed-blind-index-v1'),
    Buffer.from(`blind-index:${purpose}`),
    32,
  );
}

/**
 * blindIndex('contact-email', 'email', '  Alice@Example.com ') -> hex.
 * Returns null for null/empty input so nullable columns index as NULL,
 * never as the hash of an empty string shared by every empty row.
 */
function blindIndex(purpose, kind, value, env = process.env) {
  if (value === null || value === undefined) return null;
  const normalize = NORMALIZERS[kind];
  if (!normalize) throw new Error(`unknown blind index normalizer: ${kind}`);
  const normalized = normalize(value);
  if (!normalized) return null;
  return crypto.createHmac('sha256', purposeKey(purpose, env))
    .update(`${purpose}:${kind}:${normalized}`)
    .digest('hex');
}

function blindIndexKeySource(env = process.env) {
  const root = rootKey(env);
  return root ? root.source : 'unavailable';
}

module.exports = { blindIndex, blindIndexKeySource, PURPOSES, NORMALIZERS };
