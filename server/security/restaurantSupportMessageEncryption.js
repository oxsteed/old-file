'use strict';

// Separate, reviewed source-only cutovers. No request or environment variable
// can activate either path. This is app-layer encryption at rest, never E2EE.
const STAGE_RESTAURANT_SUPPORT_MESSAGES = false;
const READ_RESTAURANT_SUPPORT_MESSAGES = false;
if (READ_RESTAURANT_SUPPORT_MESSAGES && !STAGE_RESTAURANT_SUPPORT_MESSAGES)
  throw new Error('restaurant_support_message_read_requires_staged_writer');

const ring = require('../utils/encryptionKeyring');
const { AppError } = require('../middleware/errorHandler');
const MAX_BODY_BYTES = 64 * 1024; // existing new messages <=5000 UTF-16 units
const MAX_ENVELOPE_BYTES = Math.ceil(MAX_BODY_BYTES / 3) * 4 + 512;
const TABLE = 'restaurant_support_case_messages';
const VERSION = 2;
const ID = /^(0|[1-9][0-9]{0,18})$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TYPES = new Set(['customer','restaurant','oxsteed','runner','system']);
const STRICT_PROJECTION = 'id, case_id, sender_user_id, sender_type, internal_note, language, created_at, client_message_id, message_encrypted, translated_message_encrypted, translated_message_present, message_encryption_version';

function fail(code = 'support_message_encryption_unavailable') {
  return new AppError('Message unavailable', 503, code);
}
function assert(condition, code) { if (!condition) throw fail(code); }
function activeKey(env) {
  const state = ring.keyringStatus(env);
  assert(state.configured && state.mode === 'explicit-wrapped' && state.kekSource === 'OXSTEED_KEK'
    && state.activeKeyIds?.messaging && !state.activeKeyIds.messaging.includes('bootstrap')
    && (!env.ENCRYPTION_KEY || String(env.ENCRYPTION_KEY).trim().toLowerCase() !== String(env.OXSTEED_KEK).trim().toLowerCase()));
  return state.activeKeyIds.messaging;
}
function text(value) {
  assert(typeof value === 'string' && Buffer.byteLength(value, 'utf8') <= MAX_BODY_BYTES);
  return value;
}
function context(row, column, present) {
  const id = String(row?.id ?? ''), caseId = String(row?.case_id ?? '');
  assert(ID.test(id) && id !== '0' && ID.test(caseId) && caseId !== '0'
    && TYPES.has(row.sender_type) && typeof row.internal_note === 'boolean'
    && typeof row.language === 'string' && row.language.length > 0 && row.language.length <= 12
    && (row.client_message_id === null || UUID.test(String(row.client_message_id || '')))
    && typeof present === 'boolean');
  // In addition to immutable row/case IDs, authenticate visibility and other
  // immutable message metadata, including nullable-translation presence.
  // sender_user_id is intentionally NOT bound: its FK may SET NULL during
  // account removal. No duplicate retained actor identity is created.
  return { purpose: 'messaging', table: TABLE, column,
    rowId: JSON.stringify([id, caseId, row.sender_type, row.internal_note, row.language,
      row.client_message_id === null ? null : String(row.client_message_id).toLowerCase(), present]) };
}
function canonical(s, size, empty = false) {
  // Length bound plus exact native round-trip rejects invalid alphabet, padding
  // and noncanonical encodings without a large payload regex on V8.
  assert(typeof s === 'string' && (empty || s.length > 0) && s.length <= MAX_ENVELOPE_BYTES);
  const bytes = Buffer.from(s, 'base64url');
  assert(bytes.toString('base64url') === s && (size === undefined || bytes.length === size));
  return bytes;
}
function ciphertextParts(value) {
  assert(typeof value === 'string' && value.length <= MAX_ENVELOPE_BYTES);
  const parts = value.split('.');
  assert(parts.length === 5 && parts[0] === 'v2' && /^[a-z][a-z0-9-]{1,63}$/.test(parts[1]));
  canonical(parts[2], 12);
  assert(canonical(parts[3], undefined, true).length <= MAX_BODY_BYTES);
  canonical(parts[4], 16);
  return parts;
}
function sealRow(row, env = process.env) {
  activeKey(env);
  const body = text(row.message);
  assert(row.translated_message === null || typeof row.translated_message === 'string');
  const present = row.translated_message !== null;
  const ciphertext = ring.encryptValue(body, context(row, 'message_encrypted', present), env);
  const translated = present ? ring.encryptValue(text(row.translated_message), context(row, 'translated_message_encrypted', present), env) : null;
  ciphertextParts(ciphertext);
  if (translated !== null) ciphertextParts(translated);
  return { message_encrypted: ciphertext, translated_message_encrypted: translated,
    translated_message_present: present, message_encryption_version: VERSION };
}
function decryptRow(row, env = process.env) {
  activeKey(env);
  assert(Number(row.message_encryption_version) === VERSION && typeof row.translated_message_present === 'boolean');
  const present = row.translated_message_present;
  assert(present ? typeof row.translated_message_encrypted === 'string' : row.translated_message_encrypted === null);
  ciphertextParts(row.message_encrypted);
  if (present) ciphertextParts(row.translated_message_encrypted);
  try {
    return {
      message: text(ring.decryptValue(row.message_encrypted, context(row, 'message_encrypted', present), env)),
      translated_message: present ? text(ring.decryptValue(row.translated_message_encrypted, context(row, 'translated_message_encrypted', present), env)) : null,
    };
  } catch { throw fail(); }
}
function projection(read = READ_RESTAURANT_SUPPORT_MESSAGES) { return read ? STRICT_PROJECTION : '*'; }
function presentRow(row, read = READ_RESTAURANT_SUPPORT_MESSAGES, env = process.env) {
  const { message_encrypted, translated_message_encrypted, translated_message_present, message_encryption_version, ...out } = row;
  if (read) Object.assign(out, decryptRow(row, env));
  return out;
}

