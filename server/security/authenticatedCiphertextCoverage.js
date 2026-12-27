'use strict';

/**
 * Owner-only, bounded evidence for registered ciphertext CELLS. Never a
 * whole-storage/zero-plaintext/read-cutover/key-retirement attestation.
 * Production invocation requires a later reviewed source change.
 */
const { performance } = require('node:perf_hooks');
const { ENCRYPTED_COLUMNS, contextFor } = require('./encryptedColumns');
const { loadKeyring, classifyCiphertext, deriveBootstrapDek, _internals } = require('../utils/encryptionKeyring');

const OWNER_CENSUS_ENABLED = false;
const LIMITS = Object.freeze({
  batchSize: 25, maxRowsPerColumn: 50000, maxCells: 100000, maxValueBytes: 1024 * 1024,
  maxDurationMs: 120000,
});
const COUNTS = [
  'scanned', 'nullCells', 'emptyCells', 'oversizedCells', 'malformed', 'unknownFormat',
  'unknownKey', 'wrongPurpose', 'missingBinding', 'authenticationFailed',
  'legacyUnreadable', 'legacyAuthenticated', 'retiredAuthenticated', 'currentAuthenticated',
];

function counters() { return Object.fromEntries(COUNTS.map(name => [name, 0])); }
function quote(name) { return '"' + String(name).replace(/"/g, '""') + '"'; }
function tableName(entry) { return entry.table.split('.').map(quote).join('.'); }
function qualified(name) { return 't.' + quote(name); }

function explicitRing(env) {
  try {
    const ring = loadKeyring(env);
    if (ring.mode !== 'explicit-wrapped' || ring.kekSource !== 'OXSTEED_KEK') throw new Error();
    const kek = Buffer.from(env.OXSTEED_KEK.trim(), 'hex');
    const legacy = env.ENCRYPTION_KEY
      ? (/^[0-9a-f]{64}$/i.test(env.ENCRYPTION_KEY.trim()) ? Buffer.from(env.ENCRYPTION_KEY.trim(), 'hex') : null)
      : null;
    if ((env.ENCRYPTION_KEY && !legacy) || (legacy && kek.equals(legacy))) throw new Error();
    // v2 AAD does not independently authenticate keyId. Distinct key
    // material is required so two generation IDs cannot authenticate the
    // same value merely by relabeling its envelope prefix.
    const distinctDeks = new Set();
    for (const entry of ring.keys.values()) {
      const fingerprint = entry.dek.toString('hex');
      if (distinctDeks.has(fingerprint)) throw new Error();
      distinctDeks.add(fingerprint);
    }
    for (const active of ring.activeByPurpose.values()) {
      if (active.keyId === active.purpose + '-bootstrap-1' ||
        active.dek.equals(kek) || active.dek.equals(deriveBootstrapDek(kek, active.purpose)) ||
        (legacy && (active.dek.equals(legacy) || active.dek.equals(deriveBootstrapDek(legacy, active.purpose))))) {
        throw new Error();
      }
    }
    // This guard also rejects noncanonical wrappers against versions of the
    // central keyring that predate strict envelope decoding.
    const raw = JSON.parse(env.OXSTEED_DEK_KEYRING);
    for (const record of Array.isArray(raw) ? raw : raw.keys) {
      const parts = record.wrapped.split('.');
      if (parts.length !== 4 || parts[0] !== 'w1' ||
        !canonicalSegment(parts[1], 12) || !canonicalSegment(parts[2], 32) || !canonicalSegment(parts[3], 16)) {
        throw new Error();
      }
    }
    return ring;
  } catch {
    throw new Error('Authenticated coverage requires a valid explicit wrapped keyring and dedicated KEK');
  }
}

function canonicalSegment(value, bytes) {
  if (!/^[A-Za-z0-9_-]*$/.test(value)) return false;
  const decoded = Buffer.from(value, 'base64url');
  return decoded.toString('base64url') === value && (bytes === undefined || decoded.length === bytes);
}

function classifyCell(entry, row, ring, env, counts) {
  counts.scanned++;
  if (row.oversized) { counts.oversizedCells++; return; }
  const value = row.ciphertext;
  if (value === null) { counts.nullCells++; return; }
  if (value === '') { counts.emptyCells++; return; }
  if (typeof value !== 'string') { counts.malformed++; return; }
  const info = classifyCiphertext(value);
  if (info.format === 'v1') {
    if (value.split(':')[2].length % 2) { counts.malformed++; return; }
    if (!env.ENCRYPTION_KEY) { counts.legacyUnreadable++; return; }
    try {
      _internals.decryptWithKeyring(ring, value, contextFor(entry, row), env);
      counts.legacyAuthenticated++;
    } catch { counts.authenticationFailed++; }
    return;
  }
  if (info.format !== 'v2') {
    // Recognize malformed legacy-looking envelopes without treating arbitrary
    // plaintext as a valid legacy value.
    if (/^[0-9a-f]{32}:/i.test(value)) counts.malformed++;
    else counts.unknownFormat++;
    return;
  }
  const parts = value.split('.');
  if (parts.length !== 5 || !/^[a-z][a-z0-9-]{1,63}$/.test(parts[1]) ||
    !canonicalSegment(parts[2], 12) || !canonicalSegment(parts[3]) || !canonicalSegment(parts[4], 16)) {
    counts.malformed++;
    return;
  }
  const key = ring.keys.get(parts[1]);
  if (!key) { counts.unknownKey++; return; }
  if (key.purpose !== entry.purpose) { counts.wrongPurpose++; return; }
  if (entry.bindingColumn && (row[entry.bindingColumn] == null || row[entry.bindingColumn] === '')) {
    counts.missingBinding++;
    return;
  }
  try {
    _internals.decryptWithKeyring(ring, value, contextFor(entry, row), env);
    if (key.status === 'active' && ring.activeByPurpose.get(entry.purpose) === key) counts.currentAuthenticated++;
    else if (key.status === 'retired') counts.retiredAuthenticated++;
    else counts.unknownKey++;
  } catch { counts.authenticationFailed++; }
}

function checkedLimits(overrides = {}) {
  const out = { ...LIMITS, ...overrides };
  for (const [k, maximum] of Object.entries(LIMITS)) {
    if (!Number.isSafeInteger(out[k]) || out[k] < 1 || out[k] > maximum) {
      throw new Error('Invalid authenticated coverage bounds');
    }
  }
  return out;
}

async function ensureExactPk(client, entry) {
  // Refuse to claim a complete keyset scan if the schema drifted from the
  // registered primary-key contract. No row identifiers returned.
  const relation = await client.query(
    `SELECT c.relkind, EXISTS (SELECT 1 FROM pg_inherits h WHERE h.inhparent = c.oid) AS has_children
       FROM pg_class c WHERE c.oid = to_regclass($1)`, [entry.table]);
  if (relation.rows.length !== 1 ||
      !['r', 'p'].includes(relation.rows[0].relkind) ||
      (relation.rows[0].relkind === 'r' && relation.rows[0].has_children !== false)) {
    throw new Error('Registered table cannot guarantee globally unique keyset order');
  }
  const { rows } = await client.query(
    `SELECT a.attname AS name FROM pg_index i
       JOIN LATERAL unnest(i.indkey) WITH ORDINALITY AS k(attnum, ordinal) ON TRUE
       JOIN pg_attribute a ON a.attrelid = i.indrelid AND a.attnum = k.attnum
      WHERE i.indrelid = to_regclass($1) AND i.indisprimary AND k.ordinal <= i.indnkeyatts
      ORDER BY k.ordinal`, [entry.table]);
  if (rows.length !== entry.pkColumns.length ||
      !rows.every((r, n) => r.name === entry.pkColumns[n])) {
    throw new Error('Registered primary-key contract does not match the schema');
  }
  const column = await client.query(
    'SELECT attnotnull FROM pg_attribute WHERE attrelid = to_regclass($1) AND attname = $2 AND attnum > 0 AND NOT attisdropped',
    [entry.table, entry.column]);
  if (column.rows.length !== 1 || typeof column.rows[0].attnotnull !== 'boolean') {
    throw new Error('Registered ciphertext column does not match the schema');
  }
  return !column.rows[0].attnotnull;
}

async function scanColumn(client, entry, ring, env, limits, remaining, deadline) {
  const counts = counters();
  const cap = Math.min(limits.maxRowsPerColumn, remaining);
  let complete = false;
  if (!cap || performance.now() >= deadline) return { counts, complete, schemaAllowsNull: null };
  const schemaAllowsNull = await ensureExactPk(client, entry);
  const pk = entry.pkColumns.map(qualified);
  const columns = [...new Set([...entry.pkColumns, entry.bindingColumn].filter(Boolean))];
  // Preserve exact bigint/uuid/text representations in cursor and AAD;
  // ordering/comparison use the underlying typed PK, not lexical text.
  const select = columns.map(name => `${qualified(name)}::text AS ${quote(name)}`);
  const cipher = qualified(entry.column);
  let cursor = null;
  for (;;) {
    if (performance.now() >= deadline) break;
    const take = Math.min(limits.batchSize, cap - counts.scanned);
    const params = [limits.maxValueBytes, ...(cursor || []), take + 1];
    const predicate = cursor ? `WHERE (${pk.join(', ')}) > (${pk.map((_, n) => '$' + (n + 2)).join(', ')})` : '';
    const { rows } = await client.query(
      `SELECT ${select.join(', ')},
              COALESCE(octet_length(${cipher}) > $1, FALSE) AS oversized,
              CASE WHEN octet_length(${cipher}) <= $1 THEN ${cipher} END AS ciphertext
         FROM ${tableName(entry)} AS t ${predicate}
        ORDER BY ${pk.join(', ')}
        LIMIT $${params.length}`, params);
    // Fetch one extra row as an exhaustion witness. Never claim full coverage
    // based merely on having processed exactly the configured bound.
    if (rows.length > take + 1) throw new Error('Invalid bounded census result');
    for (const row of rows.slice(0, take)) {
      if (performance.now() >= deadline) return { counts, complete: false, schemaAllowsNull };
      classifyCell(entry, row, ring, env, counts);
      cursor = entry.pkColumns.map(name => row[name]);
      if (cursor.some(value => value == null)) throw new Error('Invalid census primary key');
    }
    if (rows.length <= take) { complete = true; break; }
    if (counts.scanned >= cap) break;
  }
  return { counts, complete, schemaAllowsNull };
}

// Test-only seam can use a synthetic DB and explicit fixtures; production
// wrapper below always uses the registered inventory, never caller selectors.
async function census(client, { env, columns, limits: inputLimits } = {}) {
  if (!env || !Array.isArray(columns) || !columns.length) throw new Error('Invalid census inputs');
  // Pin configuration for this entire evidence snapshot.
  const pinnedEnv = Object.freeze({
    OXSTEED_KEK: env.OXSTEED_KEK, OXSTEED_DEK_KEYRING: env.OXSTEED_DEK_KEYRING,
    ENCRYPTION_KEY: env.ENCRYPTION_KEY,
  });
  const ring = explicitRing(pinnedEnv);
  const limits = checkedLimits(inputLimits);
  const deadline = performance.now() + limits.maxDurationMs;
  const totals = counters();
  const report = [];
  let began = false;
  try {
    await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    began = true;
    await client.query("SET LOCAL statement_timeout = '5s'");
    // Reject filtered RLS views rather than silently reporting a role-scoped
    // subset as full storage coverage.
    await client.query("SET LOCAL row_security = off");
    const posture = await client.query(
      "SELECT current_setting('transaction_isolation') AS isolation, current_setting('transaction_read_only') AS read_only, current_setting('row_security') AS row_security");
    if (posture.rows.length !== 1 || posture.rows[0].isolation !== 'repeatable read' ||
        posture.rows[0].read_only !== 'on' || posture.rows[0].row_security !== 'off') {
      throw new Error('Snapshot posture not established');
    }
    for (const entry of columns) {
      const { counts, complete, schemaAllowsNull } = await scanColumn(client, entry, ring, pinnedEnv, limits, limits.maxCells - totals.scanned, deadline);
      for (const name of COUNTS) totals[name] += counts[name];
      report.push({
        table: entry.table, column: entry.column, purpose: entry.purpose,
        activeKeyId: ring.activeByPurpose.get(entry.purpose).keyId,
        binding: entry.bindingColumn ? 'registered-binding-column' : 'registered-column-only',
        schemaAllowsNull, nullCoverage: 'semantic-expectation-not-determined', complete, ...counts,
      });
    }
    await client.query('COMMIT');
    began = false;
  } catch {
    if (began) { try { await client.query('ROLLBACK'); } catch { /* no query details escape */ } }
    throw new Error('Authenticated coverage census failed; no usable proof');
  }
  const complete = report.every(column => column.complete);
  const nonNull = totals.scanned - totals.nullCells;
  return {
    evidenceMode: 'authenticated-registered-cells-only',
    complete, nonNullCurrentAuthenticated: complete && nonNull === totals.currentAuthenticated,
    allStorageProtected: false, nullCoverage: 'not-determined', legacyV1RowBound: false,
    limits, totals, columns: report,
  };
}

async function runOwnerAuthenticatedCoverage({ pool, limits } = {}) {
  if (!OWNER_CENSUS_ENABLED) throw new Error('Owner authenticated coverage is not enabled in this release');
  const client = await (pool || require('../db')).connect();
  try {
    return await census(client, { env: process.env, columns: ENCRYPTED_COLUMNS, limits });
  } finally { client.release(); }
}

module.exports = { runOwnerAuthenticatedCoverage, _test: { census } };
