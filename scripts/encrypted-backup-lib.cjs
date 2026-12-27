'use strict';

// Only the standard age CLI performs encryption and authentication. The host
// runner never has an identity and no function creates a plaintext archive.
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const { createHash, randomUUID } = require('node:crypto');
const { spawn } = require('node:child_process');
const { Transform, Writable } = require('node:stream');
const { pipeline } = require('node:stream/promises');

const FORMAT = 'oxsteed-age-snapshot-v1';
const MANIFEST = 'MANIFEST.json';
const CHECKSUMS = 'SHA256SUMS';
const COMPLETE = 'COMMITTED.json';
const AGE_HEADER = Buffer.from('age-encryption.org/v1\n');
const SNAPSHOT_PATTERN = /^encrypted-20[0-9]{6}T[0-9]{6}Z-[a-f0-9-]{36}$/;
const HASH_PATTERN = /^[a-f0-9]{64}$/;
const MAX_METADATA = 128 * 1024;
const ARTIFACTS = Object.freeze([
  { name: 'oxsteed-db.dump.age', recipient: 'data', validation: 'pg_restore_list' },
  { name: 'coolify-db.sql.gz.age', recipient: 'data', validation: 'gzip_test' },
  { name: 'coolify-config-and-storage.tgz.age', recipient: 'secrets', validation: 'gzip_tar_list' },
  { name: 'cloudflared-tunnel.token.age', recipient: 'secrets', validation: 'nonempty' },
]);
function scopeArtifacts(scope) {
  if (scope === 'databases-only') return ARTIFACTS.slice(0, 2);
  if (scope === 'full-recovery') return [...ARTIFACTS];
  throw fail('backup_scope_required');
}

