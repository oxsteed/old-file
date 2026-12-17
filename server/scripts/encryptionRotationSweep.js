'use strict';
/**
 * Operator CLI for the encryption rotation sweeper.
 *   node scripts/encryptionRotationSweep.js [--dry-run] [--batch-size N]
 *                                           [--max-batches N] [--delay-ms N]
 * Prints the JSON report (counts and key ids only). Exit 1 when errors
 * were counted or, for a real sweep, v1/retired blobs remain.
 */
const { runEncryptionRotationSweep } = require('../services/encryptionRotationSweeper');

function argValue(name) {
  const idx = process.argv.indexOf(name);
  return idx === -1 ? undefined : process.argv[idx + 1];
}

(async () => {
  const dryRun = process.argv.includes('--dry-run');
  const report = await runEncryptionRotationSweep({
    dryRun,
    batchSize: argValue('--batch-size') ? Number(argValue('--batch-size')) : undefined,
    maxBatches: argValue('--max-batches') ? Number(argValue('--max-batches')) : undefined,
    delayMs: argValue('--delay-ms') ? Number(argValue('--delay-ms')) : undefined,
  });
  console.log(JSON.stringify(report, null, 2));
  if (report.errors > 0) process.exit(1);
  if (!dryRun && (!report.zeroV1 || !report.zeroRetired)) process.exit(1);
  process.exit(0);
})().catch((err) => {
  console.error(`Encryption rotation sweep failed: ${err.message}`);
  process.exit(1);
});
