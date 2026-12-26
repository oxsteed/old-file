'use strict';

const { decryptValue } = require('../utils/encryptionKeyring');
const { blindIndex, NORMALIZERS } = require('../utils/blindIndex');
const { normalizeEmail } = require('./contactFields');
const activation = require('./userContactReadActivation');
const CONTACT_FIELDS = new Set(['email', 'phone']);
const CONTACT_METADATA = ['email_encrypted', 'phone_encrypted', 'email_blind_index', 'phone_blind_index'];
const own = (row, key) => Object.prototype.hasOwnProperty.call(row, key);

function readError() {
  const error = new Error('User contact read unavailable');
  error.code = 'user_contact_read_unavailable';
  return error;
}

// Selectors take source-code literals only, never a request-derived column,
// table or alias. No SQL rewrite, query interception, or guessed bindings.
function column(alias, name) {
  if (alias && !/^[a-z_][a-z0-9_]*$/i.test(alias)) throw readError();
  return alias ? `${alias}.${name}` : name;
}
function fieldsList(fields) {
  if (!Array.isArray(fields) || !fields.length || fields.some(f => !CONTACT_FIELDS.has(f))) throw readError();
  return [...new Set(fields)];
}
function indexOf(field, value, env) {
  return blindIndex(`contact-${field}`, field, value, env);
}
function decryptStrictField(row, field, rowId, env) {
  const cipher = `${field}_encrypted`;
  const index = `${field}_blind_index`;
  if (!rowId || !own(row, cipher) || !own(row, index)) throw readError();
  if (row[cipher] === null && row[index] === null) {
    // Active accounts always carry an email; phone is optional. Deleted
    // records must be handled explicitly at each surface, not hydrated.
    if (field === 'email') throw readError();
    return null;
  }
  if (typeof row[cipher] !== 'string' || !row[cipher].startsWith('v2.') || typeof row[index] !== 'string') throw readError();
  try {
    const value = decryptValue(row[cipher], { purpose: 'contact', table: 'users', column: cipher, rowId }, env);
    if (!value || indexOf(field, value, env) !== row[index]) throw readError();
    return value;
  } catch (_) {
    // Never surface a ciphertext, plaintext, key material or crypto detail.
    throw readError();
  }
}

function stripUserContactMetadata(row) {
  if (!row) return row;
  const safe = { ...row };
  for (const f of CONTACT_METADATA) delete safe[f];
  return safe;
}

// Factory is only used by the frozen production instance and isolated tests.
// The activated mode must never be selected from a request or environment.
function createUserContactReader({ encrypted, env = process.env }) {
  if (typeof encrypted !== 'boolean') throw readError();
  return Object.freeze({
    encrypted,
    project(fields, alias = '') {
      return fieldsList(fields).flatMap(field => encrypted
        ? [column(alias, `${field}_encrypted`), column(alias, `${field}_blind_index`)]
        : [column(alias, field)]).join(', ');
    },
    hydrate(row, fields, { rowId = row?.id, matchedEmail } = {}) {
      if (!row) return row;
      const safe = stripUserContactMetadata(row);
      if (!encrypted) return safe;
      for (const field of fieldsList(fields)) safe[field] = decryptStrictField(row, field, rowId, env);
      if (matchedEmail !== undefined && normalizeEmail(safe.email) !== normalizeEmail(matchedEmail)) throw readError();
      return safe;
    },
    // Legacy query shape preserved, including original normalization. The
    // strict predicate uses only the current blind-index key and active rows.
    emailLookup(value, { alias = '', legacyDual = false, legacyLower = false } = {}) {
      const email = column(alias, 'email');
      const index = column(alias, 'email_blind_index');
      if (encrypted) return { where: `${index} = $1 AND ${column(alias, 'deleted_at')} IS NULL`, params: [indexOf('email', value, env)] };
      if (legacyDual) return { where: `(${index} = $2 OR ${email} = $1)`, params: [value, indexOf('email', value, env)] };
      return { where: `${legacyLower ? `LOWER(${email})` : email} = $1`, params: [value] };
    },
    emailPresent(alias = '') {
      return `${column(alias, encrypted ? 'email_encrypted' : 'email')} IS NOT NULL`;
    },
    verifiedSmsTarget(row) {
      if (row.phone_verified !== true || !row.phone) return null;
      if (!encrypted) return row.phone;
      // phone_number remains the last SMS-verified number. Do not send to
      // a newly edited canonical phone even if a legacy boolean stayed true.
      if (!row.phone_number) return null;
      const canonical = NORMALIZERS.phone(row.phone);
      const verified = NORMALIZERS.phone(row.phone_number);
      return canonical && canonical === verified ? row.phone : null;
    },
  });
}

const userContactRead = createUserContactReader(activation.encryptedReads ? { encrypted: true } : { encrypted: false });

// Explicit auth DTO columns for strict RETURNING/re-fetch. The unchanged
// legacy branch still requests its historical row shape; no contact metadata
// escapes hydrate() or the existing allow-listed formatAuthUser DTO.
const AUTH_USER_COLUMNS = Object.freeze([
  'id', 'first_name', 'last_name', 'bio', 'profile_photo_url', 'role', 'email_verified', 'is_verified',
  'onboarding_status', 'onboarding_completed', 'contact_completed', 'profile_completed', 'tier_selected',
  'w9_completed', 'terms_accepted', 'tier', 'subscription_status', 'membership_tier', 'trial_started_at',
  'trial_ends_at', 'didit_status', 'didit_verified_at', 'didit_enforcement_required', 'preferred_language',
  'id_verified', 'background_check_passed', 'city', 'state', 'zip_code', 'address_line1', 'address_line2',
  'country', 'country_confirmed', 'display_name_preference', 'default_mode', 'logistics_role', 'is_active',
]);
function authUserProjection(alias = '') {
  if (!userContactRead.encrypted) return alias ? `${alias}.*` : '*';
  return [...AUTH_USER_COLUMNS.map(f => column(alias, f)), userContactRead.project(['email', 'phone'], alias)].join(', ');
}

module.exports = { userContactRead, createUserContactReader, stripUserContactMetadata, authUserProjection };
