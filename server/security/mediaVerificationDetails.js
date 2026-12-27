'use strict';

/**
 * Staged JSONB checkpoint: public.media_verification_requests.details.notes.
 * Only the requester's free text is encrypted; request IDs, status, entity
 * identity, timestamps and other columns stay unchanged. No deployment env
 * or caller can enable the staged write/read/backfill modes.
 */
const { encryptJsonbPayload, decryptJsonbPayload, isEncryptedValue } = require('./jsonbEncryption');
const { keyringStatus, classifyCiphertext } = require('../utils/encryptionKeyring');
const WRITE_ACTIVE = false;
const STRICT_READ_ACTIVE = false;
const BACKFILL_ACTIVE = false;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const own = (obj, key) => Object.prototype.hasOwnProperty.call(obj, key);
const context = rowId => {
  if (!UUID.test(String(rowId))) throw new Error('Invalid verification request binding');
  return { table: 'media_verification_requests', column: 'details', rowId: String(rowId).toLowerCase() };
};
function validatePlain(details) {
  if (!isObject(details) || Object.keys(details).some(key => key !== 'notes')
      || (own(details, 'notes') && typeof details.notes !== 'string')) {
    throw new Error('Unknown or invalid verification details key path');
  }
}
function encryptedNotes(details) {
  return isObject(details) && own(details, 'notes') && isEncryptedValue(details.notes);
}
// Dedicated wrapping key and explicit per-purpose keyring are mandatory for
// newly enabled modes. Retired bootstrap keys may remain readable for rotation,
// but can never be selected for a new note write.
function requireExplicitKeyring(env) {
  const status = keyringStatus(env);
  const keyId = status.activeKeyIds?.jsonb;
  if (!status.configured || status.mode !== 'explicit-wrapped'
      || status.kekSource !== 'OXSTEED_KEK' || !keyId || keyId.includes('bootstrap')
      || (env.ENCRYPTION_KEY && String(env.ENCRYPTION_KEY).trim().toLowerCase()
        === String(env.OXSTEED_KEK).trim().toLowerCase())) {
    throw new Error('Explicit verification details keyring required');
  }
  return keyId;
}
// Pure mode-selectable functions for offline synthetic verification.
// Runtime callers must use the exports below, which pin hard-OFF flags.
function encodeDetails(details, rowId, { active = false, env = process.env } = {}) {
  validatePlain(details);
  if (!active) return { ...details };
  const activeKeyId = requireExplicitKeyring(env);
  if (!details.notes) return { ...details };
  const encoded = encryptJsonbPayload(details, context(rowId), env);
  if (!encryptedNotes(encoded) || classifyCiphertext(encoded.notes.$enc).keyId !== activeKeyId) {
    throw new Error('Verification details generation mismatch');
  }
  return encoded;
}
function decodeDetails(details, rowId, { strict = false, env = process.env } = {}) {
  if (strict) requireExplicitKeyring(env);
  if (details === null || details === undefined) return details;
  if (!isObject(details)) {
    if (strict) throw new Error('Invalid verification details');
    return details;
  }
  if (strict && Object.keys(details).some(key => key !== 'notes')) {
    throw new Error('Unknown verification details key path');
  }
  if (!own(details, 'notes') || details.notes === '' || details.notes === null) return details;
  if (encryptedNotes(details)) {
    // This path is string-only, never a caller-supplied marker or opaque JSON.
    if (typeof details.notes.$enc !== 'string' || !details.notes.$enc.startsWith('v2.')) {
      throw new Error('Invalid encrypted verification details');
    }
    let decoded;
    try { decoded = decryptJsonbPayload({ notes: details.notes }, context(rowId), env); }
    catch { throw new Error('Cannot authenticate verification details'); }
    if (typeof decoded.notes !== 'string') throw new Error('Invalid decrypted verification details');
    return { ...details, notes: decoded.notes };
  }
  if (isObject(details.notes) && (own(details.notes, '$enc') || own(details.notes, '$encJson'))) {
    throw new Error('Malformed encrypted verification details');
  }
  if (strict) throw new Error('Unencrypted or invalid verification details');
  return details;
}
const writeDetails = (details, rowId) => encodeDetails(details, rowId, { active: WRITE_ACTIVE });
const readDetails = (details, rowId) => decodeDetails(details, rowId, { strict: STRICT_READ_ACTIVE });
function readRequest(row) {
  if (!row || !own(row, 'details')) return row;
  return { ...row, details: readDetails(row.details, row.id) };
}
function readCenterRequest(row) {
  if (!row || !own(row, 'request_details')) return row;
  return { ...row, request_details: readDetails(row.request_details, row.request_id) };
}

