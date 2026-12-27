'use strict';

// Owner-operated CLI. Importing this file or its service cannot connect to a
// database. No production sweep or activation is launched by this script.
const { verifyUserContactReadiness, reindexVerifiedUserContactBatch } = require('../services/userContactReadiness');
function usage() { const error = new Error('contact_readiness_usage'); error.code = 'contact_readiness_usage'; throw error; }
function parseArgs(argv) {
  const [mode, ...rest] = argv;
  if (!['--verify-only', '--reindex-dry-run', '--reindex-apply'].includes(mode)) usage();
  const parsed = { mode, batchSize: 250, maxBatches: 10000 };
  const seen = new Set();
  for (let i=0; i<rest.length; i+=2) {
    const key = rest[i], value = rest[i+1];
    if (!value || seen.has(key) || !['--sweep-run-id','--batch-size','--max-batches'].includes(key)) usage();
    seen.add(key);
    if (!/^[1-9]\d*$/.test(value)) usage();
    if (key === '--sweep-run-id') { if (mode !== '--verify-only') usage(); parsed.sweepRunId = value; }
    else if (key === '--batch-size') { parsed.batchSize = Number(value); if (!Number.isSafeInteger(parsed.batchSize) || parsed.batchSize > 1000) usage(); }
    else { if (mode === '--verify-only') usage(); parsed.maxBatches = Number(value); if (!Number.isSafeInteger(parsed.maxBatches) || parsed.maxBatches > 100000) usage(); }
  }
  if (mode === '--verify-only' && !parsed.sweepRunId) usage();
  return parsed;
}

async function runWithPool(pool, options, env = process.env) {
  if (options.mode === '--verify-only') {
    const report = await verifyUserContactReadiness(pool, { sweepRunId: options.sweepRunId, batchSize: options.batchSize, env });
    return { report, exitCode: report.ready ? 0 : 1 };
  }
  const apply = options.mode === '--reindex-apply';
  let cursor = null, exhausted = false, batches = 0;
  const counts = { scanned: 0n, alreadyCurrent: 0n, wouldUpdate: 0n, updated: 0n, skippedConcurrent: 0n, unverified: 0n, errors: 0n };
  for (; batches < options.maxBatches && !exhausted; batches++) {
    const result = await reindexVerifiedUserContactBatch(pool, { afterId: cursor, batchSize: options.batchSize, apply, env });
    cursor = result.cursor; exhausted = result.exhausted;
    for (const key of Object.keys(counts)) counts[key] += BigInt(result.summary[key]);
  }
  const ok = exhausted && counts.skippedConcurrent === 0n && counts.unverified === 0n && counts.errors === 0n;
  return { report: { version: 'users-contact-reindex-v1', mode: apply ? 'apply' : 'dry-run', censusComplete: exhausted,
      reindexComplete: apply && ok, batches, counts: Object.fromEntries(Object.entries(counts).map(([k,v]) => [k,v.toString()])),
      sweepProofIssued: false, activationChanged: false }, exitCode: ok ? 0 : 1 };
}

async function main(argv, env = process.env) {
  const options = parseArgs(argv);
  if (require('../security/userContactWriteMode').contactWrite.encrypted) {
    const err = new Error('contact_readiness_legacy_proof_retired'); err.code = 'contact_readiness_legacy_proof_retired'; throw err;
  }
  // An explicitly configured target is mandatory. Do not use ambient libpq
  // host defaults or implicit sockets; shared app TLS builder is reused.
  if (!String(env.DATABASE_URL || '').trim()) { const err = new Error('contact_readiness_database_url_required'); err.code = 'contact_readiness_database_url_required'; throw err; }
  const { Pool } = require('pg');
  const { buildDatabaseConnectionConfig, parseDatabaseUrl } = require('../utils/databaseConfig');
  const parsed = parseDatabaseUrl(env.DATABASE_URL);
  // This operator-only tool accepts a deliberately narrow URL contract. Do
  // not permit libpq-style transport overrides or an implicit DB target,
  // even if an earlier app parser accepts them. Use the owner-approved
  // private service or verified TLS URL directly.
  if (parsed.pathname.length < 2 || [...parsed.searchParams.keys()].some(k => !['sslmode','application_name','connect_timeout'].includes(k))
    || parsed.searchParams.getAll('sslmode').length > 1 || String(env.NODE_TLS_REJECT_UNAUTHORIZED || '').trim() === '0') {
    const err = new Error('contact_readiness_database_target_invalid'); err.code = 'contact_readiness_database_target_invalid'; throw err;
  }
  const pool = new Pool({ ...buildDatabaseConnectionConfig(env.DATABASE_URL, env.NODE_ENV || 'production'),
    max: 1, application_name: 'oxsteed-user-contact-readiness', connectionTimeoutMillis: 10000, statement_timeout: 120000, idle_in_transaction_session_timeout: 60000 });
  // Suppress raw connection errors; the outer catch emits stable codes only.
  pool.on('error', () => {});
  try {
    const { report, exitCode } = await runWithPool(pool, options, env);
    console.log(JSON.stringify(report, null, 2));
    process.exitCode = exitCode;
  } finally { await pool.end(); }
}
if (require.main === module) main(process.argv.slice(2)).catch(err => {
  const code = typeof err?.code === 'string' && /^contact_readiness_[a-z_]+$/.test(err.code) ? err.code : 'contact_readiness_failed';
  console.error(JSON.stringify({ ready: false, code, activationChanged: false })); process.exitCode = 1;
});
module.exports = { parseArgs, runWithPool };