async function stageRow(client, row, { read = READ_RESTAURANT_SUPPORT_MESSAGES, env = process.env } = {}) {
  // Only called from existing writer transaction or locked owner backfill.
  // Preserve the exact historical bytes, including empty strings/null state.
  assert(row.message_encryption_version == null && row.message_encrypted == null
    && row.translated_message_encrypted == null && row.translated_message_present == null);
  const sealed = sealRow(row, env);
  const { rows } = await client.query(
    `UPDATE restaurant_support_case_messages
        SET message_encrypted=$3, translated_message_encrypted=$4,
            translated_message_present=$5, message_encryption_version=$6
      WHERE id=$1 AND case_id=$2 AND message_encryption_version IS NULL
      RETURNING ${projection(read)}`,
    [row.id, row.case_id, sealed.message_encrypted, sealed.translated_message_encrypted,
      sealed.translated_message_present, sealed.message_encryption_version]);
  assert(rows.length === 1);
  const verified = decryptRow(rows[0], env);
  assert(verified.message === row.message && verified.translated_message === row.translated_message);
  return rows[0];
}

function canonicalInput(message) {
  // Match PostgreSQL driver's UTF-8 transport semantics for unpaired
  // surrogates; do not normalize valid Unicode, whitespace or translations.
  return Buffer.from(message, 'utf8').toString('utf8');
}
function replayConflict() {
  return new AppError('Message retry conflicts', 409, 'message_retry_conflict');
}
async function auditPrivilegedRead(client, { actorId, caseId, view, messages, reason = 'case_detail' }) {
  if (view === 'customer') return;
  assert(UUID.test(String(actorId || '')) && ID.test(String(caseId)) && ['restaurant','admin'].includes(view)
    && ['case_detail','idempotent_replay'].includes(reason));
  // Mandatory only for strict privileged reads. No body, translation, IP,
  // contact, search term, or new participant identity appears in the audit.
  try {
    const { rows } = await client.query(
      `INSERT INTO security_audit_log(user_id, action, resource_type, resource_id, details, status)
       VALUES($1,'restaurant_support_message_decrypted','restaurant_support_case',$2,$3::jsonb,'success')
       RETURNING id`,
      [actorId, String(caseId), JSON.stringify({ view, reason, messageCount: messages.length,
        internalCount: messages.filter(message => message.internal_note).length })]);
    assert(rows?.length === 1, 'support_message_audit_unavailable');
  } catch { throw fail('support_message_audit_unavailable'); }
}

// Single actual insert surface. Caller establishes case/participant role
// using existing guards and owns the existing transaction and side effects.
async function insertCaseMessage(client, { caseId, senderUserId, senderType, message, internalNote = false,
  language = 'en', clientMessageId = null }, { stage = STAGE_RESTAURANT_SUPPORT_MESSAGES,
    read = READ_RESTAURANT_SUPPORT_MESSAGES, env = process.env } = {}) {
  assert(!read || stage);
  const input = canonicalInput(message);
  const { rows: [inserted] } = await client.query(
    `INSERT INTO restaurant_support_case_messages
       (case_id, sender_user_id, sender_type, message, internal_note, language, client_message_id)
     VALUES ($1,$2,$3,$4,$5,$6,$7)
     ON CONFLICT (case_id, client_message_id)
     WHERE client_message_id IS NOT NULL DO NOTHING
     RETURNING *`,
    [caseId, senderUserId, senderType, input, internalNote, language, clientMessageId]);
  if (!inserted && clientMessageId) {
    // Same compound unique index, but never fetch/decrypt another actor's
    // or visibility scope's row. Compare the exact original body/language
    // after authorized fetch (translation was not part of the input).
    const { rows: [existing] } = await client.query(
      `SELECT ${projection(read)} FROM restaurant_support_case_messages
        WHERE case_id=$1 AND client_message_id=$2
          AND sender_user_id IS NOT DISTINCT FROM $3::uuid
          AND sender_type=$4 AND internal_note=$5 AND language=$6`,
      [caseId, clientMessageId, senderUserId, senderType, internalNote, language]);
    if (!existing || String(existing.case_id) !== String(caseId) ||
        String(existing.client_message_id).toLowerCase() !== String(clientMessageId).toLowerCase() ||
        (existing.sender_user_id === null ? null : String(existing.sender_user_id || '').toLowerCase()) !==
          (senderUserId === null ? null : String(senderUserId || '').toLowerCase()) ||
        existing.sender_type !== senderType || existing.internal_note !== internalNote || existing.language !== language)
      throw replayConflict();
    const row = presentRow(existing, read, env);
    if (row.message !== input) throw replayConflict();
    if (read && ['restaurant','oxsteed'].includes(senderType))
      await auditPrivilegedRead(client, { actorId: senderUserId, caseId,
        view: senderType === 'restaurant' ? 'restaurant' : 'admin', messages: [row], reason: 'idempotent_replay' });
    return { row, replayed: true };
  }
  assert(inserted);
  const persisted = stage ? await stageRow(client, inserted, { read, env }) : inserted;
  return { row: presentRow(persisted, read, env), replayed: false };
}

