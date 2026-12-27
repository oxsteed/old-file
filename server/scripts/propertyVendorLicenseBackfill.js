'use strict';

// Operator only, no auto-run from app/worker. Dry-run and verify are read-only.
// Apply requires a deliberate additional acknowledgment; never drops/nulls legacy.
const { runVendorLicenseBackfill, verifyVendorLicenseCoverage } = require('../security/propertyVendorLicenseBackfill');
const { requireExplicitIdentityKeyring } = require('../security/propertyVendorIdentity');
function parseArgs(args) {
  const modes = args.filter(v => ['--dry-run','--apply','--verify'].includes(v));
  if (modes.length !== 1) throw new Error('Choose exactly one: --dry-run, --apply, --verify');
  const opts = {};
  for (let i=0;i<args.length;i+=1) {
    if (args[i] === '--batch-size' || args[i] === '--max-batches') {
      const key = args[i] === '--batch-size' ? 'batchSize' : 'maxBatches';
      if (opts[key] !== undefined || !/^\d+$/.test(args[i+1] || '')) throw new Error('Invalid batch option');
      opts[key] = Number(args[++i]);
    } else if (!['--dry-run','--apply','--verify','--ack-legacy-dual-write'].includes(args[i])) throw new Error('Unknown option');
  }
  if (modes[0] === '--apply' && !args.includes('--ack-legacy-dual-write')) throw new Error('Apply requires --ack-legacy-dual-write');
  return { mode: modes[0], opts };
}
async function main(args = process.argv.slice(2)) {
  let pool;
  try {
    const { mode, opts } = parseArgs(args);
    if (mode !== '--dry-run') requireExplicitIdentityKeyring();
    // Resolve DB only after explicit validated mode and required keyring. Importing this module
    // for tests or app inspection opens no client.
    pool = require('../db');
    const report = mode === '--verify'
      ? await verifyVendorLicenseCoverage(pool, opts)
      : await runVendorLicenseBackfill(pool, { ...opts, apply: mode === '--apply' });
    console.log(JSON.stringify(report));
    return mode === '--verify' ? (report.zeroCoverageDebt ? 0 : 1)
      : report.errors || (mode === '--apply' && report.remaining) ? 1 : 0;
  } catch {
    console.error('Vendor license backfill refused or failed (no record details printed).');
    return 1;
  } finally { if (pool) await pool.end(); }
}
if (require.main === module) main().then(code => { process.exitCode=code; }).catch(() => {
  console.error('Vendor license backfill failed to close (no record details printed).');process.exitCode=1;
});
module.exports={parseArgs,main};
