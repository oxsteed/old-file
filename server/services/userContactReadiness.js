'use strict';

// Operator-only, code-side evidence. Never switches the read gate, never reads
// production on import, and never outputs a contact value, ciphertext, index,
// row ID, DB URL or key. Input pool must be explicitly supplied by the operator.
const { keyringStatus, validateKeyringOrThrow, decryptValue, classifyCiphertext } = require('../utils/encryptionKeyring');
const { blindIndex, blindIndexKeySource } = require('../utils/blindIndex');
const { normalizeEmail, normalizePhone, userContactBlindIndexes } = require('../security/contactFields');
const { contactWrite } = require('../security/userContactWriteMode');
const { auditUserContactRows } = require('../security/userContactReadAudit');

const VERSION = 'users-contact-readiness-v1';
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const MAX_PG_BIGINT = 9223372036854775807n;
const MAX_SWEEP_AGE_MS = 24 * 60 * 60 * 1000;
function fail(code) { const err = new Error(code); err.code = code; return err; }
function requireSafe(condition, code) { if (!condition) throw fail(code); }
function count(value) {
  const s = String(value);
  requireSafe(/^\d+$/.test(s) && BigInt(s) <= MAX_PG_BIGINT, 'contact_readiness_count_invalid');
  return BigInt(s);
}
function sweepId(value) {
  const s = String(value || '');
  requireSafe(/^[1-9]\d{0,18}$/.test(s) && BigInt(s) <= MAX_PG_BIGINT, 'contact_readiness_sweep_id_required');
  return s;
}
function size(value) {
  const n = Number(value ?? 250);
  requireSafe(Number.isSafeInteger(n) && n >= 1 && n <= 1000, 'contact_readiness_batch_size_invalid');
  return n;
}

function explicitContactKeyState(env = process.env) {
  // Do not allow the bootstrap-derived DEK/HMAC to become a cutover proof.
  // Existing keys are validated by the repo's authenticated keyring, not a
  // second implementation. The probe is a purpose-separated HMAC of *fixed
  // public non-contact text*, useful to compare the actual current BI key
  // between the owner's proof and subsequent review. It is not a key or an
  // approval token and cannot authenticate an arbitrary proof file.
  try {
    const status = keyringStatus(env);
    requireSafe(status.configured === true && status.mode === 'explicit-wrapped'
      && status.kekSource === 'OXSTEED_KEK' && blindIndexKeySource(env) === 'dedicated'
      && typeof status.activeKeyIds?.contact === 'string', 'contact_readiness_explicit_keys_required');
    validateKeyringOrThrow(env);
    return {
      mode: status.mode, contactKeyId: status.activeKeyIds.contact, blindIndexKeySource: 'dedicated',
      blindIndexProbe: blindIndex('contact-email', 'generic', 'oxsteed-users-contact-readiness-v1-public-probe', env),
    };
  } catch (_) { throw fail('contact_readiness_explicit_keys_required'); }
}

function qualifySweepRow(row, id, keys) {
  const report = row?.report;
  const surface = report?.plaintextSecrets?.surfaces?.userContactBlindIndexes;
  const problems = [];
  if (!row || String(row.id) !== id || row.mode !== 'sweep' || report?.mode !== 'sweep') problems.push('persisted_non_dry_run_sweep_required');
  if (!row || row.errors == null || count(row.errors) !== 0n || !surface || surface.errors !== 0 || surface.remainingPlaintext !== 0 || report?.plaintextSecrets?.skipped === true) problems.push('contact_sweep_not_complete');
  if (!report?.keyring || report.keyring.mode !== keys.mode || report.keyring.kekSource !== 'OXSTEED_KEK' || report.keyring.activeKeyIds?.contact !== keys.contactKeyId) problems.push('sweep_contact_keyring_mismatch');
  // Missing or invalid timestamp is never proof (report may have been built
  // without persisted audit). Snapshot DB timestamp, not local time, is used.
  if (!row?.created_at || !Number.isFinite(new Date(row.created_at).getTime()) || !row?.snapshot_at || !Number.isFinite(new Date(row.snapshot_at).getTime()) || new Date(row.created_at) > new Date(row.snapshot_at)) problems.push('sweep_timestamp_invalid');
  else if (new Date(row.snapshot_at) - new Date(row.created_at) > MAX_SWEEP_AGE_MS) problems.push('sweep_not_recent');
  return problems;
}

function emptyCensus() {
  return { activeRows: 0n, skippedDeleted: 0n, missingPlaintextEmail: 0n,
    email: { missingCipherOrIndex: 0n, inconsistentNull: 0n, corrupt: 0n, indexMismatch: 0n, plaintextMismatch: 0n },
    phone: { missingCipherOrIndex: 0n, inconsistentNull: 0n, corrupt: 0n, indexMismatch: 0n, plaintextMismatch: 0n } };
}
function mergeCensus(total, partial) {
  for (const key of ['activeRows', 'skippedDeleted', 'missingPlaintextEmail']) total[key] += count(partial[key]);
  for (const kind of ['email', 'phone']) for (const key of Object.keys(total[kind])) total[kind][key] += count(partial[kind][key]);
}
function jsonCounts(value) {
  if (typeof value === 'bigint') return value.toString();
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([k,v]) => [k, jsonCounts(v)]));
  return value;
}
function contactCensusProblems(total) {
  const failures = [];
  if (total.missingPlaintextEmail !== 0n) failures.push('missing_active_plaintext_email');
  for (const kind of ['email', 'phone']) for (const [key, value] of Object.entries(total[kind])) if (value !== 0n) failures.push(`${kind}_${key}`);
  return failures;
}

