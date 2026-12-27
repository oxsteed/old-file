'use strict';

// Offline verifier; the explicit isolated-restore mode creates only a
// disposable local PostgreSQL cluster. Never contacts existing services.
const { verifySnapshot, verifySnapshotPair, verifyDecryption, requireValue } = require('./encrypted-backup-lib.cjs');

const { restoreApp } = require('./offline-app-restore.cjs');

function argumentsFor(args) {
  const [mode, directory, ...rest] = args;
  requireValue(['--check', '--check-pair', '--offline-decrypt-check', '--offline-app-restore-check'].includes(mode) && directory, 'offline_verifier_usage');
  if (mode === '--check') {
    requireValue(rest.length === 0, 'offline_verifier_usage');
    return { mode, directory };
  }
  if (mode === '--check-pair') {
    requireValue(rest.length === 1 && rest[0], 'offline_verifier_usage');
    return { mode, directory, mirror: rest[0] };
  }
  if (mode === '--offline-app-restore-check') {
    requireValue(rest[0] === '--isolated-offline-disposable' && rest[1] === '--scratch-root' && rest[2]
      && (rest.length === 5 || rest.length === 7) && rest[3] === '--data-identity' && rest[4]
      && (rest.length !== 7 || rest[5] === '--secrets-identity' && rest[6]), 'offline_restore_explicit_isolation_required');
    return { mode, directory, scratchRoot: rest[2], dataIdentity: rest[4], secretsIdentity: rest[6] };
  }
  requireValue((rest.length === 2 || rest.length === 4) && rest[0] === '--data-identity' && rest[1]
    && (rest.length !== 4 || rest[2] === '--secrets-identity' && rest[3]), 'offline_verifier_usage');
  return { mode, directory, dataIdentity: rest[1], secretsIdentity: rest[3] };
}
async function main(args, env = process.env) {
  const options = argumentsFor(args);
  let result;
  if (options.mode === '--offline-decrypt-check' || options.mode === '--offline-app-restore-check') {
    // The identity paths point only to the operator's offline custody
    // environment. The application never reads or logs their contents.
    const controller = new AbortController();
    const cancel = () => controller.abort();
    const timeoutMs = Number(env.BACKUP_TIMEOUT_MS || 6 * 60 * 60 * 1000);
    requireValue(Number.isSafeInteger(timeoutMs) && timeoutMs > 0 && timeoutMs <= 2147483647, 'backup_timeout_invalid');
    process.once('SIGINT', cancel); process.once('SIGTERM', cancel);
    const timer = setTimeout(cancel, timeoutMs);
    try {
      if (options.mode === '--offline-app-restore-check') {
        requireValue(env.AGE_BIN && env.PG_BIN_DIR, 'offline_absolute_tools_required');
        result = await restoreApp({ ...options, ageBin: env.AGE_BIN, pgBinDir: env.PG_BIN_DIR, signal: controller.signal });
      } else result = await verifyDecryption({ ...options, ageBin: env.AGE_BIN || 'age', pgRestoreBin: env.PG_RESTORE_BIN || 'pg_restore', signal: controller.signal });
    } finally { clearTimeout(timer); process.removeListener('SIGINT', cancel); process.removeListener('SIGTERM', cancel); }
  } else {
    const checked = options.mode === '--check-pair'
      ? await verifySnapshotPair(options.directory, options.mirror)
      : await verifySnapshot(options.directory);
    result = { snapshotId: checked.manifest.snapshotId, scope: checked.manifest.scope, artifacts: checked.manifest.artifacts.length,
      ciphertextVerified: true, pairedCopiesVerified: options.mode === '--check-pair',
      authenticatedDecryptionVerified: false, archiveStructureVerified: false, databaseRestorationVerified: false };
  }
  console.log(JSON.stringify(result));
}
if (require.main === module) main(process.argv.slice(2)).catch(error => {
  console.error(JSON.stringify({ success: false, code: error?.backupCode || 'offline_verification_failed' }));
  process.exitCode = 1;
});
module.exports = { argumentsFor, main };
