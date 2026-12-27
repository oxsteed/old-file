'use strict';

// Inert alternative to the installed legacy runner. This command has no
// default production roots, containers, recipients, or credential paths.
// Only an operator's explicit --run + complete configuration can start it.
const fs = require('node:fs/promises');
const path = require('node:path');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const { createSnapshot, scopeArtifacts, drainValidator, fail, requireValue, assertActive } = require('./encrypted-backup-lib.cjs');
const runFile = promisify(execFile);

function required(env, key) {
  const value = env[key];
  requireValue(typeof value === 'string' && value.length > 0 && value === value.trim() && !/[\r\n\0]/.test(value), 'backup_configuration_required');
  return value;
}
function absolutePath(env, key) {
  const value = required(env, key);
  requireValue(path.isAbsolute(value), 'backup_absolute_path_required');
  return value;
}
function containerName(env, key) {
  const value = required(env, key);
  requireValue(/^[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$/.test(value), 'backup_container_name_invalid');
  return value;
}
function configuration(env) {
  const scope = required(env, 'BACKUP_SCOPE');
  scopeArtifacts(scope);
  // Disabled legacy switches are errors, never an opt-out of encryption/mirror.
  requireValue(env.BACKUP_REQUIRE_ENCRYPTION === undefined || env.BACKUP_REQUIRE_ENCRYPTION === '1', 'backup_encryption_cannot_be_disabled');
  requireValue(env.BACKUP_REQUIRE_MIRROR === undefined || env.BACKUP_REQUIRE_MIRROR === '1', 'backup_mirror_cannot_be_disabled');
  const config = {
    backupRoot: absolutePath(env, 'BACKUP_ROOT'),
    mirrorRoot: absolutePath(env, 'BACKUP_MIRROR_ROOT'),
    scope,
    dataRecipient: required(env, 'BACKUP_AGE_RECIPIENT'),
    ageBin: env.AGE_BIN || 'age',
    dockerBin: env.DOCKER_BIN || 'docker',
    context: env.DOCKER_CONTEXT || 'colima',
    appDb: containerName(env, 'APP_DB_CONTAINER'),
    coolifyDb: containerName(env, 'COOLIFY_DB_CONTAINER'),
    pgRestoreBin: env.PG_RESTORE_BIN || 'pg_restore',
  };
  requireValue(/^[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$/.test(config.context), 'backup_docker_context_invalid');
  requireValue(config.appDb !== config.coolifyDb, 'backup_source_containers_not_distinct');
  if (scope === 'full-recovery') {
    config.secretsRecipient = required(env, 'BACKUP_AGE_SECRETS_RECIPIENT');
    config.coolify = containerName(env, 'COOLIFY_CONTAINER');
    config.tokenFile = absolutePath(env, 'CLOUDFLARE_TOKEN_FILE');
    requireValue(config.coolify !== config.appDb && config.coolify !== config.coolifyDb, 'backup_source_containers_not_distinct');
  }
  return config;
}
function docker(config, args) {
  return { bin: config.dockerBin, args: ['--context', config.context, ...args] };
}
async function health(config, container, signal) {
  assertActive(signal);
  try {
    const { stdout } = await runFile(config.dockerBin, ['--context', config.context, 'inspect', '-f', '{{.State.Health.Status}}', container],
      { encoding: 'utf8', timeout: 15000, maxBuffer: 4096, signal, windowsHide: true });
    requireValue(stdout.trim() === 'healthy', 'backup_source_unhealthy');
  } catch { throw fail('backup_source_unhealthy'); }
}
async function artifactPlan(config, expected, signal) {
  for (const container of [config.appDb, config.coolifyDb, ...(config.coolify ? [config.coolify] : [])]) {
    await health(config, container, signal);
  }
  if (config.tokenFile) {
    const tokenStat = await fs.lstat(config.tokenFile);
    requireValue(tokenStat.isFile() && !tokenStat.isSymbolicLink() && tokenStat.size > 0 && (tokenStat.mode & 0o077) === 0,
      'backup_token_source_invalid');
  }
  const plans = [
    { name: expected[0].name,
      producers: [docker(config, ['exec', config.appDb, 'sh', '-lc',
        'pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" --format=custom --no-owner --no-privileges'])],
      validator: drainValidator(config.dockerBin, ['--context', config.context, 'exec', '-i', config.appDb, config.pgRestoreBin, '--list']) },
    { name: expected[1].name,
      producers: [docker(config, ['exec', config.coolifyDb, 'sh', '-lc',
        'pg_dumpall -U "$POSTGRES_USER" --clean --if-exists --no-role-passwords']), { bin: 'gzip', args: ['-9'] }],
      validator: drainValidator('gzip', ['-t']) },
  ];
  if (config.scope === 'full-recovery') {
    // Exactly the legacy recovery-critical config/storage and tunnel token
    // sources, only under explicit full-recovery scope and a second recipient.
    // Coolify's configured application user cannot read all retained recovery
    // configuration files. Use container root only for this explicitly approved
    // read-only tar stream; database commands, permissions and settings stay unchanged.
    plans.push({ name: expected[2].name,
      producers: [docker(config, ['exec', '--user', '0', config.coolify, 'tar', '-cf', '-', '-C', '/var/www/html', '.env', 'storage/app']), { bin: 'gzip', args: ['-9'] }],
      // Compress the raw tar stream once on the host. This avoids platform-
      // dependent gzip padding/trailing bytes and validates both layers.
      validator: [drainValidator('gzip', ['-t']), drainValidator('tar', ['-tzf', '-'])] },
    { name: expected[3].name, source: config.tokenFile });
  }
  return plans;
}
function operationSignal(env) {
  // No hidden short timeout for large archives. The operator may set a
  // positive bounded deadline; by default stop a stuck job after six hours.
  const timeoutMs = Number(env.BACKUP_TIMEOUT_MS || 6 * 60 * 60 * 1000);
  requireValue(Number.isSafeInteger(timeoutMs) && timeoutMs > 0 && timeoutMs <= 2147483647, 'backup_timeout_invalid');
  const controller = new AbortController();
  const cancel = () => controller.abort();
  process.once('SIGINT', cancel);
  process.once('SIGTERM', cancel);
  const timer = setTimeout(cancel, timeoutMs);
  return { signal: controller.signal, dispose() { clearTimeout(timer); process.removeListener('SIGINT', cancel); process.removeListener('SIGTERM', cancel); } };
}
async function main(args, env = process.env) {
  requireValue(args.length === 1 && args[0] === '--run', 'backup_explicit_run_required');
  const config = configuration(env);
  process.umask(0o077);
  const operation = operationSignal(env);
  try {
    const result = await createSnapshot({ ...config, signal: operation.signal, artifactPlan: expected => artifactPlan(config, expected, operation.signal) });
    console.log(JSON.stringify(result));
  } finally { operation.dispose(); }
}
if (require.main === module) main(process.argv.slice(2)).catch(error => {
  // Provider stderr, credentials, private paths, keys and source data are
  // intentionally never emitted. The fixed error code is the alert.
  console.error(JSON.stringify({ success: false, code: error?.backupCode || 'backup_failed' }));
  process.exitCode = 1;
});
module.exports = { configuration, artifactPlan, main };
