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
    createdAtUtc:at.toISOString(),completedAtUtc:at.toISOString(),artifacts},null,2)+'\n');
  const sums=Buffer.from([...artifacts.map(x=>x.sha256+'  '+x.name),digest(manifest)+'  MANIFEST.json'].join('\n')+'\n');
  const marker=JSON.stringify({format,snapshotId:id,manifestSha256:digest(manifest),checksumsSha256:digest(sums)})+'\n';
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
    encryptionRequired:true,mirrorRequired:true,installs:0,backupRuns:0,offsiteConfigured:false,offsiteVerification:'not_checked'});
  assert.equal(result.stderr,'');
  assert.equal(result.stdout.includes(config.BACKUP_AGE_RECIPIENT),false);
  for(const root of roots) assert.deepEqual(await fsp.readdir(root),[]);
});

const {offsite,provider}=require('./encrypted-backup-offsite.cjs');
const remoteConfig={R2_AWS_BIN:'/synthetic/aws',R2_PROFILE:'fixture-only',R2_ENDPOINT:'https://'+'a'.repeat(32)+'.r2.cloudflarestorage.com',
  R2_BUCKET:'fixture-encrypted',R2_PREFIX:'encrypted-backups-v1/fixture-databases',R2_TIMEOUT_MS:'60000'};
