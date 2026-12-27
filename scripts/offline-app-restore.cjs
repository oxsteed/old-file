'use strict';

// Owner-only offline recovery rehearsal. Never connects to an existing
// database, writes a decrypted archive, or accepts a connection string.
const fs = require('node:fs/promises');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { setTimeout: delay } = require('node:timers/promises');
const { fail, requireValue, assertActive, verifySnapshot, verifyDecryption, processPlaintext } = require('./encrypted-backup-lib.cjs');

async function executable(filename) {
  requireValue(path.isAbsolute(filename), 'offline_absolute_tools_required');
  const canonical = await fs.realpath(filename);
  requireValue((await fs.stat(canonical)).isFile(), 'offline_tools_required');
  await fs.access(canonical, require('node:fs').constants.X_OK);
  return canonical;
}

function childCommand(bin, args, env, cwd, signal, { detached = false } = {}) {
  assertActive(signal);
  const child = spawn(bin, args, { env, cwd, detached, stdio: 'ignore' });
  let done = false;
  const exit = new Promise(resolve => {
    child.once('error', () => { done = true; resolve(null); });
    child.once('close', (code) => { done = true; resolve(code); });
  });
  const terminate = () => {
    if (!done && child.pid) try { process.kill(detached ? -child.pid : child.pid, 'SIGTERM'); } catch {}
  };
  signal?.addEventListener('abort', terminate, { once: true });
  exit.finally(() => signal?.removeEventListener('abort', terminate));
  return { child, exit, get done() { return done; } };
}

async function command(bin, args, env, cwd, signal) {
  const running = childCommand(bin, args, env, cwd, signal, { detached: true });
  const force = () => {
    if (!running.done && running.child.pid) try { process.kill(-running.child.pid, 'SIGKILL'); } catch {}
  };
  const timer = setTimeout(force, 300000);
  signal?.addEventListener('abort', force, { once: true });
  try { const code = await running.exit; assertActive(signal); return code; }
  finally { clearTimeout(timer); signal?.removeEventListener('abort', force); }
}

async function stopServer(server) {
  if (!server || server.done) return;
  // Dedicated process group, never a PID read from an existing cluster.
  try { process.kill(-server.child.pid, 'SIGINT'); } catch (err) { if (err.code !== 'ESRCH') throw err; }
  let forced = false;
  const timer = setTimeout(() => {
    if (!server.done) forced = true;
    if (!server.done) try { process.kill(-server.child.pid, 'SIGKILL'); } catch {}
  }, 10000);
  try { requireValue(await server.exit === 0 && !forced, 'offline_postgres_shutdown_failed'); } finally { clearTimeout(timer); }
}

async function restoreApp({ directory, dataIdentity, secretsIdentity, ageBin, pgBinDir, scratchRoot, signal }) {
  requireValue(process.platform !== 'win32' && process.getuid?.() > 0, 'offline_unprivileged_unix_required');
  requireValue(path.isAbsolute(scratchRoot) && path.isAbsolute(pgBinDir), 'offline_absolute_tools_and_scratch_required');
  const stat = await fs.lstat(scratchRoot);
  requireValue(stat.isDirectory() && !stat.isSymbolicLink() && stat.uid === process.getuid()
    && (stat.mode & 0o777) === 0o700, 'offline_private_owned_scratch_required');
  const root = await fs.realpath(scratchRoot);
  const source = await fs.realpath(directory);
  const relative = path.relative(root, source);
  const reverse = path.relative(source, root);
  const nested = value => value === '' || (!value.startsWith('../') && value !== '..' && !path.isAbsolute(value));
  requireValue(!nested(relative) && !nested(reverse), 'offline_scratch_overlaps_snapshot');
  ageBin = await executable(ageBin);
  const pg = {};
  for (const tool of ['initdb', 'postgres', 'pg_isready', 'createdb', 'pg_restore']) pg[tool] = await executable(path.join(pgBinDir, tool));
  const checked = await verifySnapshot(directory);
  // Authenticate all artifacts before writing ANY restored database data.
  const structure = await verifyDecryption({ directory, dataIdentity, secretsIdentity, ageBin, pgRestoreBin: pg.pg_restore, signal });
  assertActive(signal);
  const work = await fs.mkdtemp(path.join(root, 'restore-'));
  let server;
  try {
    const socket = path.join(work, 's');
    const cluster = path.join(work, 'db');
    await fs.mkdir(socket, { mode: 0o700 });
    await fs.mkdir(path.join(work, 'home'), { mode: 0o700 });
    // Unix-domain socket path length varies by OS; fail clearly before startup.
    requireValue(Buffer.byteLength(path.join(socket, '.s.PGSQL.55439')) < 100, 'offline_socket_path_too_long');
    const env = { PATH: '/usr/bin:/bin', HOME: path.join(work, 'home'), TMPDIR: work, LANG: 'C', LC_ALL: 'C' };
    const dbArgs = ['--host', socket, '--port', '55439', '--username', 'restore_verifier'];
    requireValue(await command(pg.initdb, ['-D', cluster, '-U', 'restore_verifier', '--auth-local=trust',
      '--auth-host=reject', '--no-locale'], env, work, signal) === 0, 'offline_initdb_failed');
    server = childCommand(pg.postgres, ['-D', cluster, '-c', 'listen_addresses=', '-c', 'unix_socket_directories=' + socket,
      '-c', 'unix_socket_permissions=0700', '-c', 'port=55439'], env, work, undefined, { detached: true });
    let ready = false;
    for (let i = 0; i < 120; i++) {
      assertActive(signal);
      requireValue(!server.done, 'offline_postgres_start_failed');
      if (await command(pg.pg_isready, [...dbArgs, '--dbname', 'postgres', '--timeout=1'], env, work, signal) === 0) {
        ready = true; break;
      }
      await delay(250, undefined, { signal });
    }
    requireValue(ready, 'offline_postgres_start_failed');
    requireValue(await command(pg.createdb, [...dbArgs, '--template=template0', 'restore_app'], env, work, signal) === 0,
      'offline_create_database_failed');
    // A restore failure (including incompatible server/archive/extension),
    // either pipeline exit, or incomplete authenticated stream fails closed.
    const validator = { bin: pg.pg_restore, args: [...dbArgs, '--dbname', 'restore_app',
      '--no-owner', '--no-privileges', '--no-tablespaces', '--exit-on-error'], env };
    await processPlaintext({ source: path.join(source, 'oxsteed-db.dump.age'),
      producers: [{ bin: ageBin, args: ['--decrypt', '--identity', path.resolve(dataIdentity)], env }],
      validator, signal });
    requireValue(!server.done, 'offline_postgres_stopped_unexpectedly');
    const after = await verifySnapshot(directory);
    requireValue(after.manifestSha256 === checked.manifestSha256 && after.checksumsSha256 === checked.checksumsSha256,
      'archive_changed_during_verification');
    assertActive(signal);
  } finally {
    // Never claim success with a running cluster or uncleared workspace.
    try { await stopServer(server); await fs.rm(work, { recursive: true, force: true }); }
    catch { throw fail('offline_restore_cleanup_failed_secure_disposal_required'); }
  }
  assertActive(signal);
  return { ...structure, databaseRestorationVerified: true, appPostgresRestoreVerified: true,
    coolifySqlRestoreVerified: false, applicationSemanticChecksVerified: false, disposableClusterRemoved: true };
}

module.exports = { restoreApp };