async function verifyUserContactReadiness(pool, { sweepRunId, env = process.env, batchSize } = {}) {
  if (contactWrite.encrypted) throw fail('contact_readiness_legacy_proof_retired');
  const id = sweepId(sweepRunId);
  const limit = size(batchSize);
  const keys = explicitContactKeyState(env);
  let client;
  try { client = await pool.connect(); } catch (_) { throw fail('contact_readiness_connection_failed'); }
  let inTransaction = false;
  try {
    // One snapshot for persisted sweep, classification and exact keyset
    // census. No writes, no table locks, no unbounded OFFSET/fallback.
    await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    inTransaction = true;
    const { rows: runs } = await client.query(
      `SELECT id::text, mode, errors, report, created_at, transaction_timestamp() AS snapshot_at
         FROM encryption_rotation_runs WHERE id = $1::bigint`, [id]);
    const row = runs.length === 1 ? runs[0] : null;
    const problems = qualifySweepRow(row, id, keys);
    if (problems.length) {
      await client.query('ROLLBACK'); inTransaction = false;
      return { version: VERSION, ready: false, sweepRunId: id, reasons: problems, censusComplete: false };
    }
    const { rows: totals } = await client.query(`SELECT
         COUNT(*)::bigint AS all_rows,
         COUNT(*) FILTER (WHERE deleted_at IS NULL)::bigint AS active_rows,
         COUNT(*) FILTER (WHERE deleted_at IS NOT NULL)::bigint AS deleted_rows,
         COUNT(*) FILTER (WHERE deleted_at IS NULL AND is_internal_contact_domain IS NULL)::bigint AS active_unclassified,
         COUNT(*) FILTER (WHERE is_internal_contact_domain IS DISTINCT FROM users_internal_system_classification(email))::bigint AS classification_mismatched
       FROM users`);
    requireSafe(totals.length === 1, 'contact_readiness_census_unavailable');
    const expected = Object.fromEntries(['all_rows','active_rows','deleted_rows','active_unclassified','classification_mismatched'].map(k => [k,count(totals[0][k])]));
    requireSafe(expected.active_rows + expected.deleted_rows === expected.all_rows, 'contact_readiness_census_inconsistent');
    const total = emptyCensus();
    const nonActiveGeneration = { email: 0n, phone: 0n };
    let cursor = null; let batches = 0;
    for (;;) {
      const { rows } = await client.query(`SELECT id, email, phone, email_encrypted, email_blind_index, phone_encrypted, phone_blind_index, deleted_at
           FROM users WHERE deleted_at IS NULL AND ($1::uuid IS NULL OR id > $1::uuid)
          ORDER BY id ASC LIMIT $2`, [cursor, limit]);
      requireSafe(Array.isArray(rows) && rows.length <= limit, 'contact_readiness_census_unavailable');
      if (!rows.length) break;
      for (const user of rows) {
        requireSafe(typeof user.id === 'string' && UUID_RE.test(user.id) && (!cursor || user.id > cursor) && user.deleted_at === null, 'contact_readiness_census_inconsistent');
        cursor = user.id;
        for (const field of ['email','phone']) {
          const ciphertext = user[`${field}_encrypted`];
          if (ciphertext != null && classifyCiphertext(ciphertext).keyId !== keys.contactKeyId) nonActiveGeneration[field]++;
        }
      }
      mergeCensus(total, auditUserContactRows(rows, env));
      requireSafe(total.activeRows <= expected.active_rows, 'contact_readiness_census_inconsistent');
      batches++;
    }
    requireSafe(total.activeRows === expected.active_rows && total.skippedDeleted === 0n, 'contact_readiness_census_incomplete');
    // An empty DB is not a production data migration proof. Nor may an
    // unclassified active row silently disappear inside strict admin lists.
    if (expected.active_rows === 0n) problems.push('empty_contact_census');
    if (expected.active_unclassified !== 0n) problems.push('active_user_classification_missing');
    if (expected.classification_mismatched !== 0n) problems.push('user_classification_mismatch');
    problems.push(...contactCensusProblems(total));
    for (const [field, value] of Object.entries(nonActiveGeneration)) if (value !== 0n) problems.push(`${field}_non_active_generation`);
    requireSafe(JSON.stringify(keys) === JSON.stringify(explicitContactKeyState(env)), 'contact_readiness_key_changed');
    await client.query('COMMIT'); inTransaction = false;
    return { version: VERSION, ready: problems.length === 0, censusComplete: true,
      sweepRunId: id, sweepRecordedAt: new Date(row.created_at).toISOString(), snapshotAt: new Date(row.snapshot_at).toISOString(),
      keys, batches, counts: jsonCounts({ ...expected, integrity: total, nonActiveGeneration }), reasons: problems,
      activationChanged: false };
  } catch (err) {
    if (inTransaction) await client.query('ROLLBACK').catch(() => {});
    // Never propagate an error that might include a query string, raw row,
    // DSN, key material or contact field. The CLI reports stable codes only.
    if (typeof err?.code === 'string' && err.code.startsWith('contact_readiness_')) throw err;
    throw fail('contact_readiness_verification_failed');
  } finally { client.release(); }
}