function fakeRemote() {
  const keys=new Map(),events=[];
  return {keys,events,
    async census(){return [...keys.keys()];},
    async list(id){return [...keys.keys()].filter(k=>k.startsWith(id+'/')).map(k=>k.slice(id.length+1));},
    async put(id,name,file){const key=id+'/'+name;assert.equal(keys.has(key),false);keys.set(key,await fsp.readFile(file));events.push('put:'+name);},
    async readback(id,name,expected){const value=keys.get(id+'/'+name);assert.ok(value);if(value.length!==expected.bytes||digest(value)!==expected.sha256)throw Error('offsite_readback_mismatch');events.push('read:'+name);}
  };
}
test('offsite settings are explicit opt-in, not inherited by backup child',()=>{
  assert.equal(parse().offsite,null);
  assert.throws(()=>parse({R2_PROFILE:'fixture'}),/offsite_explicit_config/);
  for(const [key,value] of [['R2_ENDPOINT','http://fixture.invalid'],['R2_ENDPOINT','https://'+'a'.repeat(32)+'.r2.cloudflarestorage.com/path'],['R2_PREFIX','legacy-backups'],['R2_AWS_BIN','aws']])
    assert.throws(()=>parse({...remoteConfig,[key]:value}),/offsite_/);
  const settings=parse(remoteConfig);assert.equal(settings.offsite.profile,'fixture-only');
  assert.equal(settings.env.R2_PROFILE,undefined);
  assert.throws(()=>parse({...remoteConfig,AWS_SECRET_ACCESS_KEY:'fixture'}),/unknown_config/);
});
test('full encrypted pair publishes only verified allowed files; commit last and monitor independently checks every byte',async t=>{
  const {roots,settings}=await fixture(t,remoteConfig);
  const id=await snapshot(roots),proof=await monitor(roots,settings),remote=fakeRemote();
  const result=await offsite(roots,settings,proof,{publish:true,remote});
  assert.equal(result.offsiteObjects,5);assert.equal(result.offsiteVerification,'ciphertext_full_sha256_readback');
  assert.equal(result.authenticatedDecryptionVerified,false);assert.equal(result.databaseRestorationVerified,false);
  const commit=remote.events.indexOf('put:COMMITTED.json');
  for(const name of ['oxsteed-db.dump.age','coolify-db.sql.gz.age','MANIFEST.json','SHA256SUMS']) assert.ok(remote.events.indexOf('read:'+name)<commit);
  remote.events.length=0;
  await offsite(roots,settings,proof,{remote});assert.equal(remote.events.length,5);assert.ok(remote.events.every(e=>e.startsWith('read:')));
  await assert.rejects(offsite(roots,settings,proof,{publish:true,remote}),/target_mismatch/);
  remote.keys.set(id+'/oxsteed-db.dump.age',Buffer.from('tampered'));await assert.rejects(offsite(roots,settings,proof,{remote}),/readback_mismatch/);
});
test('partial publication or ambiguous old prefix fails without commit, overwrite or automatic cleanup',async t=>{
  const {roots,settings}=await fixture(t,remoteConfig);
  await snapshot(roots);const proof=await monitor(roots,settings),remote=fakeRemote();
  const put=remote.put; remote.put=async (...args)=>{await put(...args);throw Error('ambiguous synthetic timeout');};
  await assert.rejects(offsite(roots,settings,proof,{publish:true,remote}),/ambiguous/);
  assert.equal(remote.keys.size,1);assert.ok(!remote.keys.has(proof.snapshotId+'/COMMITTED.json'));
  remote.put=put;
  await assert.rejects(offsite(roots,settings,proof,{publish:true,remote}),/incomplete_snapshot/);
  const newer=await snapshot(roots,{at:new Date(Date.now()+1000)});
  const newerProof={...proof,snapshotId:newer}; // cannot fake local pair proof
  await assert.rejects(offsite(roots,settings,newerProof,{publish:true,remote}),/pair_changed/);
  assert.equal(remote.keys.size,1);
});
test('tampered remote precommit or extra object fails before commit',async t=>{
  const {roots,settings}=await fixture(t,remoteConfig);
  const id=await snapshot(roots),proof=await monitor(roots,settings),remote=fakeRemote();
  const read=remote.readback;remote.readback=async (...args)=>{remote.keys.set(id+'/'+args[1],Buffer.from('bad'));await read(...args);};
  await assert.rejects(offsite(roots,settings,proof,{publish:true,remote}),/readback_mismatch/);
  assert.ok(!remote.keys.has(id+'/COMMITTED.json'));
});
test('metadata containing unrecognized fields is never published even if pair checksum verification accepts it',async t=>{
  const {roots,settings}=await fixture(t,remoteConfig);
  const id=await snapshot(roots),remote=fakeRemote();
  for(const root of roots) {
    const file=path.join(root,id,'COMMITTED.json'),marker=JSON.parse(await fsp.readFile(file));
    marker.unexpected='synthetic plaintext';await fsp.writeFile(file,JSON.stringify(marker));
  }
  const proof=await monitor(roots,settings);
  await assert.rejects(offsite(roots,settings,proof,{publish:true,remote}),/metadata_fields_invalid/);
  assert.equal(remote.keys.size,0);
});
test('fake CLI verifies conditional put and exact GET bytes; no inherited credential environment',async t=>{
  const {tmp}=await fixture(t);
  const bin=path.join(tmp,'fake-aws'), payload=Buffer.from('opaque synthetic ciphertext');
  await fsp.writeFile(bin,`#!${process.execPath}
const a=process.argv.slice(2);
if(process.env.AWS_SECRET_ACCESS_KEY||process.env.AWS_SESSION_TOKEN||process.env.AWS_ENDPOINT_URL||process.env.AWS_MAX_ATTEMPTS!=='1')process.exit(7);
if(a.includes('list-objects-v2'))console.log(JSON.stringify({IsTruncated:false,KeyCount:0,Contents:[]}));
else if(a.includes('put-object')&&a[a.indexOf('--if-none-match')+1]==='*')console.log('{}');
else if(a.includes('cp')&&a.includes('--only-show-errors'))process.stdout.write('opaque synthetic ciphertext');
else process.exit(8);
`,{mode:0o700});
  const remote=provider(parse({...remoteConfig,R2_AWS_BIN:bin}).offsite);
  assert.deepEqual(await remote.census(),[]);
  const file=path.join(tmp,'opaque.age');await fsp.writeFile(file,payload);
  await remote.put('fixture','opaque.age',file);
  await remote.readback('fixture','opaque.age',{bytes:payload.length,sha256:digest(payload)});
  await assert.rejects(remote.readback('fixture','opaque.age',{bytes:payload.length,sha256:'0'.repeat(64)}),/readback_mismatch/);
});
test('full-recovery scope publishes exactly four ciphertexts and three fixed metadata files',async t=>{
  const {roots,settings}=await fixture(t,{...remoteConfig,BACKUP_SCOPE:'full-recovery',
    COOLIFY_CONTAINER:'fixture-coolify',CLOUDFLARE_TOKEN_FILE:'/synthetic/token',BACKUP_AGE_SECRETS_RECIPIENT:'age1'+'b'.repeat(58)});
  const id=await snapshot(roots,{scope:'full-recovery'}), proof=await monitor(roots,settings),remote=fakeRemote();
  const result=await offsite(roots,settings,proof,{publish:true,remote});
  assert.equal(result.offsiteObjects,7);
  assert.ok(remote.keys.has(id+'/cloudflared-tunnel.token.age'));
  assert.ok(!remote.keys.has(id+'/cloudflared-tunnel.token'));
  assert.equal(result.databaseRestorationVerified,false);
});
test('remote namespace unexpected/newer snapshot and stale local proof block publishing',async t=>{
  const {roots,settings}=await fixture(t,remoteConfig);
  const id=await snapshot(roots),proof=await monitor(roots,settings),remote=fakeRemote();
  remote.keys.set('unexpected.txt',Buffer.from('fixture'));
  await assert.rejects(offsite(roots,settings,proof,{publish:true,remote}),/unexpected_key/);
  remote.keys.clear();
  await assert.rejects(offsite(roots,{...settings,maxAgeMs:-1},proof,{publish:true,remote}),/stale_or_future/);
  assert.equal(remote.keys.size,0);
});

