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

// Multiple owners in a join have explicitly named AAD bindings and a local
// projection alias namespace. This makes same-named columns from different
// users impossible to confuse. Only static SQL identifier literals allowed.
function joinedSpec(spec) {
  if (!spec || typeof spec.alias !== 'string' || typeof spec.prefix !== 'string' || !/^[a-z_][a-z0-9_]*$/.test(spec.alias) || !/^[a-z][a-z0-9_]*$/.test(spec.prefix)) throw readError();
  const pairs = Object.entries(spec.fields || {});
  fieldsList(pairs.map(([field]) => field));
  if (pairs.some(([, output]) => typeof output !== 'string' || !/^[a-z_][a-z0-9_]*$/i.test(output) || output.startsWith('__uc_') || CONTACT_METADATA.includes(output))) throw readError();
  if (new Set(pairs.map(([, output]) => output)).size !== pairs.length) throw readError();
  if (!['reject', 'null'].includes(spec.deleted || 'reject')) throw readError();
  return { ...spec, pairs, stem: `__uc_${spec.prefix}_` };
}
function joinedSpecs(specs) {
  if (!Array.isArray(specs) || !specs.length) throw readError();
  const checked = specs.map(joinedSpec);
  const outputs = checked.flatMap(s => s.pairs.map(([, output]) => output));
  if (new Set(checked.map(s => s.stem)).size !== checked.length || new Set(outputs).size !== outputs.length) throw readError();
  return checked;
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
    projectJoined(specs) {
      return joinedSpecs(specs).flatMap(({ alias, stem, pairs }) => encrypted
        ? [
          `${column(alias, 'id')} AS ${stem}id`,
          `${column(alias, 'deleted_at')} AS ${stem}deleted_at`,
          ...pairs.flatMap(([field]) => ['encrypted', 'blind_index'].map(suffix => `${column(alias, `${field}_${suffix}`)} AS ${stem}${field}_${suffix}`)),
        ]
        : pairs.map(([field, output]) => `${column(alias, field)} AS ${/[A-Z]/.test(output) ? `"${output}"` : output}`)).join(', ');
    },
    hydrateJoined(row, specs) {
      if (!row) return row;
      const safe = stripUserContactMetadata(row);
      const checked = joinedSpecs(specs);
      for (const { stem, pairs, deleted = 'reject' } of checked) {
        if (!encrypted) continue;
        if (!own(row, `${stem}id`) || !own(row, `${stem}deleted_at`)) throw readError();
        const ownerId = row[`${stem}id`];
        const deletedAt = row[`${stem}deleted_at`];
        delete safe[`${stem}id`];
        delete safe[`${stem}deleted_at`];
        for (const [field, output] of pairs) {
          const cipher = `${stem}${field}_encrypted`;
          const index = `${stem}${field}_blind_index`;
          if (!own(row, cipher) || !own(row, index)) throw readError();
          delete safe[cipher];
          delete safe[index];
          if (ownerId === null) {
            // A missing row from a LEFT JOIN is not an active null email.
            if (row[cipher] !== null || row[index] !== null || deletedAt !== null) throw readError();
            safe[output] = null;
          } else if (deletedAt !== null) {
            if (deleted !== 'null' || !ownerId || deletedAt === undefined) throw readError();
            safe[output] = null;
          } else {
            safe[output] = decryptStrictField({ [`${field}_encrypted`]: row[cipher], [`${field}_blind_index`]: row[index] }, field, ownerId, env);
          }
        }
      }
      // A caller must process every projected owner before returning data.
      if (Object.keys(safe).some(key => key.startsWith('__uc_'))) throw readError();
      return safe;
    },
    // Legacy query shape preserved, including original normalization. The
    // strict predicate uses only the current blind-index key and active rows.
    emailLookup(value, { alias = '', legacyDual = false, legacyLower = false, legacyLowerValue = false, param = 1 } = {}) {
      if (!Number.isSafeInteger(param) || param < 1 || (legacyDual && param !== 1)) throw readError();
      const placeholder = `$${param}`;
      const email = column(alias, 'email');
      const index = column(alias, 'email_blind_index');
      if (encrypted) return { where: `${index} = ${placeholder} AND ${column(alias, 'deleted_at')} IS NULL`, params: [indexOf('email', value, env)] };
      if (legacyDual) return { where: `(${index} = $2 OR ${email} = $1)`, params: [value, indexOf('email', value, env)] };
      return { where: `${legacyLower ? `LOWER(${email})` : email} = ${legacyLowerValue ? `LOWER(${placeholder})` : placeholder}`, params: [value] };
    },
    exactSearch(value, { alias = '', param = 1, fields = ['email', 'phone'] } = {}) {
      if (!encrypted || !Number.isSafeInteger(param) || param < 1 || typeof value !== 'string') return { clauses: [], params: [] };
      const selected = fieldsList(fields);
      const input = value.trim();
      const clauses = [];
      const params = [];
      if (selected.includes('email') && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(input)) {
        clauses.push(`(${column(alias, 'email_blind_index')} = $${param + params.length} AND ${column(alias, 'deleted_at')} IS NULL)`);
        params.push(indexOf('email', input, env));
      }
      if (selected.includes('phone') && /^\+?[0-9(). -]+$/.test(input) && input.replace(/\D/g, '').length >= 7 && input.replace(/\D/g, '').length <= 15) {
        clauses.push(`(${column(alias, 'phone_blind_index')} = $${param + params.length} AND ${column(alias, 'deleted_at')} IS NULL)`);
        params.push(indexOf('phone', input, env));
      }
      return { clauses, params };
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
// Fixed source cohort only: never accepts request, environment, or mutable
// per-user selection. Global activation eventually supersedes the cohort.
const adminAuthContactRead = createUserContactReader({ encrypted: activation.encryptedReads === true || activation.adminAuthReads === true });
const adminDiditStalledContactRead = createUserContactReader({ encrypted: activation.encryptedReads === true || activation.adminDiditStalledReads === true });
const adminMessageRecipientContactRead = createUserContactReader({ encrypted: activation.encryptedReads === true || activation.adminMessageRecipientReads === true });
const adminPermissionGrantContactRead = createUserContactReader({ encrypted: activation.encryptedReads === true || activation.adminPermissionGrantReads === true });
const adminProfileContactRead = createUserContactReader({ encrypted: activation.encryptedReads === true || activation.adminProfileReads === true });
const verificationResendContactRead = createUserContactReader({ encrypted: activation.encryptedReads === true || activation.verificationResendReads === true });
const sharedAuthContactRead = createUserContactReader({ encrypted: activation.encryptedReads === true || activation.sharedAuthReads === true });
const recoveryContactRead = createUserContactReader({ encrypted: activation.encryptedReads === true || activation.recoveryReads === true });
const selfProfileContactRead = createUserContactReader({ encrypted: activation.selfProfileContactWrites === true });
const primarySessionContactRead = createUserContactReader({ encrypted: activation.encryptedReads === true || activation.primarySessionReads === true });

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
function authProjectionFor(reader, alias) {
  if (!reader.encrypted) return alias ? `${alias}.*` : '*';
  return [...AUTH_USER_COLUMNS.map(f => column(alias, f)), reader.project(['email', 'phone'], alias)].join(', ');
}
function authUserProjection(alias = '') { return authProjectionFor(userContactRead, alias); }
function primarySessionUserProjection(alias = '') { return authProjectionFor(primarySessionContactRead, alias); }
function selfProfileUserProjection(alias = '') { return authProjectionFor(selfProfileContactRead, alias); }

module.exports = { userContactRead, adminAuthContactRead, adminMessageRecipientContactRead, adminPermissionGrantContactRead, adminProfileContactRead, adminDiditStalledContactRead, primarySessionContactRead, recoveryContactRead, sharedAuthContactRead, verificationResendContactRead, selfProfileContactRead, createUserContactReader, stripUserContactMetadata, authUserProjection, primarySessionUserProjection, selfProfileUserProjection };