// Verify existing ciphertext against the corresponding current plaintext
// before re-indexing. Missing and corrupt present ciphertext is an error to
// report, not authority to overwrite/re-encrypt or guess a destination.
function verifiedReindexCandidate(row, env) {
  const original = { email: normalizeEmail(row.email), phone: normalizePhone(row.phone) };
  if (!original.email || row.deleted_at !== null) throw fail('contact_readiness_reindex_unverified_row');
  for (const field of ['email', 'phone']) {
    const ciphertext = row[`${field}_encrypted`];
    if (original[field] === null) {
      if (ciphertext !== null || row[`${field}_blind_index`] !== null) throw fail('contact_readiness_reindex_unverified_row');
    } else {
      if (typeof ciphertext !== 'string' || !ciphertext.startsWith('v2.')) throw fail('contact_readiness_reindex_unverified_row');
      try {
        const value = decryptValue(ciphertext, { purpose: 'contact', table: 'users', column: `${field}_encrypted`, rowId: row.id }, env);
        if (value !== original[field]) throw fail('contact_readiness_reindex_unverified_row');
      } catch (_) { throw fail('contact_readiness_reindex_unverified_row'); }
    }
  }
  return userContactBlindIndexes(original.email, original.phone, env);
}

async function reindexVerifiedUserContactBatch(db, { afterId = null, batchSize, apply = false, env = process.env } = {}) {
  if (contactWrite.encrypted) throw fail('contact_readiness_legacy_proof_retired');
  requireSafe(afterId === null || (typeof afterId === 'string' && UUID_RE.test(afterId)), 'contact_readiness_batch_cursor_invalid');
  requireSafe(typeof apply === 'boolean', 'contact_readiness_reindex_mode_invalid');
  const limit = size(batchSize);
  const keys = explicitContactKeyState(env);
  const summary = { scanned: 0, alreadyCurrent: 0, wouldUpdate: 0, updated: 0, skippedConcurrent: 0, unverified: 0, errors: 0 };
  const { rows } = await db.query(`SELECT id, email, phone, email_encrypted, email_blind_index, phone_encrypted, phone_blind_index, deleted_at
        FROM users WHERE deleted_at IS NULL AND ($1::uuid IS NULL OR id > $1::uuid) ORDER BY id ASC LIMIT $2`, [afterId, limit]);
  requireSafe(Array.isArray(rows) && rows.length <= limit, 'contact_readiness_census_unavailable');
  let cursor = afterId;
  for (const row of rows) {
    requireSafe(typeof row.id === 'string' && UUID_RE.test(row.id) && (!cursor || row.id > cursor) && row.deleted_at === null, 'contact_readiness_census_inconsistent');
    cursor = row.id; summary.scanned++;
    let indices;
    try { indices = verifiedReindexCandidate(row, env); }
    catch (_) { summary.unverified++; continue; }
    if (indices.email_blind_index === row.email_blind_index && indices.phone_blind_index === row.phone_blind_index) { summary.alreadyCurrent++; continue; }
    summary.wouldUpdate++;
    if (!apply) continue;
    requireSafe(JSON.stringify(keys) === JSON.stringify(explicitContactKeyState(env)), 'contact_readiness_key_changed');
    try {
      const result = await db.query(`UPDATE users SET email_blind_index = $1, phone_blind_index = $2
          WHERE id = $3 AND deleted_at IS NULL AND email IS NOT DISTINCT FROM $4 AND phone IS NOT DISTINCT FROM $5
            AND email_encrypted IS NOT DISTINCT FROM $6 AND phone_encrypted IS NOT DISTINCT FROM $7
            AND email_blind_index IS NOT DISTINCT FROM $8 AND phone_blind_index IS NOT DISTINCT FROM $9`,
        [indices.email_blind_index, indices.phone_blind_index, row.id, row.email, row.phone,
          row.email_encrypted, row.phone_encrypted,row.email_blind_index,row.phone_blind_index]);
      if (result.rowCount === 1) summary.updated++; else if (result.rowCount === 0) summary.skippedConcurrent++; else throw fail('contact_readiness_reindex_rowcount_invalid');
    } catch (_) { summary.errors++; }
  }
  requireSafe(JSON.stringify(keys) === JSON.stringify(explicitContactKeyState(env)), 'contact_readiness_key_changed');
  // The caller needs cursor in memory only, not in a user-facing report.
  return { summary, cursor, exhausted: rows.length < limit };
}

module.exports = { verifyUserContactReadiness, reindexVerifiedUserContactBatch, explicitContactKeyState };