test('explicit local monitor checks the same pair and never invokes a configured provider; full monitor cannot silently fall back',async t=>{
  const {tmp,roots}=await fixture(t,remoteConfig);
  const id=await snapshot(roots),bin=path.join(tmp,'fake-provider'),calls=path.join(tmp,'provider-called');
  await fsp.writeFile(bin,`#!${process.execPath}
require('node:fs').writeFileSync(${JSON.stringify(calls)},'called');
process.exit(9);
`,{mode:0o700});
  const file=path.join(tmp,'config.json');
  await fsp.writeFile(file,JSON.stringify({...config,...remoteConfig,R2_AWS_BIN:bin,BACKUP_ROOT:roots[0],BACKUP_MIRROR_ROOT:roots[1]}),{mode:0o600});
  const {spawnSync}=require('node:child_process');
  const run=mode=>spawnSync(process.execPath,[path.join(__dirname,'encrypted-backup-schedule.cjs'),mode,'--config',file],{encoding:'utf8'});
  const local=run('--monitor-local');assert.equal(local.status,0);
  const proof=JSON.parse(local.stdout);
  assert.equal(proof.snapshotId,id);assert.equal(proof.monitorMode,'local-only');
  assert.equal(proof.pairedCopiesVerified,true);assert.equal(proof.offsiteVerification,'not_checked');
  assert.equal(proof.offsiteCommittedVerified,undefined);assert.equal(proof.offsiteCheckedAtUtc,undefined);
  assert.equal(proof.authenticatedDecryptionVerified,false);assert.equal(proof.databaseRestorationVerified,false);
  await assert.rejects(fsp.stat(calls),{code:'ENOENT'});
  const remote=run('--monitor');assert.equal(remote.status,1);assert.equal(remote.stdout,'');
  assert.deepEqual(JSON.parse(remote.stderr),{success:false,code:'offsite_provider_operation_failed'});
  assert.equal(await fsp.readFile(calls,'utf8'),'called');
  await fsp.unlink(calls);
  await fsp.appendFile(path.join(roots[1],id,'oxsteed-db.dump.age'),'tampered');
  const invalid=run('--monitor-local');assert.equal(invalid.status,1);assert.equal(invalid.stdout,'');
  assert.deepEqual(JSON.parse(invalid.stderr),{success:false,code:'archive_ciphertext_checksum_mismatch'});
  await assert.rejects(fsp.stat(calls),{code:'ENOENT'});
});
