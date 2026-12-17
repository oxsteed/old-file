'use strict';
/**
 * Encryption rotation sweeper (spec 5.3): converts legacy v1 blobs and
 * retired-key v2 blobs to the active key, across every registered
 * encrypted column (server/security/encryptedColumns.js).
 *
 * Properties:
 *  - Batched and rate-limited (batchSize + optional delay between batches).
 *  - Idempotent: rows already on the active key are skipped; the UPDATE
 *    is guarded on the exact old ciphertext, so a concurrent writer wins
 *    and the sweeper never overwrites a fresher value.
 *  - Resumable: progress is the data itself. Re-running after a crash
 *    continues from whatever still classifies as v1/retired; the run row
 *    in encryption_rotation_runs records counts and outcome.
 *  - Fail closed per row: a blob that cannot be decrypted is counted as
 *    an error and left untouched, never nulled or guessed at. Money
 *    columns are re-encrypted byte-for-byte plaintext, never recomputed.
 *  - Dry-run/count mode reports v1 / retired / active / unknown counts
 *    per column without writing; that report is the zero-v1 proof.
 */
const pool = require('../db');
const logger = require('../utils/logger');
const { encrypt, decrypt, classifyCiphertext, getKeyringStatus } = require('../utils/encryption');
const { ENCRYPTED_COLUMNS, contextFor } = require('../security/encryptedColumns');

const V1_SQL_PATTERN = '^[0-9a-fA-F]{32}:[0-9a-fA-F]{32}:';

function quoteIdent(name) {
  return `"${String(name).replace(/"/g, '""')}"`;
}
function qualifiedTable(table) {
  return table.split('.').map(quoteIdent).join('.');
}

function activeKeyIds() {
  const status = getKeyringStatus();
  if (!status.configured) throw new Error(`Encryption keyring is not configured: ${status.error}`);
  return status.activeKeyIds;
}

/** Count ciphertext generations per registered column. Read-only. */
async function countCiphertextGenerations(db = pool, columns = ENCRYPTED_COLUMNS) {
  const active = activeKeyIds();
  const report = [];
  for (const entry of columns) {
    const { rows } = await db.query(
      `SELECT
         COUNT(*) FILTER (WHERE ${quoteIdent(entry.column)} ~ $1)::int AS v1,
         COUNT(*) FILTER (WHERE ${quoteIdent(entry.column)} LIKE 'v2.' || $2 || '.%')::int AS active,
         COUNT(*) FILTER (WHERE ${quoteIdent(entry.column)} LIKE 'v2.%'
           AND ${quoteIdent(entry.column)} NOT LIKE 'v2.' || $2 || '.%')::int AS retired,
         COUNT(*) FILTER (WHERE ${quoteIdent(entry.column)} IS NOT NULL
           AND ${quoteIdent(entry.column)} <> ''
           AND ${quoteIdent(entry.column)} !~ $1
           AND ${quoteIdent(entry.column)} NOT LIKE 'v2.%')::int AS unknown,
         COUNT(*) FILTER (WHERE ${quoteIdent(entry.column)} IS NOT NULL
           AND ${quoteIdent(entry.column)} <> '')::int AS total
       FROM ${qualifiedTable(entry.table)}`,
      [V1_SQL_PATTERN, active[entry.purpose]]);
    report.push({
      table: entry.table, column: entry.column, purpose: entry.purpose,
      activeKeyId: active[entry.purpose], ...rows[0],
    });
  }
  const totals = report.reduce((acc, r) => ({
    v1: acc.v1 + r.v1, active: acc.active + r.active,
    retired: acc.retired + r.retired, unknown: acc.unknown + r.unknown,
    total: acc.total + r.total,
  }), { v1: 0, active: 0, retired: 0, unknown: 0, total: 0 });
  return { columns: report, totals, zeroV1: totals.v1 === 0, zeroRetired: totals.retired === 0 };
}

