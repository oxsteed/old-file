'use strict';

// Opt-in launchd entrypoint. Never reads legacy environment overrides, never
// invokes the legacy runner, and cannot decrypt or certify offsite recovery.
// Optional offsite configuration verifies ciphertext only.
const { CONFIG_KEYS, parseOffsite, offsite } = require('./encrypted-backup-offsite.cjs');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const { spawn } = require('node:child_process');
const { configuration } = require('./backup-coolify-encrypted.cjs');
const { requireValue, fail, validRecipient, verifySnapshotPair, scopeArtifacts } = require('./encrypted-backup-lib.cjs');

const BASE = ['BACKUP_SCOPE','BACKUP_ROOT','BACKUP_MIRROR_ROOT','BACKUP_AGE_RECIPIENT',
  'AGE_BIN','DOCKER_BIN','DOCKER_CONTEXT','APP_DB_CONTAINER','COOLIFY_DB_CONTAINER','PG_RESTORE_BIN','BACKUP_TIMEOUT_MS'];
const FULL = ['BACKUP_AGE_SECRETS_RECIPIENT','COOLIFY_CONTAINER','CLOUDFLARE_TOKEN_FILE'];
const SNAPSHOT = /^encrypted-20[0-9]{6}T[0-9]{6}Z-[a-f0-9-]{36}$/;
const LOCK = '.encrypted-schedule.lock';
const SAFE_PATH = '/usr/local/bin:/opt/homebrew/bin:/usr/bin:/bin:/usr/sbin:/sbin';

