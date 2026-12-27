'use strict';

// Explicitly opt into a synthetic, local Unix-socket PostgreSQL fixture.
// Neither Docker nor any deployed service is used. All identities, source
// files, archives, and database records are freshly generated test material.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { execFileSync, spawn } = require('node:child_process');
const { pipeline } = require('node:stream/promises');
const { verifySnapshot, verifySnapshotPair, verifyDecryption, createSnapshot, drainValidator, preflightRecipient, ARTIFACTS, FORMAT, MANIFEST, CHECKSUMS, COMPLETE } = require('./encrypted-backup-lib.cjs');
const { configuration } = require('./backup-coolify-encrypted.cjs');

const age = process.env.AGE_TEST_BIN || 'age';
const keygen = process.env.AGE_KEYGEN_TEST_BIN || 'age-keygen';
const pgDirectory = process.env.PG_TEST_BIN_DIR;
const runner = path.join(__dirname, 'backup-coolify-encrypted.cjs');
const verifier = path.join(__dirname, 'verify-encrypted-backup.cjs');
const fixtureSecret = 'SYNTHETIC-ONLY-RECOVERY-TOKEN-4482';
const fixtureRecord = 'Synthetic recovery row 0321';
let fixture, socket, cluster, baseEnv, dataIdentity, secretIdentity, wrongIdentity, dataRecipient, secretRecipient, wrongRecipient, fakeDocker;
let pgRunning = false;