async function sweepColumn(db, entry, { batchSize, maxBatches, delayMs, dryRun }) {
  const active = activeKeyIds();
  const activeKeyId = active[entry.purpose];
  const selectCols = [...new Set([...entry.pkColumns, entry.bindingColumn, entry.column].filter(Boolean))];
  const result = { table: entry.table, column: entry.column, converted: 0, skippedConcurrent: 0, errors: 0, batches: 0 };
  for (let batch = 0; batch < maxBatches; batch += 1) {
    const { rows } = await db.query(
      `SELECT ${selectCols.map(quoteIdent).join(', ')} FROM ${qualifiedTable(entry.table)}
        WHERE ${quoteIdent(entry.column)} IS NOT NULL AND ${quoteIdent(entry.column)} <> ''
          AND (${quoteIdent(entry.column)} ~ $1
               OR (${quoteIdent(entry.column)} LIKE 'v2.%'
                   AND ${quoteIdent(entry.column)} NOT LIKE 'v2.' || $2 || '.%'))
        LIMIT $3`,
      [V1_SQL_PATTERN, activeKeyId, batchSize]);
    if (rows.length === 0) break;
    result.batches += 1;
    if (dryRun) {
      result.converted += rows.length;
      break; // count mode: first batch size is a floor, counts come from countCiphertextGenerations
    }
    let progressed = 0;
    for (const row of rows) {
      const oldValue = row[entry.column];
      const info = classifyCiphertext(oldValue);
      if (info.format === 'v2' && info.keyId === activeKeyId) continue;
      let plaintext;
      try {
        plaintext = decrypt(oldValue, contextFor(entry, row));
      } catch (err) {
        result.errors += 1;
        logger.error('Encryption rotation: undecryptable blob left untouched', {
          table: entry.table, column: entry.column, format: info.format, error: err.message,
        });
        continue;
      }
      const newValue = encrypt(plaintext, contextFor(entry, row));
      const pkWhere = entry.pkColumns.map((pk, i) => `${quoteIdent(pk)} = $${i + 3}`).join(' AND ');
      const { rowCount } = await db.query(
        `UPDATE ${qualifiedTable(entry.table)} SET ${quoteIdent(entry.column)} = $1
          WHERE ${quoteIdent(entry.column)} = $2 AND ${pkWhere}`,
        [newValue, oldValue, ...entry.pkColumns.map((pk) => row[pk])]);
      if (rowCount === 1) { result.converted += 1; progressed += 1; } else { result.skippedConcurrent += 1; }
    }
    if (progressed === 0) break; // only errors/concurrent rows remain; do not spin
    if (delayMs > 0) await new Promise((resolve) => setTimeout(resolve, delayMs));
  }
  return result;
}

/**
 * Rehash legacy payout-destination fingerprints to the dedicated TIN HMAC
 * form. The plaintext account number is recovered from the encrypted
 * details (never logged); rows that cannot be decrypted are counted and
 * left on dual-read. Verification secret hashes cannot be recomputed
 * (the secret is unknown) and stay on dual-verify by design.
 */
async function sweepLegacyFingerprints(db, { batchSize, dryRun }) {
  const { fingerprintFor } = require('./creditPayoutDestinationService');
  const { rows } = await db.query(
    `SELECT id, user_id, country_code, encrypted_details, account_fingerprint
       FROM credit_payout_destinations
      WHERE account_fingerprint IS NOT NULL AND account_fingerprint NOT LIKE 'v2.%'
      LIMIT $1`, [batchSize]);
  const result = { converted: 0, errors: 0, remaining: rows.length };
  if (dryRun) return result;
  for (const row of rows) {
    try {
      const details = JSON.parse(decrypt(row.encrypted_details, {
        purpose: 'payout', table: 'credit_payout_destinations',
        column: 'encrypted_details', rowId: row.user_id,
      }));
      const fingerprint = fingerprintFor({
        countryCode: row.country_code, bankCode: details.bankCode, accountNumber: details.accountNumber,
      });
      const { rowCount } = await db.query(
        `UPDATE credit_payout_destinations SET account_fingerprint = $1
          WHERE id = $2 AND account_fingerprint = $3`,
        [fingerprint, row.id, row.account_fingerprint]);
      if (rowCount === 1) result.converted += 1;
    } catch (err) {
      result.errors += 1;
      logger.error('Encryption rotation: legacy fingerprint left on dual-read', {
        destinationId: row.id, error: err.message,
      });
    }
  }
  return result;
}