/** Owner-specific, bounded, keyset scan; unknown rows are counted, never logged.
 * CAS protects concurrent edits and owner changes. No timestamp mutation.
 * The design is intentionally not exposed through a runtime route or CLI.
 */
async function planOwnerBackfill(db, { requesterUserId, afterId = null, limit = 50, apply = false, env = process.env } = {}) {
  if (!UUID.test(String(requesterUserId)) || (afterId !== null && !UUID.test(String(afterId)))
      || !Number.isSafeInteger(limit) || limit < 1 || limit > 200) {
    throw new Error('Invalid owner backfill scope');
  }
  const activeKeyId = requireExplicitKeyring(env);
  const { rows } = await db.query(
    `SELECT id, details FROM media_verification_requests
      WHERE requester_user_id = $1 AND ($2::uuid IS NULL OR id > $2::uuid)
      ORDER BY id ASC LIMIT $3`,
    [requesterUserId, afterId, limit]
  );
  const result = { scanned: rows.length, pending: 0, encrypted: 0, skipped: 0, raced: 0, quarantined: 0,
    activeKeyId, activeGeneration: 0, retiredGeneration: 0, absentNotes: 0,
    emptyNotes: 0, nullNotes: 0, nullDetails: 0, unknownKeys: 0, malformed: 0,
    nextId: rows.length === limit ? rows[rows.length - 1].id : null };
  for (const row of rows) {
    let replacement;
    try {
      if (row.details === null) { result.nullDetails++; result.skipped++; continue; }
      if (!isObject(row.details)) throw new Error('Invalid verification details');
      if (Object.keys(row.details).some(key => key !== 'notes')) {
        result.unknownKeys++; result.quarantined++; continue;
      }
      if (!own(row.details, 'notes')) { result.absentNotes++; result.skipped++; continue; }
      if (row.details.notes === null) { result.nullNotes++; result.skipped++; continue; }
      if (row.details.notes === '') { result.emptyNotes++; result.skipped++; continue; }
      if (encryptedNotes(row.details)) {
        decodeDetails(row.details, row.id, { strict: true, env });
        if (classifyCiphertext(row.details.notes.$enc).keyId === activeKeyId) result.activeGeneration++;
        else result.retiredGeneration++;
        result.skipped++;
        continue;
      }
      validatePlain(row.details);
      replacement = encodeDetails(row.details, row.id, { active: true, env });
    } catch {
      result.malformed++;
      result.quarantined++;
      continue;
    }
    result.pending++;
    if (!apply) continue;
    const changed = await db.query(
      `UPDATE media_verification_requests SET details = $3::jsonb
        WHERE id = $1 AND requester_user_id = $2 AND details = $4::jsonb`,
      [row.id, requesterUserId, JSON.stringify(replacement), JSON.stringify(row.details)]
    );
    if (changed.rowCount === 1) result.encrypted++;
    else result.raced++;
  }
  return result;
}
async function backfillOwnerDetails(db, options) {
  if (!BACKFILL_ACTIVE) throw new Error('Verification details backfill is inactive');
  return planOwnerBackfill(db, options);
}
module.exports = {
  WRITE_ACTIVE, STRICT_READ_ACTIVE, BACKFILL_ACTIVE, writeDetails, readDetails, readRequest,
  readCenterRequest, backfillOwnerDetails,
  // Offline synthetic verification seam: no runtime route or script imports it.
  ...(process.env.NODE_ENV === 'test' ? { testOnly: Object.freeze({ encodeDetails, decodeDetails, planOwnerBackfill }) } : {}),
};
