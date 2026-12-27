'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fsp = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const {createHash,randomUUID} = require('node:crypto');
const {parseConfig,readConfig,checkRoots,withLocks,monitor,backup} = require('./encrypted-backup-schedule.cjs');
const {scopeArtifacts} = require('./encrypted-backup-lib.cjs');

const config = {
  BACKUP_SCOPE:'databases-only', BACKUP_ROOT:'/synthetic/local', BACKUP_MIRROR_ROOT:'/synthetic/mirror',
  BACKUP_AGE_RECIPIENT:'age1'+'a'.repeat(58), AGE_BIN:'/synthetic/age', DOCKER_BIN:'/synthetic/docker',
  DOCKER_CONTEXT:'synthetic-only', APP_DB_CONTAINER:'fixture-app', COOLIFY_DB_CONTAINER:'fixture-coolify-db',
  PG_RESTORE_BIN:'pg_restore', BACKUP_TIMEOUT_MS:'60000', MAX_AGE_HOURS:'30'
};
const parse = extra => parseConfig(JSON.stringify({...config,...extra}));
const digest = buffer => createHash('sha256').update(buffer).digest('hex');
async function fixture(t, options={}) {
  const tmp = await fsp.mkdtemp(path.join(os.tmpdir(),'encrypted-schedule-fixture-'));
  t.after(()=>fsp.rm(tmp,{recursive:true,force:true}));
  const roots = [path.join(tmp,'local'),path.join(tmp,'mirror')];
  for (const root of roots) await fsp.mkdir(root,{mode:0o700});
  const settings = parse({BACKUP_ROOT:roots[0],BACKUP_MIRROR_ROOT:roots[1],...options});
  return {tmp,roots,settings};
}
async function snapshot(roots,{at=new Date(),scope='databases-only',commit=true,id}={}) {
  id ||= 'encrypted-'+at.toISOString().replace(/[-:]/g,'').replace(/\.\d{3}Z$/,'Z')+'-'+randomUUID();
  const format='oxsteed-age-snapshot-v1';
  // Fixture tests the checksum/commit contract, not age decryption.
  const payload=Buffer.from('age-encryption.org/v1\nsynthetic opaque bytes');
  const artifacts=scopeArtifacts(scope).map(x=>({...x,bytes:payload.length,sha256:digest(payload)}));
  const manifest=Buffer.from(JSON.stringify({format,schemaVersion:1,encryption:'age',snapshotId:id,scope,
    createdAtUtc:at.toISOString(),completedAtUtc:at.toISOString(),artifacts}));
  const sums=Buffer.from([...artifacts.map(x=>x.sha256+'  '+x.name),digest(manifest)+'  MANIFEST.json'].join('\n')+'\n');
  const marker=JSON.stringify({format,snapshotId:id,manifestSha256:digest(manifest),checksumsSha256:digest(sums)});
  for (const root of roots) {
    const directory=path.join(root,id); await fsp.mkdir(directory,{mode:0o700});
    for (const artifact of artifacts) await fsp.writeFile(path.join(directory,artifact.name),payload);
    await fsp.writeFile(path.join(directory,'MANIFEST.json'),manifest);
    await fsp.writeFile(path.join(directory,'SHA256SUMS'),sums);
    if(commit) await fsp.writeFile(path.join(directory,'COMMITTED.json'),marker);
  }
  return id;
}
test('strict allowlist rejects identities, legacy toggles and ambient overrides',()=>{
  for(const key of ['AGE_IDENTITY','BACKUP_REQUIRE_ENCRYPTION','BACKUP_REQUIRE_MIRROR','DOCKER_HOST','AWS_SECRET_ACCESS_KEY','NODE_OPTIONS','BACKUP_AGE_SECRETS_RECIPIENT'])
    assert.throws(()=>parse({[key]:'synthetic'}),/schedule_unknown_config_key/);
  assert.throws(()=>parse({BACKUP_AGE_RECIPIENT:'AGE-SECRET-KEY-1fixture'}),/public_recipient/);
  assert.throws(()=>parse({AGE_BIN:'age'}),/absolute_tool/);
  assert.throws(()=>parse({MAX_AGE_HOURS:'0'}),/max_age/);
  assert.throws(()=>parse({BACKUP_TIMEOUT_MS:'-1'}),/timeout/);
  const previous=process.env.DOCKER_HOST;
  try { process.env.DOCKER_HOST='synthetic-ambient'; assert.equal(parse().env.DOCKER_HOST,undefined); }
  finally { if(previous===undefined) delete process.env.DOCKER_HOST; else process.env.DOCKER_HOST=previous; }
  assert.equal(parse().env.BACKUP_REQUIRE_ENCRYPTION,'1');
  assert.equal(parse().env.BACKUP_REQUIRE_MIRROR,'1');
});
test('full recovery requires explicit distinct public recipients and source path',()=>{
  assert.throws(()=>parse({BACKUP_SCOPE:'full-recovery'}),/explicit_config/);
  const full={BACKUP_SCOPE:'full-recovery',COOLIFY_CONTAINER:'fixture-coolify',CLOUDFLARE_TOKEN_FILE:'/synthetic/token',BACKUP_AGE_SECRETS_RECIPIENT:'age1'+'b'.repeat(58)};
  assert.equal(parse(full).config.scope,'full-recovery');
  assert.throws(()=>parse({...full,BACKUP_AGE_SECRETS_RECIPIENT:config.BACKUP_AGE_RECIPIENT}),/distinct_secrets/);
});
test('config file must be private regular owner file, no symlinks',async t=>{
  const {tmp}=await fixture(t);
  const file=path.join(tmp,'config.json');
  await fsp.writeFile(file,JSON.stringify(config),{mode:0o600});
  assert.equal((await readConfig(file)).config.scope,'databases-only');
  await fsp.chmod(file,0o644); await assert.rejects(readConfig(file),/private_config/);
  await fsp.chmod(file,0o600); const alias=path.join(tmp,'alias');
  await fsp.symlink(file,alias); await assert.rejects(readConfig(alias));
});
test('distinct private roots and schedule/runner locks prevent overlap',async t=>{
  const {roots,settings}=await fixture(t);
  assert.deepEqual(await checkRoots(settings),await Promise.all(roots.map(r=>fsp.realpath(r))));
  await assert.rejects(checkRoots({...settings,config:{...settings.config,mirrorRoot:roots[0]}}),/overlaps/);
  await withLocks(roots,async()=>{await assert.rejects(withLocks(roots,async()=>assert.fail()),/lock_busy/);});
  const runnerLock=path.join(roots[1],'.encrypted-backup.lock');
  await fsp.mkdir(runnerLock); await assert.rejects(withLocks(roots,async()=>assert.fail()),/backup_lock_busy/);
  assert.ok((await fsp.stat(runnerLock)).isDirectory());
  await assert.rejects(fsp.stat(path.join(roots[0],'.encrypted-schedule.lock')), {code:'ENOENT'});
  await fsp.rm(runnerLock,{recursive:true});
  await assert.rejects(withLocks(roots,async()=>{throw Error('synthetic failure')}),/synthetic failure/);
  await withLocks(roots,async()=>{});
});
test('monitor checks actual matching commit markers, freshness and truthful evidence',async t=>{
  const {roots,settings}=await fixture(t);
  await assert.rejects(monitor(roots,settings),/no_snapshot/);
  const id=await snapshot(roots);
  const result=await monitor(roots,settings);
  assert.equal(result.snapshotId,id); assert.equal(result.pairedCopiesVerified,true);
  assert.equal(result.authenticatedDecryptionVerified,false);
  assert.equal(result.databaseRestorationVerified,false);
  assert.equal(result.offsiteVerification,'not_checked');
  await fsp.unlink(path.join(roots[1],id,'COMMITTED.json'));
  await assert.rejects(monitor(roots,settings));
});
test('newer orphan fails instead of selecting old healthy pair',async t=>{
  const {roots,settings}=await fixture(t);
  await snapshot(roots,{at:new Date(Date.now()-10000)});
  await snapshot([roots[1]]);
  await assert.rejects(monitor(roots,settings));
});
test('stale and future snapshots fail',async t=>{
  const {roots,settings}=await fixture(t);
  await snapshot(roots,{at:new Date(Date.now()-31*3600000)});
  await assert.rejects(monitor(roots,settings),/stale_or_future/);
  await snapshot(roots,{at:new Date(Date.now()+10000)});
  await assert.rejects(monitor(roots,settings),/stale_or_future/);
});
test('scope mismatch and ciphertext tampering fail',async t=>{
  const {roots,settings}=await fixture(t);
  const id=await snapshot(roots,{scope:'full-recovery'});
  await assert.rejects(monitor(roots,settings),/scope_or_id/);
  await fsp.appendFile(path.join(roots[1],id,'oxsteed-db.dump.age'),'tampered');
  await assert.rejects(monitor(roots,settings),/checksum_mismatch/);
});
test('backup independently verifies a newly returned pair and rejects reused/false success',async t=>{
  const {roots,settings}=await fixture(t);
  const result=id=>({success:true,scope:'databases-only',encryption:'age',localPublished:true,mirrorPublished:true,ciphertextVerified:true,artifacts:2,snapshotId:id});
  const old=await snapshot(roots,{at:new Date(Date.now()-10000)});
  await assert.rejects(backup(roots,settings,async()=>result(old)),/not_fresh/);
  await assert.rejects(backup(roots,settings,async()=>({success:false})),/result_invalid/);
  const proof=await backup(roots,settings,async env=>{
    assert.equal(env.BACKUP_REQUIRE_ENCRYPTION,'1');
    return result(await snapshot(roots));
  });
  assert.equal(proof.pairedCopiesVerified,true);
  assert.equal(proof.offsiteVerification,'not_checked');
  await assert.rejects(backup(roots,settings,async()=>result(await snapshot([roots[0]]))));
});
test('CLI plan is inert and emits only bounded metadata, not config or secret paths',async t=>{
  const {tmp,roots}=await fixture(t);
  const file=path.join(tmp,'config.json');
  await fsp.writeFile(file,JSON.stringify({...config,BACKUP_ROOT:roots[0],BACKUP_MIRROR_ROOT:roots[1]}),{mode:0o600});
  // Nonexistent executable paths prove --plan does not attempt producer calls.
  const {spawnSync}=require('node:child_process');
  const result=spawnSync(process.execPath,[path.join(__dirname,'encrypted-backup-schedule.cjs'),'--plan','--config',file],{encoding:'utf8'});
  assert.equal(result.status,0);
  assert.deepEqual(JSON.parse(result.stdout),{dryRun:true,scope:'databases-only',artifacts:2,maximumAgeHours:30,
    encryptionRequired:true,mirrorRequired:true,installs:0,backupRuns:0,offsiteVerification:'not_checked'});
  assert.equal(result.stderr,'');
  assert.equal(result.stdout.includes(config.BACKUP_AGE_RECIPIENT),false);
  for(const root of roots) assert.deepEqual(await fsp.readdir(root),[]);
});