function parseConfig(raw) {
  let input;
  try { input = JSON.parse(raw); } catch { throw fail('schedule_config_invalid'); }
  requireValue(input && typeof input === 'object' && !Array.isArray(input), 'schedule_config_invalid');
  const remote = parseOffsite(input);
  const allowed = [...BASE, 'MAX_AGE_HOURS', ...(remote ? CONFIG_KEYS : []), ...(input.BACKUP_SCOPE === 'full-recovery' ? FULL : [])];
  requireValue(Object.keys(input).every(k => allowed.includes(k)), 'schedule_unknown_config_key');
  requireValue(allowed.every(k => typeof input[k] === 'string' && input[k] && input[k] === input[k].trim() && !/[\r\n\0]/.test(input[k])), 'schedule_explicit_config_required');
  for (const k of ['AGE_BIN','DOCKER_BIN']) requireValue(path.isAbsolute(input[k]), 'schedule_absolute_tool_required');
  requireValue(/^[A-Za-z0-9][A-Za-z0-9_.-]*$/.test(input.PG_RESTORE_BIN), 'schedule_container_tool_invalid');
  requireValue(validRecipient(input.BACKUP_AGE_RECIPIENT), 'backup_age_public_recipient_required');
  if (input.BACKUP_SCOPE === 'full-recovery') requireValue(validRecipient(input.BACKUP_AGE_SECRETS_RECIPIENT)
    && input.BACKUP_AGE_SECRETS_RECIPIENT !== input.BACKUP_AGE_RECIPIENT, 'backup_distinct_secrets_recipient_required');
  const hours = Number(input.MAX_AGE_HOURS);
  requireValue(/^\d+$/.test(input.MAX_AGE_HOURS) && Number.isSafeInteger(hours) && hours >= 1 && hours <= 168, 'schedule_max_age_invalid');
  const timeout = Number(input.BACKUP_TIMEOUT_MS);
  requireValue(/^\d+$/.test(input.BACKUP_TIMEOUT_MS) && Number.isSafeInteger(timeout) && timeout > 0 && timeout <= 2147483647, 'backup_timeout_invalid');
  const env = Object.fromEntries(allowed.filter(k => k !== 'MAX_AGE_HOURS' && !CONFIG_KEYS.includes(k)).map(k => [k, input[k]]));
  Object.assign(env, { BACKUP_REQUIRE_ENCRYPTION:'1', BACKUP_REQUIRE_MIRROR:'1', HOME:os.homedir(), PATH:SAFE_PATH });
  return { env, config:configuration(env), maxAgeMs:hours * 3600000, offsite:remote };
}
async function readConfig(file) {
  requireValue(path.isAbsolute(file), 'schedule_absolute_config_required');
  const handle = await fsp.open(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
  try {
    const stat = await handle.stat();
    requireValue(stat.isFile() && stat.uid === process.getuid() && (stat.mode & 0o777) === 0o600 && stat.size <= 32768, 'schedule_private_config_required');
    return parseConfig(await handle.readFile('utf8'));
  } finally { await handle.close(); }
}
async function checkRoots(settings) {
  const roots = await Promise.all([settings.config.backupRoot, settings.config.mirrorRoot].map(async directory => {
    const stat = await fsp.lstat(directory);
    requireValue(stat.isDirectory() && !stat.isSymbolicLink() && stat.uid === process.getuid() && (stat.mode & 0o777) === 0o700, 'schedule_private_existing_root_required');
    return fsp.realpath(directory);
  }));
  const includes = (a,b) => { const rel = path.relative(a,b); return !rel || (!rel.startsWith('..'+path.sep) && rel !== '..' && !path.isAbsolute(rel)); };
  requireValue(!includes(...roots) && !includes(...roots.slice().reverse()), 'backup_mirror_overlaps_root');
  return roots;
}
async function absent(file) {
  try { await fsp.lstat(file); return false; } catch (error) { if (error.code === 'ENOENT') return true; throw error; }
}
async function withLocks(roots, operation) {
  const acquired = [];
  try {
    // Separate schedule locks span running the strict child AND rechecking
    // its pair. The runner also has its own locks on both roots.
    for (const root of roots) {
      const lock = path.join(root, LOCK);
      try { await fsp.mkdir(lock, {mode:0o700}); }
      catch (error) { throw fail(error.code === 'EEXIST' ? 'schedule_lock_busy' : 'schedule_lock_failed'); }
      acquired.push(lock);
      requireValue(await absent(path.join(root,'.encrypted-backup.lock')), 'backup_lock_busy');
    }
    return await operation();
  } finally {
    // Empty rmdir only; never steal an abandoned lock or delete archives.
    for (const lock of acquired.reverse()) await fsp.rmdir(lock);
  }
}
function runStrict(env) {
  return new Promise((resolve,reject) => {
    const child = spawn(process.execPath, [path.join(__dirname,'backup-coolify-encrypted.cjs'),'--run'],
      {env, stdio:['ignore','pipe','ignore'], windowsHide:true});
    let output = '', invalid = false, interrupted = false;
    const forward = () => { interrupted = true; child.kill('SIGTERM'); };
    process.once('SIGINT',forward); process.once('SIGTERM',forward);
    child.stdout.on('data', chunk => {
      if (output.length + chunk.length > 32768) { invalid = true; child.kill('SIGTERM'); } else output += chunk;
    });
    child.on('error', () => { invalid = true; });
    child.on('close', code => {
      process.removeListener('SIGINT',forward); process.removeListener('SIGTERM',forward);
      try {
        requireValue(code === 0 && !invalid && !interrupted, 'schedule_backup_failed');
        resolve(JSON.parse(output));
      } catch { reject(fail('schedule_backup_failed')); }
    });
  });
}
async function checkPair(roots, settings, id, now = Date.now()) {
  requireValue(SNAPSHOT.test(id), 'schedule_snapshot_id_invalid');
  const check = await verifySnapshotPair(...roots.map(root => path.join(root,id)));
  const manifest = check.manifest;
  requireValue(manifest.snapshotId === id && manifest.scope === settings.config.scope, 'schedule_snapshot_scope_or_id_mismatch');
  // Check acquisition age, not only the publication time of an old dump.
  const createdAt = Date.parse(manifest.createdAtUtc), completedAt = Date.parse(manifest.completedAtUtc);
  requireValue(createdAt <= completedAt && completedAt <= now && now-createdAt <= settings.maxAgeMs, 'schedule_snapshot_stale_or_future');
  return { snapshotId:id, scope:manifest.scope, artifacts:manifest.artifacts.length, manifestSha256:check.manifestSha256,
    checkedAtUtc:new Date(now).toISOString(), createdAtUtc:manifest.createdAtUtc, completedAtUtc:manifest.completedAtUtc,
    ciphertextVerified:true, pairedCopiesVerified:true, authenticatedDecryptionVerified:false,
    archiveStructureVerified:false, databaseRestorationVerified:false, offsiteVerification:'not_checked' };
}
async function monitor(roots, settings) {
  // Union, not intersection: a newer orphan/invalid committed-name directory
  // on either root must fail, not be masked by an older healthy snapshot.
  const ids = [...new Set((await Promise.all(roots.map(root=>fsp.readdir(root)))).flat().filter(id=>SNAPSHOT.test(id)))].sort();
  requireValue(ids.length > 0, 'schedule_no_snapshot');
  const latest = ids.at(-1);
  // Ambiguous same-second candidates must be individually investigated.
  requireValue(ids.length === 1 || ids.at(-2).slice(0,26) !== latest.slice(0,26), 'schedule_latest_snapshot_ambiguous');
  return checkPair(roots,settings,latest);
}
async function backup(roots, settings, runner = runStrict) {
  const started = Date.now();
  const result = await runner(settings.env);
  requireValue(result?.success === true && result.encryption === 'age' && result.localPublished === true
    && result.mirrorPublished === true && result.ciphertextVerified === true && result.scope === settings.config.scope
    && result.artifacts === scopeArtifacts(settings.config.scope).length, 'schedule_backup_result_invalid');
  for (const root of roots) requireValue(await absent(path.join(root,'.encrypted-backup.lock')), 'backup_lock_busy');
  const proof = await checkPair(roots,settings,result.snapshotId);
  requireValue(Date.parse(proof.createdAtUtc) >= started, 'schedule_backup_result_not_fresh');
  return proof;
}
async function main(args) {
  requireValue(args.length === 3 && ['--plan','--backup','--monitor','--monitor-local'].includes(args[0]) && args[1] === '--config', 'schedule_usage');
  process.umask(0o077);
  const settings = await readConfig(args[2]);
  const roots = await checkRoots(settings);
  if (args[0] === '--plan') {
    console.log(JSON.stringify({dryRun:true, scope:settings.config.scope, artifacts:scopeArtifacts(settings.config.scope).length,
      maximumAgeHours:settings.maxAgeMs/3600000, encryptionRequired:true, mirrorRequired:true, installs:0, backupRuns:0, offsiteConfigured:Boolean(settings.offsite), offsiteVerification:'not_checked'}));
    return;
  }
  const result = await withLocks(roots, async () => {
    const proof = args[0] === '--backup' ? await backup(roots,settings) : await monitor(roots,settings);
    // Local-only monitoring is explicit, never a fallback for failed remote
    // verification. Preserve the same strict pair checks and locks.
    if (args[0] === '--monitor-local') return {...proof,monitorMode:'local-only'};
    return settings.offsite ? offsite(roots,settings,proof,{publish:args[0] === '--backup'}) : proof;
  });
  console.log(JSON.stringify({success:true, ...result}));
}
if (require.main === module) main(process.argv.slice(2)).catch(error => {
  console.error(JSON.stringify({success:false, code:error?.backupCode || 'schedule_failed'}));
  process.exitCode = 1;
});
module.exports = {parseConfig, readConfig, checkRoots, withLocks, checkPair, monitor, backup, main};