function fail(code) {
  const error = new Error(code);
  error.backupCode = code;
  return error;
}
function requireValue(condition, code) {
  if (!condition) throw fail(code);
}
function assertActive(signal) {
  if (signal?.aborted) throw fail('backup_interrupted');
}
function validRecipient(value) {
  // Accept a single native age public recipient (classic X25519 or the
  // current post-quantum hybrid format). The age CLI validates the actual
  // encoding/checksum in the preflight; no secret key,
  // recipient file, passphrase, or plugin is accepted by this runner.
  return typeof value === 'string' && (/^age1[0-9a-z]{58}$/.test(value) || /^age1pq1[0-9a-z]{1000,4096}$/.test(value));
}
function directoryName() {
  return `encrypted-${new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z')}-${randomUUID()}`;
}
function sha256Buffer(value) {
  return createHash('sha256').update(value).digest('hex');
}
async function openRegular(filename) {
  // Refuse symlinks and FIFOs (including a path substituted between a
  // directory listing and open). Read and check the opened object itself.
  let handle;
  try {
    handle = await fsp.open(filename, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
    const stat = await handle.stat();
    requireValue(stat.isFile(), 'archive_nonregular_file');
    return { handle, stat };
  } catch (error) {
    if (handle) await handle.close();
    throw error?.backupCode ? error : fail('archive_nonregular_or_missing_file');
  }
}
async function fileDigest(filename) {
  const { handle, stat } = await openRegular(filename);
  let bytes = 0;
  const hash = createHash('sha256');
  try {
    for await (const chunk of handle.createReadStream({ autoClose: false })) {
      bytes += chunk.length;
      hash.update(chunk);
    }
    const finalStat = await handle.stat();
    requireValue(bytes === stat.size && bytes === finalStat.size && bytes > 0 && Number.isSafeInteger(bytes), 'archive_size_invalid');
    return { bytes, sha256: hash.digest('hex') };
  } finally { await handle.close(); }
}
async function metadata(filename) {
  let opened;
  try { opened = await openRegular(filename); }
  catch { throw fail('archive_metadata_missing'); }
  const { handle, stat } = opened;
  try {
    requireValue(stat.size > 0 && stat.size <= MAX_METADATA, 'archive_metadata_invalid');
    // Bounded read: do not read arbitrary-sized replacement metadata into
    // memory. An extra byte or a short read means the object changed.
    const data = Buffer.alloc(stat.size);
    let offset = 0;
    while (offset < data.length) {
      const { bytesRead } = await handle.read(data, offset, data.length - offset, offset);
      requireValue(bytesRead > 0, 'archive_metadata_invalid');
      offset += bytesRead;
    }
    const extra = await handle.read(Buffer.alloc(1), 0, 1, data.length);
    requireValue(extra.bytesRead === 0 && (await handle.stat()).size === stat.size, 'archive_metadata_invalid');
    return data;
  } finally { await handle.close(); }
}
function parseJson(buffer, code) {
  try { return JSON.parse(buffer.toString('utf8')); } catch { throw fail(code); }
}
async function ageHeader(filename) {
  const { handle } = await openRegular(filename);
  try {
    const content = Buffer.alloc(AGE_HEADER.length);
    const result = await handle.read(content, 0, content.length, 0);
    requireValue(result.bytesRead === AGE_HEADER.length && content.equals(AGE_HEADER), 'archive_not_age');
  } finally { await handle.close(); }
}
async function writeExclusive(filename, data) {
  const handle = await fsp.open(filename, 'wx', 0o600);
  try { await handle.writeFile(data); await handle.sync(); }
  finally { await handle.close(); }
}
async function syncFile(filename) {
  const handle = await fsp.open(filename, 'r');
  try { await handle.sync(); } finally { await handle.close(); }
}
async function syncDirectory(dirname) {
  const handle = await fsp.open(dirname, 'r');
  try { await handle.sync(); } finally { await handle.close(); }
}
async function listNames(directory) {
  const entries = await fsp.readdir(directory, { withFileTypes: true });
  requireValue(entries.every(entry => entry.isFile() && !entry.isSymbolicLink()), 'archive_unexpected_entry');
  return entries.map(entry => entry.name).sort();
}
function exactNames(actual, expected, code) {
  requireValue(actual.length === expected.length && actual.every((name, i) => name === [...expected].sort()[i]), code);
}
function validateManifest(manifest) {
  requireValue(manifest && manifest.format === FORMAT && manifest.schemaVersion === 1
    && manifest.encryption === 'age' && SNAPSHOT_PATTERN.test(manifest.snapshotId)
    && typeof manifest.createdAtUtc === 'string' && Number.isFinite(Date.parse(manifest.createdAtUtc))
    && typeof manifest.completedAtUtc === 'string' && Number.isFinite(Date.parse(manifest.completedAtUtc))
    && Date.parse(manifest.completedAtUtc) >= Date.parse(manifest.createdAtUtc)
    && Array.isArray(manifest.artifacts), 'archive_manifest_invalid');
  const expected = scopeArtifacts(manifest.scope);
  requireValue(manifest.artifacts.length === expected.length, 'archive_manifest_invalid');
  for (const [index, artifact] of manifest.artifacts.entries()) {
    const expectedArtifact = expected[index];
    requireValue(artifact && artifact.name === expectedArtifact.name && artifact.recipient === expectedArtifact.recipient
      && artifact.validation === expectedArtifact.validation && Number.isSafeInteger(artifact.bytes)
      && artifact.bytes > AGE_HEADER.length && HASH_PATTERN.test(artifact.sha256 || ''), 'archive_manifest_invalid');
  }
  return expected;
}
function checksumsBytes(manifest, manifestDigest) {
  return Buffer.from([...manifest.artifacts.map(artifact => `${artifact.sha256}  ${artifact.name}`), `${manifestDigest}  ${MANIFEST}`].join('\n') + '\n');
}
async function verifySnapshot(directory, { requireCommitted = true } = {}) {
  const dir = path.resolve(directory);
  const stat = await fsp.lstat(dir);
  requireValue(stat.isDirectory() && !stat.isSymbolicLink(), 'archive_directory_invalid');
  const manifestData = await metadata(path.join(dir, MANIFEST));
  const checksumData = await metadata(path.join(dir, CHECKSUMS));
  const manifest = parseJson(manifestData, 'archive_manifest_invalid');
  const expected = validateManifest(manifest);
  const manifestSha256 = sha256Buffer(manifestData);
  const checksumsSha256 = sha256Buffer(checksumData);
  requireValue(checksumData.equals(checksumsBytes(manifest, manifestSha256)), 'archive_checksum_index_invalid');
  const allowed = [...expected.map(item => item.name), MANIFEST, CHECKSUMS];
  if (requireCommitted) {
    allowed.push(COMPLETE);
    const marker = parseJson(await metadata(path.join(dir, COMPLETE)), 'archive_commit_invalid');
    requireValue(marker && marker.format === FORMAT && marker.snapshotId === manifest.snapshotId
      && marker.manifestSha256 === manifestSha256 && marker.checksumsSha256 === checksumsSha256, 'archive_commit_invalid');
  }
  exactNames(await listNames(dir), allowed, 'archive_unexpected_entry');
  for (const artifact of manifest.artifacts) {
    const filename = path.join(dir, artifact.name);
    const digest = await fileDigest(filename);
    requireValue(digest.bytes === artifact.bytes && digest.sha256 === artifact.sha256, 'archive_ciphertext_checksum_mismatch');
    await ageHeader(filename);
  }
  return { manifest, manifestSha256, checksumsSha256 };
}
async function verifySnapshotPair(local, mirror) {
  nonOverlappingDirectories(await fsp.realpath(local), await fsp.realpath(mirror));
  const primary = await verifySnapshot(local);
  const secondary = await verifySnapshot(mirror);
  requireValue(primary.manifest.snapshotId === secondary.manifest.snapshotId
    && primary.manifestSha256 === secondary.manifestSha256
    && primary.checksumsSha256 === secondary.checksumsSha256, 'archive_mirror_mismatch');
  return primary;
}

class ProcessGroup {
  constructor(signal) {
    this.signal = signal;
    this.children = [];
    this.interrupt = () => this.kill();
    signal?.addEventListener('abort', this.interrupt, { once: true });
  }
  start(command, { input = false, output = true } = {}) {
    assertActive(this.signal);
    const child = spawn(command.bin, command.args || [], {
      stdio: [input ? 'pipe' : 'ignore', output ? 'pipe' : 'ignore', 'ignore'],
      windowsHide: true,
      // The caller supplies the exact environment needed by the command.
      // Never echo child args, stderr, input, or errors.
      env: command.env || process.env,
    });
    const completion = new Promise((resolve, reject) => {
      child.once('error', () => reject(fail('backup_command_failed')));
      child.once('close', (status, signal) => status === 0 && !signal ? resolve() : reject(fail('backup_command_failed')));
    });
    completion.catch(() => {}); // A process may exit before pipelines attach.
    this.children.push({ child, completion });
    // Stream pipeline/write callbacks report EPIPE to the owning operation.
    child.stdin?.on('error', () => {});
    child.stdout?.on('error', () => {});
    return child;
  }
  kill() {
    for (const { child } of this.children) {
      if (child.exitCode == null && child.signalCode == null) {
        try { child.kill('SIGTERM'); } catch {}
      }
    }
  }
  async cleanup() {
    this.kill();
    const force = setTimeout(() => {
      for (const { child } of this.children) {
        if (child.exitCode == null && child.signalCode == null) {
          try { child.kill('SIGKILL'); } catch {}
        }
      }
    }, 2000);
    try { await Promise.allSettled(this.children.map(item => item.completion)); }
    finally { clearTimeout(force); this.signal?.removeEventListener('abort', this.interrupt); }
  }
}

// For pg_restore --list (which may stop at the TOC) and tar listing, drain
// the rest of the input even if the validator exits early. The validator's
// exit status remains authoritative. This keeps the downstream encryption or
// authenticated decryption consuming the entire stream.
function drainValidator(bin, args) {
  return { bin: '/bin/sh', args: ['-c', '"$@" >/dev/null 2>&1; result=$?; cat >/dev/null; exit "$result"', 'validator', bin, ...args] };
}
function writeChunk(stream, chunk) {
  return new Promise((resolve, reject) => stream.write(chunk, error => error ? reject(error) : resolve()));
}
function endStream(stream) {
  return new Promise((resolve, reject) => stream.end(error => error ? reject(error) : resolve()));
}
function streamFanout(outputs) {
  return new Writable({
    write(chunk, _encoding, done) { Promise.all(outputs.map(output => writeChunk(output, chunk))).then(() => done(), done); },
    final(done) { Promise.all(outputs.map(endStream)).then(() => done(), done); },
  });
}

// A producer pipeline may compress before encryption. Byte counting happens
// before that compression so a successful empty gzip file is not a successful
// database dump. All plaintext lives only in anonymous pipes / memory.
async function processPlaintext({ source, producers = [], validator, encrypt, outputPath, signal }) {
  requireValue(Boolean(source) || Boolean(producers.length), 'backup_source_invalid');
  assertActive(signal);
  const group = new ProcessGroup(signal);
  const tasks = [];
  const track = promise => { promise.catch(() => {}); tasks.push(promise); };
  let inputBytes = 0;
  let postTransformBytes = 0;
  let out;
  let input;
  let sourceHandle;
  let counted;
  let sink;
  try {
    if(source) {
      const opened = await openRegular(source);
      sourceHandle = opened.handle;
      input = sourceHandle.createReadStream({ autoClose: false });
    } else input = group.start(producers[0]).stdout;
    counted = new Transform({ transform(chunk, _enc, done) { inputBytes += chunk.length; done(null, chunk); } });
    track(pipeline(input, counted));
    let current = counted;
    for (const command of (source ? producers : producers.slice(1))) {
      const stage = group.start(command, { input: true });
      track(pipeline(current, stage.stdin));
      current = stage.stdout;
    }
    const fanout = [];
    for (const check of (Array.isArray(validator) ? validator : validator ? [validator] : [])) {
      fanout.push(group.start(check, { input: true, output: false }).stdin);
    }
    if (encrypt) {
      const age = group.start(encrypt, { input: true });
      fanout.push(age.stdin);
      out = fs.createWriteStream(outputPath, { flags: 'wx', mode: 0o600 });
      track(pipeline(age.stdout, out));
    }
    sink = new Transform({ transform(chunk, _enc, done) { postTransformBytes += chunk.length; done(null, chunk); } });
    track(pipeline(current, sink, streamFanout(fanout)));
    // Capture exit status of all producers, validators, and age itself;
    // a truncated upstream command never publishes a successful archive.
    await Promise.all([...tasks, ...group.children.map(item => item.completion)]);
    assertActive(signal);
    requireValue(Number.isSafeInteger(inputBytes) && inputBytes > 0 && Number.isSafeInteger(postTransformBytes) && postTransformBytes > 0, 'backup_empty_source');
    if (encrypt) {
      await syncFile(outputPath);
      await ageHeader(outputPath);
      return await fileDigest(outputPath);
    }
    return { verified: true };
  } catch (error) {
    group.kill();
    input?.destroy();
    counted?.destroy();
    sink?.destroy();
    out?.destroy();
    await group.cleanup();
    await Promise.allSettled(tasks);
    throw error?.backupCode ? error : fail('backup_stream_failed');
  } finally {
    if (sourceHandle) await sourceHandle.close();
    signal?.removeEventListener('abort', group.interrupt);
  }
}

async function preflightRecipient(ageBin, recipient, signal) {
  // Native age parses and validates the recipient; an empty in-memory probe
  // is discarded, not a database backup or a decrypt capability.
  requireValue(validRecipient(recipient), 'backup_age_public_recipient_required');
  const group = new ProcessGroup(signal);
  try {
    const child = group.start({ bin: ageBin, args: ['--encrypt', '--recipient', recipient] }, { output: false });
    await Promise.all(group.children.map(item => item.completion));
    assertActive(signal);
  } catch { await group.cleanup(); throw fail('backup_age_recipient_or_tool_invalid'); }
  finally { signal?.removeEventListener('abort', group.interrupt); }
}

async function privateDirectory(directory) {
  const absolute = path.resolve(directory);
  const stat = await fsp.lstat(absolute);
  requireValue(stat.isDirectory() && !stat.isSymbolicLink() && (stat.mode & 0o777) === 0o700, 'backup_private_existing_root_required');
  return await fsp.realpath(absolute);
}
function nonOverlappingDirectories(left, right) {
  const relative = (a, b) => path.relative(a, b);
  const nested = (a, b) => { const rel = relative(a, b); return !rel || rel !== '..' && !rel.startsWith('..' + path.sep) && !path.isAbsolute(rel); };
  requireValue(!nested(left, right) && !nested(right, left), 'backup_mirror_overlaps_root');
}
async function noExistingPath(filename) {
  try { await fsp.lstat(filename); } catch (error) { if (error.code === 'ENOENT') return; throw error; }
  throw fail('backup_destination_exists');
}
async function acquireLock(root) {
  const lock = path.join(root, '.encrypted-backup.lock');
  try { await fsp.mkdir(lock, { mode: 0o700 }); }
  catch (error) { throw fail(error.code === 'EEXIST' ? 'backup_lock_busy' : 'backup_lock_failed'); }
  return lock;
}
async function stage(root) {
  // mkdtemp creates the directory with mode 0700. No fallible second
  // operation before the caller records ownership.
  return fsp.mkdtemp(path.join(root, '.incomplete-encrypted-'));
}
async function copySnapshot(source, destination, names) {
  for (const name of names) {
    const target = path.join(destination, name);
    await fsp.copyFile(path.join(source, name), target, fs.constants.COPYFILE_EXCL);
    await fsp.chmod(target, 0o600);
    await syncFile(target);
  }
  await syncDirectory(destination);
}
async function markCommitted(directory, prepared) {
  const marker = Buffer.from(JSON.stringify({ format: FORMAT, snapshotId: prepared.manifest.snapshotId,
    manifestSha256: prepared.manifestSha256, checksumsSha256: prepared.checksumsSha256 }) + '\n');
  const temporary = path.join(directory, '.commit-' + randomUUID());
  await writeExclusive(temporary, marker);
  await noExistingPath(path.join(directory, COMPLETE));
  await fsp.rename(temporary, path.join(directory, COMPLETE));
  await syncDirectory(directory);
}

// No arbitrary retention deletion is performed here. Only paths successfully
// created/published by this exact invocation may be removed on failure.
async function createSnapshot({ backupRoot, mirrorRoot, scope, dataRecipient, secretsRecipient, ageBin, artifactPlan, signal }) {
  const expected = scopeArtifacts(scope);
  requireValue(validRecipient(dataRecipient), 'backup_age_public_recipient_required');
  if (scope === 'full-recovery') {
    requireValue(validRecipient(secretsRecipient) && secretsRecipient !== dataRecipient, 'backup_distinct_secrets_recipient_required');
  }
  const root = await privateDirectory(backupRoot);
  const mirror = await privateDirectory(mirrorRoot);
  nonOverlappingDirectories(root, mirror);
  // Verify both recipient formats and age availability before any production
  // command or secret file is opened.
  await preflightRecipient(ageBin, dataRecipient, signal);
  if (scope === 'full-recovery') await preflightRecipient(ageBin, secretsRecipient, signal);
  const owned = new Set();
  const locks = [];
  let success = false;
  try {
    locks.push(await acquireLock(root));
    locks.push(await acquireLock(mirror));
    const snapshotId = directoryName();
    const finalLocal = path.join(root, snapshotId);
    const finalMirror = path.join(mirror, snapshotId);
    await noExistingPath(finalLocal);
    await noExistingPath(finalMirror);
    const localStage = await stage(root); owned.add(localStage);
    const mirrorStage = await stage(mirror); owned.add(mirrorStage);
    const createdAtUtc = new Date().toISOString();
    const plan = await artifactPlan(expected);
    requireValue(Array.isArray(plan) && plan.length === expected.length, 'backup_scope_plan_invalid');
    const artifacts = [];
    for (const [index, definition] of expected.entries()) {
      assertActive(signal);
      const item = plan[index];
      requireValue(item?.name === definition.name && Boolean(item.source) !== Boolean(item.producers?.length) && (definition.validation === 'nonempty' || Boolean(item.validator) && (!Array.isArray(item.validator) || item.validator.length > 0)), 'backup_scope_plan_invalid');
      const digest = await processPlaintext({ source: item.source, producers: item.producers, validator: item.validator,
        encrypt: { bin: ageBin, args: ['--encrypt', '--recipient', definition.recipient === 'secrets' ? secretsRecipient : dataRecipient] },
        outputPath: path.join(localStage, definition.name), signal });
      artifacts.push({ ...definition, ...digest });
    }
    const manifest = { schemaVersion: 1, format: FORMAT, snapshotId, scope, encryption: 'age',
      createdAtUtc, completedAtUtc: new Date().toISOString(), artifacts };
    const manifestData = Buffer.from(JSON.stringify(manifest, null, 2) + '\n');
    await writeExclusive(path.join(localStage, MANIFEST), manifestData);
    await writeExclusive(path.join(localStage, CHECKSUMS), checksumsBytes(manifest, sha256Buffer(manifestData)));
    await syncDirectory(localStage);
    const prepared = await verifySnapshot(localStage, { requireCommitted: false });
    await copySnapshot(localStage, mirrorStage, [...artifacts.map(item => item.name), MANIFEST, CHECKSUMS]);
    const mirrorPrepared = await verifySnapshot(mirrorStage, { requireCommitted: false });
    requireValue(prepared.manifestSha256 === mirrorPrepared.manifestSha256 && prepared.checksumsSha256 === mirrorPrepared.checksumsSha256, 'archive_mirror_mismatch');
    assertActive(signal);
    // The name changes are individually atomic. There can be no complete
    // marker until BOTH encrypted directories are present and checked.
    await noExistingPath(finalMirror);
    await fsp.rename(mirrorStage, finalMirror); owned.delete(mirrorStage); owned.add(finalMirror);
    await syncDirectory(mirror);
    assertActive(signal);
    await noExistingPath(finalLocal);
    await fsp.rename(localStage, finalLocal); owned.delete(localStage); owned.add(finalLocal);
    await syncDirectory(root);
    assertActive(signal);
    await markCommitted(finalMirror, prepared);
    await markCommitted(finalLocal, prepared);
    assertActive(signal);
    await verifySnapshotPair(finalLocal, finalMirror);
    assertActive(signal);
    success = true;
    return { success: true, snapshotId, scope, encryption: 'age', artifacts: artifacts.length,
      localPublished: true, mirrorPublished: true, ciphertextVerified: true };
  } finally {
    let cleanupFailed = false;
    // Invalidate completion markers first on all paths owned by this failed
    // invocation. An interrupted pair without both markers is not healthy.
    // Never touch any pre-existing archive or lock we did not acquire.
    if (!success) {
      for (const item of owned) {
        try { await fsp.rm(path.join(item, COMPLETE), { force: true }); }
        catch { cleanupFailed = true; }
      }
      for (const item of owned) {
        try { await fsp.rm(item, { recursive: true, force: true }); }
        catch { cleanupFailed = true; }
      }
    }
    for (const lock of locks.reverse()) {
      try { await fsp.rm(lock, { recursive: true, force: true }); }
      catch { cleanupFailed = true; }
    }
    if (cleanupFailed && !success) throw fail('backup_cleanup_failed_review_orphans');
    // A verified completed pair remains recoverable if a lock cleanup
    // fails; signal maintenance without mislabeling its ciphertext.
    if (cleanupFailed && success) console.error(JSON.stringify({ warning: 'backup_lock_cleanup_failed' }));
  }
}

function offlineValidator(artifact, pgRestoreBin) {
  if (artifact.validation === 'pg_restore_list') return drainValidator(pgRestoreBin, ['--list']);
  if (artifact.validation === 'gzip_test') return drainValidator('gzip', ['-t']);
  if (artifact.validation === 'gzip_tar_list') return [drainValidator('gzip', ['-t']), drainValidator('tar', ['-tzf', '-'])];
  return null;
}
async function validateIdentity(filename) {
  requireValue(typeof filename === 'string' && filename.length > 0, 'offline_private_identity_file_required');
  const absolute = path.resolve(filename);
  const stat = await fsp.lstat(absolute);
  requireValue(stat.isFile() && !stat.isSymbolicLink() && (stat.mode & 0o077) === 0, 'offline_private_identity_file_required');
  return absolute;
}
async function verifyDecryption({ directory, dataIdentity, secretsIdentity, ageBin, pgRestoreBin, signal }) {
  const verified = await verifySnapshot(directory);
  const scope = verified.manifest.scope;
  const data = await validateIdentity(dataIdentity);
  const secrets = scope === 'full-recovery' ? await validateIdentity(secretsIdentity) : null;
  if (scope === 'full-recovery') requireValue(data !== secrets, 'offline_distinct_identities_required');
  for (const artifact of verified.manifest.artifacts) {
    assertActive(signal);
    const identity = artifact.recipient === 'secrets' ? secrets : data;
    await processPlaintext({ source: path.resolve(directory, artifact.name),
      producers: [{ bin: ageBin, args: ['--decrypt', '--identity', identity] }],
      validator: offlineValidator(artifact, pgRestoreBin), signal });
  }
  // Guard against bytes changed during reading, not just before decryption.
  const after = await verifySnapshot(directory);
  requireValue(after.manifestSha256 === verified.manifestSha256 && after.checksumsSha256 === verified.checksumsSha256, 'archive_changed_during_verification');
  return { snapshotId: verified.manifest.snapshotId, scope, encryption: 'age', artifacts: verified.manifest.artifacts.length,
    ciphertextVerified: true, authenticatedDecryptionVerified: true, archiveStructureVerified: true,
    databaseRestorationVerified: false };
}

module.exports = {
  ARTIFACTS, FORMAT, MANIFEST, CHECKSUMS, COMPLETE, scopeArtifacts, fail, requireValue,
  drainValidator, processPlaintext, verifySnapshot, verifySnapshotPair, verifyDecryption,
  createSnapshot, preflightRecipient, validRecipient, assertActive,
};
