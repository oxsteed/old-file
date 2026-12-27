'use strict';

// Deliberately source-hard-OFF. Neither a runtime env variable nor a request
// can enable these switches. Separate reviewed cutovers after owner proof.
const STAGE_STAFF_DOCUMENT_ENCRYPTION = false;
const READ_STAFF_DOCUMENT_ENCRYPTION = false;
if (READ_STAFF_DOCUMENT_ENCRYPTION && !STAGE_STAFF_DOCUMENT_ENCRYPTION)
  throw new Error('staff_document_encryption_read_requires_staged_writer');

const crypto = require('node:crypto');
const keyring = require('../utils/encryptionKeyring');
const {reserveStaffUpload,refreshStaffReservations}=require('./staffUploadReservation');

const MAX_DOCUMENT_BYTES = 10 * 1024 * 1024; // existing multipart limit
const MAX_ENVELOPE_BYTES = Math.ceil(Math.ceil(MAX_DOCUMENT_BYTES / 3) * 4 / 3) * 4 + 4096;
const PREFIX = 'private/encrypted-staff-documents/';
const KEY_PATTERN = /^private\/encrypted-staff-documents\/[a-f0-9]{64}\.enc$/;
const NUMERIC_ID = /^[1-9][0-9]{0,18}$/;
const MIME = /^[a-z0-9][a-z0-9!#$&^_.+\-]*\/[a-z0-9][a-z0-9!#$&^_.+\-]*$/;
const FORMAT = 'staff-document-v2';
let inFlight = 0;

function failure(code = 'staff_document_encryption_unavailable') {
  const error = new Error(code);
  error.code = code;
  return error;
}
function assert(condition, code) { if (!condition) throw failure(code); }
function isEncryptedStaffDocumentKey(key) { return KEY_PATTERN.test(String(key || '')); }
function isEncryptedStaffDocumentPrefix(key) { return String(key || '').startsWith(PREFIX); }
function scope(row) {
  const id = String(row?.id ?? ''), restaurant = String(row?.restaurant_id ?? '');
  const size = Number(row?.size_bytes);
  const type = String(row?.content_type ?? '');
  // Legacy storage key may contain PII, but is not emitted in metadata or
  // errors. The encrypted shadow key is independent and opaque.
  const source = String(row?.storage_key || '');
  const parts = source.split('/');
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  const staff = row?.user_id === null ? null : String(row?.user_id || '');
  assert(NUMERIC_ID.test(id) && NUMERIC_ID.test(restaurant)
    && Number.isSafeInteger(size) && size > 0 && size <= MAX_DOCUMENT_BYTES
    && MIME.test(type) && type.length <= 120
    && parts.length === 5 && parts[0] === 'restaurants' && parts[1] === restaurant
    && parts[2] === 'staff-documents' && uuid.test(parts[3])
    // Intentionally retained certificates may have a NULL account FK.
    // The existing storage key remains row-bound; this NEVER authorizes an
    // API reader for a deleted account. Non-null scope must match exactly.
    && (staff === null || uuid.test(staff) && parts[3].toLowerCase() === staff.toLowerCase())
    && /^[0-9a-f]{32}(\.[a-z0-9]{1,8})?$/.test(parts[4]));
  return { id, restaurant, size, type, source };
}
function context(row, encryptedKey) {
  const s = scope(row);
  assert(isEncryptedStaffDocumentKey(encryptedKey));
  return { purpose: 'uploads', table: 'restaurant_staff_documents',
    column: 'encrypted_object_v2', rowId: JSON.stringify([s.id, s.restaurant, s.source, encryptedKey, s.size, s.type]) };
}
function validateBytes(bytes, row) {
  const { size } = scope(row);
  assert(Buffer.isBuffer(bytes) && bytes.length === size && bytes.length <= MAX_DOCUMENT_BYTES);
}
function explicitUploadKeyring(env) {
  const status = keyring.keyringStatus(env);
  assert(status.configured && status.mode === 'explicit-wrapped' && status.kekSource === 'OXSTEED_KEK'
    && Boolean(status.activeKeyIds?.uploads));
}
function seal(bytes, row, encryptedKey, env = process.env) {
  explicitUploadKeyring(env);
  validateBytes(bytes, row);
  const value = keyring.encryptValue(bytes.toString('base64'), context(row, encryptedKey), env);
  const result = Buffer.from(value, 'ascii');
  assert(result.length <= MAX_ENVELOPE_BYTES);
  return result;
}
function decodeCanonical(segment, length) {
  // V8's regexp interpreter can exhaust the native stack on a ~18 MiB
  // otherwise valid segment. The already bounded native decoder followed
  // by exact canonical re-encoding rejects every non-base64url spelling
  // (padding, whitespace, alternate alphabet, noncanonical trailing bits)
  // without recursive/engine-dependent regexp evaluation.
  assert(typeof segment === 'string' && segment.length > 0 && segment.length <= MAX_ENVELOPE_BYTES);
  const bytes = Buffer.from(segment, 'base64url');
  assert(bytes.toString('base64url') === segment && (length === undefined || bytes.length === length));
  return bytes;
}
function open(bytes, row, encryptedKey, env = process.env) {
  explicitUploadKeyring(env);
  const { size } = scope(row);
  assert(Buffer.isBuffer(bytes) && bytes.length > 0 && bytes.length <= MAX_ENVELOPE_BYTES);
  const value = bytes.toString('ascii');
  assert(Buffer.from(value, 'ascii').equals(bytes));
  const pieces = value.split('.');
  assert(pieces.length === 5 && pieces[0] === 'v2' && /^[a-z][a-z0-9-]{1,63}$/.test(pieces[1]));
  decodeCanonical(pieces[2], 12);
  // Keyring uses AES-GCM. Strictly require full authentication tag,
  // canonical base64url and exact expected encoded plaintext size.
  decodeCanonical(pieces[3], Math.ceil(size / 3) * 4);
  decodeCanonical(pieces[4], 16);
  let result;
  try {
    const plaintext = keyring.decryptValue(value, context(row, encryptedKey), env);
    result = Buffer.from(plaintext, 'base64');
    assert(result.length === size && result.toString('base64') === plaintext);
  } catch { throw failure(); }
  return result;
}

async function limited(work) {
  if (inFlight >= 2) throw failure('staff_document_encryption_busy');
  inFlight++;
  try { return await work(); } finally { inFlight--; }
}
async function readBounded(storage, key, max) {
  const stream = await storage.getObjectStream(key);
  assert(stream && typeof stream[Symbol.asyncIterator] === 'function');
  // Fixed-size buffer prevents per-chunk object overhead from bypassing
  // the byte cap (e.g. malicious one-byte chunks).
  const buffer = Buffer.allocUnsafe(max);
  let length = 0;
  const timer = setTimeout(() => stream.destroy?.(failure()), 120000);
  try {
    for await (const chunk of stream) {
      assert(Buffer.isBuffer(chunk) || chunk instanceof Uint8Array);
      assert(length + chunk.length <= max);
      buffer.set(chunk, length);
      length += chunk.length;
    }
    assert(length > 0);
    return buffer.subarray(0, length);
  } finally {
    clearTimeout(timer);
    stream.destroy?.();
  }
}

// Called only in an authorized writer transaction (new INSERT RETURNING or
// backfill row lock). Register durable cleanup before uploading any object,
// independent of the transaction, so a crash or unknown commit outcome
// can't leave an untracked shadow. Queue rechecks live references before
// deletion. Never direct-delete an object that might be committed.
async function stageShadow({ row, bytes, client, storage, queue, onReserved, env = process.env }) {
  return limited(async () => {
    scope(row);
    // Bound transaction lifetime while network I/O happens; durable cleanup
    // grace exceeds this timeout by orders of magnitude.
    await client.query("SET LOCAL idle_in_transaction_session_timeout = '5min'");
    assert(!row.deleted_at && !row.encrypted_storage_key);
    const plaintext = bytes ?? await readBounded(storage, row.storage_key, MAX_DOCUMENT_BYTES);
    validateBytes(plaintext, row);
    const key = PREFIX + crypto.randomBytes(32).toString('hex') + '.enc';
    const envelope = seal(plaintext, row, key, env);
    await reserveStaffUpload({key,reason:'staff-document-encryption-staged',client,queue,onReserved});
    assert(await storage.uploadFile(key, envelope, 'application/octet-stream') === key);
    const persisted = await readBounded(storage, key, MAX_ENVELOPE_BYTES);
    assert(open(persisted, row, key, env).equals(plaintext));
    const { rows } = await client.query(
      `UPDATE restaurant_staff_documents
          SET encrypted_storage_key=$2, encrypted_payload_format=$3, encrypted_at=NOW()
        WHERE id=$1 AND restaurant_id=$4 AND storage_key=$5 AND deleted_at IS NULL
          AND encrypted_storage_key IS NULL RETURNING *`,
      [row.id, key, FORMAT, row.restaurant_id, row.storage_key]);
    assert(rows.length === 1);
    return rows[0];
  });
}
async function readShadow({ row, storage, env = process.env }, consume = bytes => bytes) {
  return limited(async () => {
    assert(!row.deleted_at && row.encrypted_payload_format === FORMAT && isEncryptedStaffDocumentKey(row.encrypted_storage_key));
    const envelope = await readBounded(storage, row.encrypted_storage_key, MAX_ENVELOPE_BYTES);
    return consume(open(envelope, row, row.encrypted_storage_key, env));
  });
}

// Bounded owner-selected range; no scheduler, no startup integration, no
// invocation while source gate is OFF. Lock every row for CAS + retention.
async function backfillBatch({ db, transaction, storage, queue, afterId = '0', limit = 10, env = process.env }) {
  assert(STAGE_STAFF_DOCUMENT_ENCRYPTION, 'staff_document_encryption_stage_disabled');
  return backfillBatchInternal({ db, transaction, storage, queue, afterId, limit, env });
}
async function backfillBatchInternal({ db, transaction, storage, queue, afterId = '0', limit = 10, env = process.env }) {
  assert(/^(0|[1-9][0-9]{0,18})$/.test(String(afterId)) && Number.isSafeInteger(limit) && limit >= 1 && limit <= 10);
  const { rows } = await db.query(
    `SELECT id FROM restaurant_staff_documents
     WHERE id>$1 AND deleted_at IS NULL AND encrypted_storage_key IS NULL
     ORDER BY id LIMIT $2`, [afterId, limit]);
  const result = { scanned: rows.length, staged: 0, skipped: 0, failed: 0, nextAfterId: String(afterId) };
  for (const { id } of rows) {
    result.nextAfterId = String(id);
    const reserved=[];
    try {
      const changed = await transaction(db, async client => {
        const { rows: [row] } = await client.query(
          `SELECT * FROM restaurant_staff_documents WHERE id=$1 AND deleted_at IS NULL
           AND encrypted_storage_key IS NULL FOR UPDATE`, [id]);
        if (!row) return false;
        await stageShadow({ row, client, storage, queue, onReserved:r=>reserved.push(r), env });
        return true;
      }, 'staff-document-encryption-backfill');
      if (changed) result.staged++; else result.skipped++;
    } catch { await refreshStaffReservations(db,reserved);result.failed++; }
  }
  return result; // failures are not proof; owner must repeat failed range
}

// Owner evidence: scan every active row in deterministic batches, not only
// those with a shadow. Verify actual authenticated ciphertext and equality
// with the retained original bytes before any future read cutover.
async function verifyBatch({ db, transaction, storage, afterId = '0', limit = 10, env = process.env }) {
  assert(STAGE_STAFF_DOCUMENT_ENCRYPTION, 'staff_document_encryption_stage_disabled');
  return verifyBatchInternal({ db, transaction, storage, afterId, limit, env });
}
async function verifyBatchInternal({ db, transaction, storage, afterId = '0', limit = 10, env = process.env }) {
  assert(/^(0|[1-9][0-9]{0,18})$/.test(String(afterId)) && Number.isSafeInteger(limit) && limit >= 1 && limit <= 10);
  const { rows } = await db.query(
    `SELECT id FROM restaurant_staff_documents WHERE id>$1 AND deleted_at IS NULL ORDER BY id LIMIT $2`, [afterId, limit]);
  const result = { scanned: rows.length, verified: 0, missing: 0, failed: 0, skipped: 0, nextAfterId: String(afterId) };
  for (const { id } of rows) {
    result.nextAfterId = String(id);
    try {
      const outcome = await transaction(db, async client => {
        const { rows: [row] } = await client.query('SELECT * FROM restaurant_staff_documents WHERE id=$1 AND deleted_at IS NULL FOR SHARE', [id]);
        if (!row) return 'skipped';
        if (!row.encrypted_storage_key || row.encrypted_payload_format !== FORMAT) return 'missing';
        await client.query("SET LOCAL idle_in_transaction_session_timeout = '5min'");
        return limited(async () => {
          const original = await readBounded(storage, row.storage_key, MAX_DOCUMENT_BYTES);
          validateBytes(original, row);
          const envelope = await readBounded(storage, row.encrypted_storage_key, MAX_ENVELOPE_BYTES);
          assert(open(envelope, row, row.encrypted_storage_key, env).equals(original));
          return 'verified';
        });
      }, 'staff-document-encryption-verification');
      result[outcome]++;
    } catch { result.failed++; }
  }
  return result;
}

module.exports = {
  STAGE_STAFF_DOCUMENT_ENCRYPTION, READ_STAFF_DOCUMENT_ENCRYPTION, FORMAT, MAX_DOCUMENT_BYTES,
  MAX_ENVELOPE_BYTES, isEncryptedStaffDocumentKey, isEncryptedStaffDocumentPrefix,
  explicitUploadKeyring, seal, open, stageShadow, readShadow, backfillBatch, backfillBatchInternal, verifyBatch, verifyBatchInternal,
};