function paging(afterId, limit) {
  assert(ID.test(String(afterId)) && Number.isSafeInteger(limit) && limit >= 1 && limit <= 100);
}
function usesActiveKey(row, keyId) {
  return ciphertextParts(row.message_encrypted)[1] === keyId &&
    (!row.translated_message_present || ciphertextParts(row.translated_message_encrypted)[1] === keyId);
}
async function rotateRow(client, row, env) {
  const decoded = decryptRow(row, env);
  // This is a pre-drop staged family. The retained exact originals are
  // independent equality evidence; do not overwrite or reconstruct them.
  assert(decoded.message === row.message && decoded.translated_message === row.translated_message);
  const sealed = sealRow(row, env);
  const { rows } = await client.query(
    `UPDATE restaurant_support_case_messages
        SET message_encrypted=$3, translated_message_encrypted=$4
      WHERE id=$1 AND case_id=$2 AND message_encryption_version=2
        AND message_encrypted=$5 AND translated_message_encrypted IS NOT DISTINCT FROM $6
      RETURNING ${STRICT_PROJECTION}`,
    [row.id, row.case_id, sealed.message_encrypted, sealed.translated_message_encrypted,
      row.message_encrypted, row.translated_message_encrypted]);
  assert(rows.length === 1);
  const verified = decryptRow(rows[0], env);
  assert(usesActiveKey(rows[0], activeKey(env)) && verified.message === decoded.message
    && verified.translated_message === decoded.translated_message);
}

async function runBatch({ db, transaction, afterId = '0', limit = 50, verify = false, rotate = false, env = process.env }) {
  paging(afterId, limit);
  assert(!(verify && rotate));
  const keyId = activeKey(env);
  const filter = verify ? '' : rotate ? ' AND message_encryption_version=2' : ' AND message_encryption_version IS NULL';
  const { rows } = await db.query(
    `SELECT id FROM restaurant_support_case_messages
      WHERE id>$1${filter} ORDER BY id LIMIT $2`,
    [afterId, limit]);
  const result = { scanned: rows.length, staged: 0, verified: 0, rotated: 0, missing: 0, activeKeyMismatch: 0,
    skipped: 0, failed: 0, nextAfterId: String(afterId), activeKeyId: keyId };
  for (const { id } of rows) {
    result.nextAfterId = String(id);
    try {
      const outcome = await transaction(db, async client => {
        const { rows: [row] } = await client.query(
          `SELECT * FROM restaurant_support_case_messages WHERE id=$1${filter}${verify ? ' FOR SHARE' : ' FOR UPDATE'}`,
          [id]);
        if (!row) return 'skipped';
        if (!verify && !rotate) { await stageRow(client, row, { read: false, env }); return 'staged'; }
        if (row.message_encryption_version == null) return 'missing';
        const decoded = decryptRow(row, env);
        assert(decoded.message === row.message && decoded.translated_message === row.translated_message);
        if (rotate) {
          if (usesActiveKey(row, keyId)) return 'skipped';
          await rotateRow(client, row, env);
          return 'rotated';
        }
        if (!usesActiveKey(row, keyId)) return 'activeKeyMismatch';
        return 'verified';
      }, verify ? 'restaurant_support_message_verify' : rotate ? 'restaurant_support_message_rotate' : 'restaurant_support_message_backfill');
      result[outcome]++;
    } catch { result.failed++; }
  }
  return result;
}
async function ownerBatch(options) {
  assert(STAGE_RESTAURANT_SUPPORT_MESSAGES, 'support_message_encryption_stage_disabled');
  return runBatch(options);
}
module.exports = { STAGE_RESTAURANT_SUPPORT_MESSAGES, READ_RESTAURANT_SUPPORT_MESSAGES, VERSION,
  MAX_BODY_BYTES, projection, presentRow, sealRow, decryptRow, stageRow, insertCaseMessage,
  auditPrivilegedRead, runBatch, ownerBatch };