async function recordRun(db, run) {
  try {
    const { rows } = await db.query(
      `INSERT INTO encryption_rotation_runs
         (mode, actor_user_id, converted, skipped_concurrent, errors, report)
       VALUES ($1, $2, $3, $4, $5, $6::jsonb) RETURNING id, created_at`,
      [run.mode, run.actorUserId || null, run.converted, run.skippedConcurrent,
        run.errors, JSON.stringify(run.report)]);
    return rows[0];
  } catch (err) {
    // Audit persistence must not mask the sweep outcome; the caller still
    // receives the full report and the failure is logged loudly.
    logger.error('Encryption rotation run could not be recorded', { error: err.message });
    return null;
  }
}

/**
 * Run one sweep. Options: dryRun, batchSize (default 200), maxBatches per
 * column (default 50), delayMs between batches (default 0), actorUserId,
 * db (injectable for tests), columns (injectable subset for tests).
 */
async function runEncryptionRotationSweep(options = {}) {
  const db = options.db || pool;
  const dryRun = Boolean(options.dryRun);
  const batchSize = Math.min(Math.max(Number(options.batchSize) || 200, 1), 1000);
  const maxBatches = Math.min(Math.max(Number(options.maxBatches) || 50, 1), 10000);
  const delayMs = Math.min(Math.max(Number(options.delayMs) || 0, 0), 60000);
  const columns = options.columns || ENCRYPTED_COLUMNS;
  const before = await countCiphertextGenerations(db, columns);
  const perColumn = [];
  for (const entry of columns) {
    const result = await sweepColumn(db, entry, { batchSize, maxBatches, delayMs, dryRun });
    if (dryRun) {
      // Exact would-convert count from the generation census, not the
      // first-batch floor the dry-run scan stops at.
      const census = before.columns.find((c) => c.table === entry.table && c.column === entry.column);
      result.converted = census ? census.v1 + census.retired : result.converted;
    }
    perColumn.push(result);
  }
  const fingerprints = options.skipFingerprints
    ? { converted: 0, errors: 0, remaining: 0 }
    : await sweepLegacyFingerprints(db, { batchSize: batchSize * maxBatches, dryRun });
  const after = dryRun ? before : await countCiphertextGenerations(db, columns);
  const converted = perColumn.reduce((n, r) => n + r.converted, 0) + fingerprints.converted;
  const skippedConcurrent = perColumn.reduce((n, r) => n + r.skippedConcurrent, 0);
  const errors = perColumn.reduce((n, r) => n + r.errors, 0) + fingerprints.errors;
  const report = {
    mode: dryRun ? 'dry-run' : 'sweep',
    keyring: getKeyringStatus(),
    before: before.totals, after: after.totals,
    zeroV1: after.zeroV1, zeroRetired: after.zeroRetired,
    perColumn, fingerprints,
  };
  const runRow = dryRun ? null : await recordRun(db, {
    mode: report.mode, actorUserId: options.actorUserId,
    converted, skippedConcurrent, errors, report,
  });
  return { ...report, converted, skippedConcurrent, errors, runId: runRow?.id || null };
}

async function recentRotationRuns(db = pool, limit = 10) {
  const { rows } = await db.query(
    `SELECT id, mode, actor_user_id, converted, skipped_concurrent, errors, created_at
       FROM encryption_rotation_runs ORDER BY created_at DESC LIMIT $1`,
    [Math.min(Math.max(Number(limit) || 10, 1), 100)]);
  return rows;
}

module.exports = {
  countCiphertextGenerations,
  runEncryptionRotationSweep,
  recentRotationRuns,
  _internals: { sweepColumn, sweepLegacyFingerprints, V1_SQL_PATTERN },
};
