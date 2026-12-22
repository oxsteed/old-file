'use strict';
/**
 * JSONB key-path classification (encryption hardening spec section 8,
 * D-2381). JSONB columns are classified per key path, not per column:
 * S1 keys are never stored, S2/S3 values are encrypted per value (or the
 * whole payload moves to an encrypted blob), O1 keys need a justification.
 *
 * This module is the write-time strict gate new code paths call before
 * persisting a JSONB payload: unknown keys fail closed instead of
 * quietly becoming plaintext debt. Legacy payloads are inventoried by
 * classifyJsonbValue so the JSONB phase sweep can report a quarantine
 * list; nothing here rewrites stored data.
 */

const S1_KEY = /(^|_)(token|secret|password|api_key|private_key|client_secret|otp|pin|credential|auth_code|access_code|session_key)(_|$)/i;
const S2_KEY = /(email|phone|mobile|whatsapp|date_of_birth|(^|_)dob(_|$)|ssn|tin|ein|tax_id|passport|document_number|license_number|plate|address|street|postal|zip_code|latitude|longitude|(^|_)lat(_|$)|(^|_)lng(_|$)|bank|account_number|routing|iban|swift|paypal|wage|salary|signature|ip_address|user_agent|device_token|push_token)/i;
const S3_KEY = /(^|_)(name|first_name|last_name|full_name|legal_name|display_name|contact_name|recipient_name|content|message|body|notes?|description|bio|about|comment|subject|resume|photo|avatar|terms)(_|$)/i;
const O1_KEY = /(^|_)(id|uuid|ref|status|state|type|kind|category|mode|channel|provider|source|method|currency|country|locale|language|timezone|count|attempts|version|sequence|position|priority|rank|score|amount|balance|total|price|cost|fee|quantity|qty|created_at|updated_at|expires_at|timestamp|date|flag|enabled|is_[a-z_]+|has_[a-z_]+)(_|$)/i;

function classifyJsonbKey(key) {
  const name = String(key);
  if (/(hash|digest|fingerprint|last4)$/i.test(name)) {
    return { class: 'S1', protection: 'hashed', note: 'one-way digest or last-4 only; plaintext never stored' };
  }
  if (S1_KEY.test(name)) {
    return { class: 'S1', protection: 'never-stored', note: 'secret keys are hashed or dropped, never stored in JSONB' };
  }
  if (S2_KEY.test(name)) {
    return { class: 'S2', protection: 'encrypt-per-value', note: 'sensitive PII: encrypt per value inside the JSONB or move to an encrypted blob column' };
  }
  if (S3_KEY.test(name)) {
    return { class: 'S3', protection: 'encrypt-per-value', note: 'personal content: encrypt per value unless a proven public-by-design exception is registered' };
  }
  if (O1_KEY.test(name)) {
    return { class: 'O1', protection: 'plaintext-justified', note: 'operational identifier, enum, timestamp, or ledger math; carries no user content' };
  }
  return { class: 'UNCLASSIFIED', protection: 'fail-closed', note: 'unknown JSONB key: classify it in jsonbClassification or the column registry before storing it' };
}

/**
 * Walk a JSONB value and return one entry per distinct key path.
 * Arrays collapse to a [] segment so paths stay bounded.
 */
function classifyJsonbValue(value, prefix = '', out = new Map()) {
  if (Array.isArray(value)) {
    for (const item of value) classifyJsonbValue(item, `${prefix}[]`, out);
    return out;
  }
  if (value && typeof value === 'object') {
    for (const [key, child] of Object.entries(value)) {
      const path = prefix ? `${prefix}.${key}` : key;
      if (!out.has(path)) out.set(path, { path, key, ...classifyJsonbKey(key) });
      classifyJsonbValue(child, path, out);
    }
  }
  return out;
}

/**
 * Strict write gate. Throws listing every offending key path when the
 * payload carries an S1 key or an unclassified key. S2/S3 keys pass
 * only when the caller declares them encrypted (encryptedPaths), so a
 * new writer cannot persist sensitive JSONB plaintext by accident.
 */
function assertJsonbWriteAllowed(value, { encryptedPaths = [] } = {}) {
  const encrypted = new Set(encryptedPaths);
  const violations = [];
  for (const entry of classifyJsonbValue(value).values()) {
    if (entry.class === 'S1' && entry.protection === 'never-stored') {
      violations.push(`${entry.path}: S1 secret key must never be stored`);
    } else if (entry.class === 'UNCLASSIFIED') {
      violations.push(`${entry.path}: unclassified JSONB key (fail closed)`);
    } else if ((entry.class === 'S2' || entry.class === 'S3') && !encrypted.has(entry.path)) {
      violations.push(`${entry.path}: ${entry.class} value must be encrypted per value before storage`);
    }
  }
  if (violations.length) {
    const error = new Error(`JSONB write blocked by classification gate: ${violations.join('; ')}`);
    error.code = 'JSONB_CLASSIFICATION_GATE';
    error.violations = violations;
    throw error;
  }
  return true;
}

module.exports = { classifyJsonbKey, classifyJsonbValue, assertJsonbWriteAllowed };