function exec(bin, args, options = {}) {
  return execFileSync(bin, args, { env: baseEnv, cwd: fixture, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 30000, ...options });
}
function pg(name, args, options) {
  assert.ok(pgDirectory, 'PG_TEST_BIN_DIR is required for the actual isolated PostgreSQL test');
  return exec(path.join(pgDirectory, name), args, options);
}
const pgArgs = db => ['--host', socket, '--port', '55439', '--username', 'fixture', '--dbname', db];
const readNames = directory => fsp.readdir(directory).then(entries => entries.sort());
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
async function roots(label) {
  const local = await fsp.mkdtemp(path.join(fixture, label + '-local-'));
  const mirror = await fsp.mkdtemp(path.join(fixture, label + '-mirror-'));
  return { local, mirror };
}
function invocation(pair, extra = {}) {
  return { ...baseEnv, BACKUP_ROOT: pair.local, BACKUP_MIRROR_ROOT: pair.mirror,
    BACKUP_SCOPE: 'databases-only', BACKUP_AGE_RECIPIENT: dataRecipient, AGE_BIN: age,
    DOCKER_BIN: fakeDocker, DOCKER_CONTEXT: 'synthetic-only', APP_DB_CONTAINER: 'fixture-app-db',
    COOLIFY_DB_CONTAINER: 'fixture-coolify-db', BACKUP_TIMEOUT_MS: '20000',
    FIXTURE_EVENT_LOG: path.join(fixture, 'events-' + path.basename(pair.local)), ...extra };
}
function fullScope() {
  return { BACKUP_SCOPE: 'full-recovery', BACKUP_AGE_SECRETS_RECIPIENT: secretRecipient,
    COOLIFY_CONTAINER: 'fixture-coolify', CLOUDFLARE_TOKEN_FILE: path.join(fixture, 'synthetic-token') };
}
function runNode(script, args, env) {
  return new Promise(resolve => {
    const child = spawn(process.execPath, [script, ...args], { cwd: fixture, env, stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '', stderr = '';
    child.stdout.setEncoding('utf8'); child.stderr.setEncoding('utf8');
    child.stdout.on('data', chunk => stdout += chunk);
    child.stderr.on('data', chunk => stderr += chunk);
    child.on('error', error => resolve({ code: -1, stdout, stderr, error }));
    child.on('close', (code, signal) => resolve({ code, signal, stdout, stderr }));
  });
}
async function runBackup(pair, extra) {
  return runNode(runner, ['--run'], invocation(pair, extra));
}
function result(result) {
  assert.equal(result.code, 0, result.stderr);
  return JSON.parse(result.stdout);
}
async function checkNoPublished(pair) {
  assert.deepEqual(await readNames(pair.local), []);
  assert.deepEqual(await readNames(pair.mirror), []);
}
async function snapshot(pair, extra) {
  const output = result(await runBackup(pair, extra));
  return { output, local: path.join(pair.local, output.snapshotId), mirror: path.join(pair.mirror, output.snapshotId) };
}
async function makeIdentity(name, options = []) {
  const identity = path.join(fixture, name);
  exec(keygen, [...options, '--output', identity]);
  await fsp.chmod(identity, 0o600);
  const recipient = exec(keygen, ['-y', identity]).trim();
  return [identity, recipient];
}
async function emptyOrAbsent(file) {
  try { return (await fsp.readFile(file, 'utf8')).length === 0; } catch (err) { if (err.code === 'ENOENT') return true; throw err; }
}

test.before(async () => {
  assert.ok(pgDirectory && path.isAbsolute(pgDirectory), 'Set PG_TEST_BIN_DIR to trusted native PostgreSQL test tools');
  fixture = await fsp.mkdtemp(path.join('/tmp', 'ox-enc-test-'));
  await fsp.chmod(fixture, 0o700);
  socket = path.join(fixture, 'sock');
  cluster = path.join(fixture, 'db');
  await fsp.mkdir(socket, { mode: 0o700 });
  await fsp.mkdir(path.join(fixture, 'home'), { mode: 0o700 });
  // Do not inherit any ambient provider/database/credential environment.
  baseEnv = { PATH: '/usr/local/bin:/opt/homebrew/bin:/usr/bin:/bin:/usr/sbin:/sbin', HOME: path.join(fixture, 'home'),
    LANG: 'C', LC_ALL: 'C', TMPDIR: fixture, PG_TEST_BIN_DIR: pgDirectory, SYNTHETIC_SOCKET: socket, SYNTHETIC_ROOT: fixture };
  [dataIdentity, dataRecipient] = await makeIdentity('data-test.agekey');
  [secretIdentity, secretRecipient] = await makeIdentity('secret-test.agekey');
  [wrongIdentity, wrongRecipient] = await makeIdentity('wrong-test.agekey');
  assert.notEqual(dataRecipient, secretRecipient);
  pg('initdb', ['-D', cluster, '-U', 'fixture', '--auth=trust', '--no-locale']);
  pg('pg_ctl', ['-D', cluster, '-l', path.join(fixture, 'postgres-fixture.log'),
    '-o', `-k ${socket} -h '' -p 55439`, '-w', 'start']);
  pgRunning = true;
  assert.equal(pg('psql', [...pgArgs('postgres'), '-Atqc', 'SHOW listen_addresses']).trim(), '', 'fixture must not listen on TCP');
  assert.equal(pg('psql', [...pgArgs('postgres'), '-Atqc', 'SHOW unix_socket_directories']).trim(), socket);
  pg('createdb', [...pgArgs('postgres').slice(0, -2), 'app_fixture']);
  pg('createdb', [...pgArgs('postgres').slice(0, -2), 'coolify_fixture']);
  pg('psql', [...pgArgs('app_fixture'), '-v', 'ON_ERROR_STOP=1', '-c',
    "CREATE TABLE recovery_probe(id integer PRIMARY KEY, payload text NOT NULL); INSERT INTO recovery_probe VALUES (7, 'Synthetic recovery row 0321');"]);
  pg('psql', [...pgArgs('coolify_fixture'), '-v', 'ON_ERROR_STOP=1', '-c',
    "CREATE TABLE synthetic_config(id integer PRIMARY KEY, description text); INSERT INTO synthetic_config VALUES (1, 'Fixture only');"]);
  const config = path.join(fixture, 'config');
  await fsp.mkdir(path.join(config, 'storage/app'), { recursive: true, mode: 0o700 });
  await fsp.writeFile(path.join(config, '.env'), 'SYNTHETIC_CONFIG_ONLY=fixture\n', { mode: 0o600 });
  await fsp.writeFile(path.join(config, 'storage/app/data'), 'Synthetic storage payload', { mode: 0o600 });
  await fsp.writeFile(path.join(fixture, 'synthetic-token'), fixtureSecret, { mode: 0o600 });
  fakeDocker = path.join(fixture, 'docker-fixture');
  await fsp.writeFile(fakeDocker, `#!${process.execPath}
'use strict';
const fs=require('node:fs'), path=require('node:path'), {spawnSync}=require('node:child_process');
const args=process.argv.slice(2), env=process.env;
if(args[0]!=='--context'||args[1]!=='synthetic-only')process.exit(73);
const record=kind=>fs.appendFileSync(env.FIXTURE_EVENT_LOG,kind+'\\n');
const root=env.SYNTHETIC_ROOT, socket=env.SYNTHETIC_SOCKET;
const pg=name=>path.join(env.PG_TEST_BIN_DIR,name);
const common=['--host',socket,'--port','55439','--username','fixture'];
const run=(bin,a)=>{const r=spawnSync(bin,a,{stdio:['inherit','inherit','ignore'],env});process.exit(r.status===null?1:r.status);};
if(args[2]==='inspect'){record('inspect');process.stdout.write(env.FIXTURE_FAIL==='health'?'unhealthy\\n':'healthy\\n');process.exit(0);}
if(args[2]!=='exec')process.exit(73);
if(args[3]==='-i'){
 if(args[4]!=='fixture-app-db'||args.at(-1)!=='--list')process.exit(73);
 record('validate');if(env.FIXTURE_FAIL==='validator')process.exit(9);run(pg('pg_restore'),['--list']);
}
if(args[3]==='fixture-app-db'){
 record('app_dump');
 if(env.FIXTURE_FAIL==='partial'){process.stdout.write('SYNTHETIC PARTIAL NONARCHIVE');process.exit(9);}
 if(env.FIXTURE_FAIL==='empty')process.exit(0);
 if(env.FIXTURE_FAIL==='slow'){process.stdout.write('SYNTHETIC STREAM');setTimeout(()=>process.exit(9),5000);return;}
 if(env.FIXTURE_FAIL==='mirror'){
  const stages=fs.readdirSync(env.BACKUP_MIRROR_ROOT).filter(n=>n.startsWith('.incomplete-encrypted-'));
  if(stages.length===1)fs.mkdirSync(path.join(env.BACKUP_MIRROR_ROOT,stages[0],'oxsteed-db.dump.age'));
 }
 run(pg('pg_dump'),[...common,'--dbname','app_fixture','--format=custom','--no-owner','--no-privileges']);
}
if(args[3]==='fixture-coolify-db'){
 record('coolify_dump');
 if(env.FIXTURE_FAIL==='empty_sql')process.exit(0);
 run(pg('pg_dumpall'),[...common,'--clean','--if-exists','--no-role-passwords']);
}
if(args[3]==='--user'&&args[4]==='0'&&args[5]==='fixture-coolify'&&args.slice(6).join(' ')==='tar -cf - -C /var/www/html .env storage/app'){
 record('config');
 if(env.FIXTURE_FAIL==='bad_tar'){process.stdout.write('synthetic corrupt tar');process.exit(0);}
 run('tar',['-cf','-','-C',path.join(root,'config'),'.env','storage/app']);
}
process.exit(73);
`, { mode: 0o700 });
});
test.after(async () => {
  if (pgRunning) pg('pg_ctl', ['-D', cluster, '-m', 'immediate', '-w', 'stop']);
  if (fixture) await fsp.rm(fixture, { recursive: true, force: true });
});

test('new runner is explicit and refuses missing/disabled/invalid configuration before any Docker command', async () => {
  const pair = await roots('preflight');
  const env = invocation(pair);
  assert.throws(() => configuration({}), /backup_configuration_required/);
  assert.equal((await runNode(runner, [], env)).code, 1);
  for (const extra of [
    { BACKUP_REQUIRE_ENCRYPTION: '0' },
    { BACKUP_REQUIRE_MIRROR: '0' },
    { BACKUP_AGE_RECIPIENT: '' },
    { BACKUP_AGE_RECIPIENT: 'not-an-age-recipient' },
    { BACKUP_AGE_RECIPIENT: 'age1' + 'q'.repeat(58) },
    { AGE_BIN: path.join(fixture, 'no-age') },
    { BACKUP_MIRROR_ROOT: pair.local },
    { BACKUP_MIRROR_ROOT: path.join(fixture, 'not-mounted') },
    { ...fullScope(), BACKUP_AGE_SECRETS_RECIPIENT: dataRecipient },
    { ...fullScope(), BACKUP_AGE_SECRETS_RECIPIENT: '' },
  ]) {
    const output = await runBackup(pair, extra);
    assert.notEqual(output.code, 0);
    assert.ok(await emptyOrAbsent(env.FIXTURE_EVENT_LOG), 'preflight must not touch synthetic source');
    await checkNoPublished(pair);
  }
});

test('database scope uses actual age, exact paired ciphertext and actual PostgreSQL restore', async () => {
  const pair = await roots('database');
  // Verify native classic recipients as well as this release's default PQ.
  const [classicIdentity, classicRecipient] = await makeIdentity('classic-test.agekey', ['-pq=false']);
  await preflightRecipient(age, classicRecipient);
  const classicPair = await roots('classic');
  const classic = await snapshot(classicPair, { BACKUP_AGE_RECIPIENT: classicRecipient });
  assert.equal((await verifyDecryption({ directory: classic.local, dataIdentity: classicIdentity, ageBin: age, pgRestoreBin: path.join(pgDirectory, 'pg_restore') })).authenticatedDecryptionVerified, true);
  const archived = await snapshot(pair, { CLOUDFLARE_TOKEN_FILE: '/not-used-by-database-scope' });
  assert.equal(archived.output.success, true);
  assert.equal(archived.output.scope, 'databases-only');
  const expected = [MANIFEST, CHECKSUMS, COMPLETE, ...ARTIFACTS.slice(0, 2).map(x => x.name)].sort();
  assert.deepEqual(await readNames(archived.local), expected);
  assert.deepEqual(await readNames(archived.mirror), expected);
  assert.deepEqual(await readNames(pair.local), [archived.output.snapshotId]);
  assert.deepEqual(await readNames(pair.mirror), [archived.output.snapshotId]);
  for (const directory of [archived.local, archived.mirror]) {
    assert.equal((await fsp.stat(directory)).mode & 0o777, 0o700);
    for (const name of expected) {
      const filename = path.join(directory, name);
      assert.equal((await fsp.stat(filename)).mode & 0o777, 0o600);
      assert.ok(!(await fsp.readFile(filename)).includes(Buffer.from(fixtureRecord)));
      assert.ok(!(await fsp.readFile(filename)).includes(Buffer.from(dataIdentity)));
    }
  }
  const paired = result(await runNode(verifier, ['--check-pair', archived.local, archived.mirror], baseEnv));
  assert.equal(paired.pairedCopiesVerified, true);
  assert.equal(paired.authenticatedDecryptionVerified, false);
  assert.equal(paired.databaseRestorationVerified, false);
  await assert.rejects(verifySnapshotPair(archived.local, archived.local));
  const offline = result(await runNode(verifier, ['--offline-decrypt-check', archived.local, '--data-identity', dataIdentity],
    { ...baseEnv, AGE_BIN: age, PG_RESTORE_BIN: path.join(pgDirectory, 'pg_restore') }));
  assert.equal(offline.authenticatedDecryptionVerified, true);
  assert.equal(offline.archiveStructureVerified, true);
  assert.equal(offline.databaseRestorationVerified, false); // Honest: verifier lists, not restores.

  // Separate purpose-built synthetic restoration into an isolated database
  // on the same private fixture Unix socket. No plaintext dump file.
  pg('createdb', [...pgArgs('postgres').slice(0, -2), 'restore_fixture']);
  const decrypt = spawn(age, ['--decrypt', '--identity', dataIdentity, path.join(archived.local, ARTIFACTS[0].name)], { env: baseEnv, stdio: ['ignore', 'pipe', 'ignore'] });
  const restore = spawn(path.join(pgDirectory, 'pg_restore'), [...pgArgs('restore_fixture'), '--no-owner', '--no-privileges', '--exit-on-error'], { env: baseEnv, stdio: ['pipe', 'ignore', 'pipe'] });
  let restoreError = '';
  restore.stderr.on('data', chunk => restoreError += chunk.toString());
  const exited = child => new Promise(resolve => child.once('close', code => resolve(code)));
  const exits = Promise.all([exited(decrypt), exited(restore)]);
  await pipeline(decrypt.stdout, restore.stdin);
  assert.deepEqual(await exits, [0, 0], restoreError);
  assert.equal(pg('psql', [...pgArgs('restore_fixture'), '-Atqc', "SELECT id || '|' || payload FROM recovery_probe"]).trim(), '7|' + fixtureRecord);
  assert.throws(() => pg('psql', [...pgArgs('restore_fixture'), '-v', 'ON_ERROR_STOP=1', '-c', "INSERT INTO recovery_probe VALUES (7, 'duplicate')"]));
});

test('explicit full recovery uses distinct recipients and validates every archive without plaintext extraction', async () => {
  const pair = await roots('full');
  const archived = await snapshot(pair, fullScope());
  assert.equal(archived.output.artifacts, 4);
  assert.deepEqual(await readNames(archived.local), [MANIFEST, CHECKSUMS, COMPLETE, ...ARTIFACTS.map(x => x.name)].sort());
  const offline = await verifyDecryption({ directory: archived.local, dataIdentity, secretsIdentity: secretIdentity,
    ageBin: age, pgRestoreBin: path.join(pgDirectory, 'pg_restore') });
  assert.equal(offline.authenticatedDecryptionVerified, true);
  assert.equal(offline.databaseRestorationVerified, false);
  for (const definition of ARTIFACTS) {
    const filename = path.join(archived.local, definition.name);
    const wrong = definition.recipient === 'data' ? secretIdentity : dataIdentity;
    assert.throws(() => exec(age, ['--decrypt', '--identity', wrong, filename]));
    assert.ok(!(await fsp.readFile(filename)).includes(Buffer.from(fixtureSecret)));
  }
  const raw = exec(age, ['--decrypt', '--identity', secretIdentity, path.join(archived.local, ARTIFACTS[3].name)]);
  assert.equal(raw, fixtureSecret);
  await assert.rejects(verifyDecryption({ directory: archived.local, dataIdentity, secretsIdentity: wrongIdentity, ageBin: age, pgRestoreBin: path.join(pgDirectory, 'pg_restore') }));
  await assert.rejects(verifyDecryption({ directory: archived.local, dataIdentity, ageBin: age, pgRestoreBin: path.join(pgDirectory, 'pg_restore') }));
});

test('truncated/empty producer, failed validator, unhealthy source and failed mirror leave no published or staged archive', async () => {
  for (const failure of ['partial', 'empty', 'empty_sql', 'validator', 'health', 'mirror', 'bad_tar']) {
    const pair = await roots('failed-' + failure);
    const output = await runBackup(pair, { FIXTURE_FAIL: failure, ...(failure === 'bad_tar' ? fullScope() : {}) });
    assert.notEqual(output.code, 0, failure);
    assert.ok(!output.stdout.includes(fixtureSecret) && !output.stderr.includes(fixtureSecret));
    assert.ok(!output.stderr.includes(pair.local));
    await checkNoPublished(pair);
  }
});

test('failure publishing the second directory or completion marker retracts both copies', async () => {
  const originalRename = fsp.rename;
  for (const failure of ['second-directory', 'second-marker']) {
    const rawPair = await roots('atomic-' + failure);
    const pair = { local: await fsp.realpath(rawPair.local), mirror: await fsp.realpath(rawPair.mirror) };
    let injected = false;
    fsp.rename = async (source, destination) => {
      if (failure === 'second-directory' && path.dirname(destination) === pair.local && path.basename(source).startsWith('.incomplete-encrypted-')) {
        const mirrorSnapshot = path.join(pair.mirror, path.basename(destination));
        assert.ok((await readNames(mirrorSnapshot)).includes(MANIFEST));
        assert.ok(!(await readNames(mirrorSnapshot)).includes(COMPLETE));
        injected = true;
        throw Object.assign(new Error('synthetic second rename failure'), { code: 'EIO' });
      }
      if (failure === 'second-marker' && path.dirname(path.dirname(destination)) === pair.local && path.basename(destination) === COMPLETE) {
        const mirrorSnapshot = path.join(pair.mirror, path.basename(path.dirname(destination)));
        assert.ok((await readNames(mirrorSnapshot)).includes(COMPLETE));
        assert.ok(!(await readNames(path.dirname(destination))).includes(COMPLETE));
        injected = true;
        throw Object.assign(new Error('synthetic second marker failure'), { code: 'EIO' });
      }
      return originalRename(source, destination);
    };
    try {
      const plan = [
        { name: ARTIFACTS[0].name, producers: [{ bin: path.join(pgDirectory, 'pg_dump'), args: [...pgArgs('app_fixture'), '--format=custom', '--no-owner', '--no-privileges'], env: baseEnv }],
          validator: drainValidator(path.join(pgDirectory, 'pg_restore'), ['--list']) },
        { name: ARTIFACTS[1].name, producers: [{ bin: path.join(pgDirectory, 'pg_dumpall'), args: [...pgArgs('postgres').slice(0, -2), '--clean', '--if-exists', '--no-role-passwords'], env: baseEnv }, { bin: 'gzip', args: ['-9'] }],
          validator: drainValidator('gzip', ['-t']) },
      ];
      await assert.rejects(createSnapshot({ backupRoot: pair.local, mirrorRoot: pair.mirror,
        scope: 'databases-only', dataRecipient, ageBin: age, artifactPlan: async () => plan }));
      assert.equal(injected, true);
      await checkNoPublished(pair);
    } finally { fsp.rename = originalRename; }
  }
});

test('encryption failure after valid recipient preflight is fail closed', async () => {
  const pair = await roots('failed-age');
  const wrapper = path.join(fixture, 'age-fail-after-preflight');
  const count = path.join(fixture, 'age-invocations');
  await fsp.writeFile(wrapper, `#!${process.execPath}
const fs=require('node:fs'),{spawnSync}=require('node:child_process');
const marker=${JSON.stringify(count)};
if(fs.existsSync(marker)){process.exit(9);}
fs.writeFileSync(marker,'preflight');
const r=spawnSync(${JSON.stringify(age)},process.argv.slice(2),{stdio:['inherit','inherit','ignore']});
process.exit(r.status===null?1:r.status);
`, { mode: 0o700 });
  const output = await runBackup(pair, { AGE_BIN: wrapper });
  assert.notEqual(output.code, 0);
  await checkNoPublished(pair);
});

test('overlap lock is not broken and existing unrelated archives are untouched', async () => {
  const pair = await roots('lock');
  const lock = path.join(pair.mirror, '.encrypted-backup.lock');
  const marker = path.join(lock, 'other-owner');
  await fsp.mkdir(lock, { mode: 0o700 }); await fsp.writeFile(marker, 'synthetic lock owner');
  const previous = path.join(pair.local, 'previous-backup');
  await fsp.mkdir(previous, { mode: 0o700 });
  await fsp.writeFile(path.join(previous, 'sentinel'), 'do not remove');
  const output = await runBackup(pair);
  assert.notEqual(output.code, 0);
  assert.equal(await fsp.readFile(marker, 'utf8'), 'synthetic lock owner');
  assert.equal(await fsp.readFile(path.join(previous, 'sentinel'), 'utf8'), 'do not remove');
  assert.deepEqual(await readNames(pair.local), ['previous-backup']);
  assert.deepEqual(await readNames(pair.mirror), ['.encrypted-backup.lock']);
});

test('ciphertext tampering, recomputed unsigned metadata, wrong key and plaintext extras cannot pass', async () => {
  const pair = await roots('tamper');
  const archived = await snapshot(pair);
  const file = path.join(archived.local, ARTIFACTS[0].name);
  const original = await fsp.readFile(file);
  const altered = Buffer.from(original);
  altered[altered.length - 1] ^= 1;
  await fsp.writeFile(file, altered, { mode: 0o600 });
  await assert.rejects(verifySnapshot(archived.local), /archive_ciphertext_checksum_mismatch/);
  const manifest = JSON.parse(await fsp.readFile(path.join(archived.local, MANIFEST), 'utf8'));
  manifest.artifacts[0].sha256 = sha(altered);
  const manifestData = Buffer.from(JSON.stringify(manifest, null, 2) + '\n');
  const index = Buffer.from([...manifest.artifacts.map(item => item.sha256 + '  ' + item.name), sha(manifestData) + '  ' + MANIFEST].join('\n') + '\n');
  await fsp.writeFile(path.join(archived.local, MANIFEST), manifestData);
  await fsp.writeFile(path.join(archived.local, CHECKSUMS), index);
  await fsp.writeFile(path.join(archived.local, COMPLETE), JSON.stringify({ format: FORMAT, snapshotId: manifest.snapshotId, manifestSha256: sha(manifestData), checksumsSha256: sha(index) }) + '\n');
  // Unsigned hashes alone can be recomputed. The actual age AEAD must fail.
  await verifySnapshot(archived.local);
  await assert.rejects(verifyDecryption({ directory: archived.local, dataIdentity, ageBin: age, pgRestoreBin: path.join(pgDirectory, 'pg_restore') }));
  await assert.rejects(verifySnapshotPair(archived.local, archived.mirror));
  await assert.rejects(verifyDecryption({ directory: archived.mirror, dataIdentity: wrongIdentity, ageBin: age, pgRestoreBin: path.join(pgDirectory, 'pg_restore') }));
  await fsp.writeFile(path.join(archived.mirror, 'unwanted-plaintext.txt'), 'synthetic extra');
  await assert.rejects(verifySnapshot(archived.mirror), /archive_unexpected_entry/);
  await fsp.unlink(path.join(archived.mirror, 'unwanted-plaintext.txt'));
  // Same ciphertext bytes via a symlink still fail; never follow an
  // archive entry outside the selected directory.
  const linkedArtifact = path.join(archived.mirror, ARTIFACTS[1].name);
  const outside = path.join(fixture, 'synthetic-external-ciphertext.age');
  await fsp.rename(linkedArtifact, outside);
  await fsp.symlink(outside, linkedArtifact);
  await assert.rejects(verifySnapshot(archived.mirror), /archive_unexpected_entry|archive_nonregular/);
  await fsp.unlink(linkedArtifact);
  await fsp.rename(outside, linkedArtifact);
  await fsp.unlink(path.join(archived.mirror, COMPLETE));
  await assert.rejects(verifySnapshot(archived.mirror), /archive_metadata_missing/);
});

test('abort a running stream and ensure the job never leaves plaintext or completion markers', async () => {
  const pair = await roots('interrupt');
  const env = invocation(pair, { FIXTURE_FAIL: 'slow' });
  const child = spawn(process.execPath, [runner, '--run'], { cwd: fixture, env, stdio: ['ignore', 'ignore', 'ignore'] });
  const exited = new Promise(resolve => child.once('close', code => resolve(code)));
  const deadline = Date.now() + 10000;
  while (await emptyOrAbsent(env.FIXTURE_EVENT_LOG) || !(await fsp.readFile(env.FIXTURE_EVENT_LOG, 'utf8')).includes('app_dump')) {
    assert.ok(Date.now() < deadline, 'synthetic producer did not start');
    await new Promise(resolve => setTimeout(resolve, 25));
  }
  for (const name of await readNames(pair.local)) {
    if (!name.startsWith('.incomplete-encrypted-')) continue;
    for (const artifact of await readNames(path.join(pair.local, name))) assert.ok(artifact.endsWith('.age'));
  }
  child.kill('SIGTERM');
  assert.notEqual(await exited, 0);
  await checkNoPublished(pair);
});

test('offline app restore CLI uses a fresh isolated cluster, exact success scope, and cleans failures', async () => {
  const pair = await roots('offline-real');
  const archived = await snapshot(pair);
  const scratch = await fsp.mkdtemp(path.join(fixture, 'r-'));
  const args = ['--offline-app-restore-check', archived.local, '--isolated-offline-disposable',
    '--scratch-root', scratch, '--data-identity', dataIdentity];
  const env = { ...baseEnv, AGE_BIN: path.resolve(age), PG_BIN_DIR: pgDirectory,
    // Explicitly hostile ambient libpq values cannot affect the new cluster.
    PGHOST: '/no-existing-fixture-socket', PGPORT: '1', PGDATABASE: 'unrelated',
    PGUSER: 'unrelated', PGOPTIONS: '-c invalid_option=true', PGSERVICE: 'unrelated' };
  const restored = result(await runNode(verifier, args, env));
  assert.equal(restored.databaseRestorationVerified, true);
  assert.equal(restored.appPostgresRestoreVerified, true);
  assert.equal(restored.coolifySqlRestoreVerified, false);
  assert.equal(restored.applicationSemanticChecksVerified, false);
  assert.equal(restored.disposableClusterRemoved, true);
  assert.deepEqual(await readNames(scratch), []);
  // Existing synthetic source was untouched by the rehearsal.
  assert.equal(pg('psql', [...pgArgs('app_fixture'), '-Atqc', 'SELECT count(*) FROM recovery_probe']).trim(), '1');
  const noOptIn = await runNode(verifier, args.filter(arg => arg !== '--isolated-offline-disposable'), env);
  assert.notEqual(noOptIn.code, 0);
  const wrong = await runNode(verifier, [...args.slice(0, -1), wrongIdentity], env);
  assert.notEqual(wrong.code, 0);
  assert.deepEqual(await readNames(scratch), []);
  // Structure listing succeeds, but actual restore fails (e.g. unavailable
  // extension or incompatible server). Test the real new cluster lifecycle.
  const failingTools = await fsp.mkdtemp(path.join(fixture, 'restore-tools-'));
  for (const name of ['initdb', 'postgres', 'pg_isready', 'createdb']) {
    await fsp.symlink(path.join(pgDirectory, name), path.join(failingTools, name));
  }
  await fsp.writeFile(path.join(failingTools, 'pg_restore'), `#!${process.execPath}
const {spawnSync} = require('node:child_process');
const args = process.argv.slice(2);
if (args.includes('--list')) process.exit(spawnSync(${JSON.stringify(path.join(pgDirectory, 'pg_restore'))}, args,
  {stdio:['inherit','ignore','ignore']}).status ?? 1);
process.exit(72);
`, { mode: 0o700 });
  const failed = await runNode(verifier, args, { ...env, PG_BIN_DIR: failingTools });
  assert.notEqual(failed.code, 0);
  assert.equal(failed.stdout, '');
  assert.ok(!failed.stderr.includes(fixtureRecord) && !failed.stderr.includes(dataIdentity));
  assert.deepEqual(await readNames(scratch), []);
  assert.equal((await verifySnapshot(archived.local)).manifest.snapshotId, archived.output.snapshotId);
  // Abort after the disposable server has started and the real restore stage
  // has been entered. No existing process is signaled.
  const marker = path.join(fixture, 'restore-started');
  await fsp.writeFile(path.join(failingTools, 'pg_restore'), `#!${process.execPath}
const {spawnSync} = require('node:child_process');
const args = process.argv.slice(2);
if (args.includes('--list')) process.exit(spawnSync(${JSON.stringify(path.join(pgDirectory, 'pg_restore'))}, args,
  {stdio:['inherit','ignore','ignore']}).status ?? 1);
require('node:fs').writeFileSync(${JSON.stringify(marker)}, 'synthetic');
process.stdin.resume();
setInterval(() => {}, 1000);
`, { mode: 0o700 });
  const interrupted = spawn(process.execPath, [verifier, ...args], {
    cwd: fixture, env: { ...env, PG_BIN_DIR: failingTools }, stdio: 'ignore',
  });
  const closed = new Promise(resolve => interrupted.once('close', resolve));
  try {
    for (let i = 0; i < 100 && !fs.existsSync(marker); i++) await new Promise(resolve => setTimeout(resolve, 100));
    assert.ok(fs.existsSync(marker), 'restore stage reached');
  } finally { interrupted.kill('SIGTERM'); }
  assert.notEqual(await closed, 0);
  assert.deepEqual(await readNames(scratch), []);
});

test('scheduled full recovery invokes the real encrypted runner and independently verifies the fresh pair', async () => {
  const pair = await roots('schedule');
  const schedule = path.join(__dirname, 'encrypted-backup-schedule.cjs');
  const configFile = path.join(fixture, 'schedule-config.json');
  const fakeWrapper = path.join(fixture, 'schedule-docker-fixture');
  const fixtureOnly = { PG_TEST_BIN_DIR: pgDirectory, SYNTHETIC_SOCKET: socket, SYNTHETIC_ROOT: fixture,
    FIXTURE_EVENT_LOG: path.join(fixture, 'events-schedule') };
  // The real scheduler intentionally strips all ambient fixture variables.
  // This fixture-only executable embeds its own isolated socket and paths;
  // no Docker executable, configured context, or live source is accessed.
  await fsp.writeFile(fakeWrapper, `#!${process.execPath}
const {spawnSync}=require('node:child_process');
const r=spawnSync(process.execPath,[${JSON.stringify(fakeDocker)},...process.argv.slice(2)],
  {env:{...process.env,...${JSON.stringify(fixtureOnly)}},stdio:'inherit'});
process.exit(r.status===null?1:r.status);
`, {mode:0o700});
  // Resolve the default PATH-selected test binary to the absolute path
  // required by the scheduler, without consulting any credential environment.
  const absoluteAge = path.isAbsolute(age) ? age : baseEnv.PATH.split(path.delimiter)
    .map(dir=>path.join(dir,age)).find(file=>{try{fs.accessSync(file,fs.constants.X_OK);return true;}catch{return false;}});
  assert.ok(absoluteAge,'age test executable required');
  const config = {
    BACKUP_SCOPE:'full-recovery', BACKUP_ROOT:pair.local, BACKUP_MIRROR_ROOT:pair.mirror,
    BACKUP_AGE_RECIPIENT:dataRecipient, BACKUP_AGE_SECRETS_RECIPIENT:secretRecipient,
    AGE_BIN:absoluteAge, DOCKER_BIN:fakeWrapper, DOCKER_CONTEXT:'synthetic-only',
    APP_DB_CONTAINER:'fixture-app-db', COOLIFY_DB_CONTAINER:'fixture-coolify-db',
    COOLIFY_CONTAINER:'fixture-coolify', CLOUDFLARE_TOKEN_FILE:path.join(fixture,'synthetic-token'),
    PG_RESTORE_BIN:'pg_restore', BACKUP_TIMEOUT_MS:'30000', MAX_AGE_HOURS:'30',
  };
  await fsp.writeFile(configFile,JSON.stringify(config),{mode:0o600});
  const plan=result(await runNode(schedule,['--plan','--config',configFile],baseEnv));
  assert.equal(plan.backupRuns,0);
  assert.ok(await emptyOrAbsent(fixtureOnly.FIXTURE_EVENT_LOG));
  const output=await runNode(schedule,['--backup','--config',configFile],baseEnv);
  const proof=result(output);
  assert.equal(proof.scope,'full-recovery');
  assert.equal(proof.artifacts,4);
  assert.equal(proof.pairedCopiesVerified,true);
  assert.equal(proof.authenticatedDecryptionVerified,false);
  assert.equal(proof.databaseRestorationVerified,false);
  assert.equal(proof.offsiteVerification,'not_checked');
  assert.equal(output.stdout.includes(fixtureSecret),false);
  assert.equal(output.stdout.includes(dataRecipient),false);
  assert.deepEqual(await readNames(pair.local),[proof.snapshotId]);
  assert.deepEqual(await readNames(pair.mirror),[proof.snapshotId]);
  const monitored=result(await runNode(schedule,['--monitor','--config',configFile],baseEnv));
  assert.equal(monitored.snapshotId,proof.snapshotId);
  assert.equal(monitored.manifestSha256,proof.manifestSha256);
  const verified=await verifyDecryption({directory:path.join(pair.local,proof.snapshotId),dataIdentity,
    secretsIdentity:secretIdentity,ageBin:age,pgRestoreBin:path.join(pgDirectory,'pg_restore')});
  assert.equal(verified.authenticatedDecryptionVerified,true);
  assert.equal(verified.archiveStructureVerified,true);
  await fsp.appendFile(path.join(pair.mirror,proof.snapshotId,ARTIFACTS[0].name),'synthetic tampering');
  const failed=await runNode(schedule,['--monitor','--config',configFile],baseEnv);
  assert.notEqual(failed.code,0);
});
