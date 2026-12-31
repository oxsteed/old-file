'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),crypto=require('node:crypto');
const {spawnSync}=require('node:child_process');
const ring=require('../utils/encryptionKeyring');
const {executeOwnerAdapter}=require('./selectiveDekRotationOwnerAdapter.cjs');
const {buildPrivateNativeProgram,runSelectiveDekCoolifyRotation,testOnly}=require('./selectiveDekCoolifyPhaseCoordinator.cjs');
const AGE=process.platform==='darwin'?'/opt/homebrew/bin/age':'/usr/bin/age';
const KEYGEN=process.platform==='darwin'?'/opt/homebrew/bin/age-keygen':'/usr/bin/age-keygen';
const SHA=b=>crypto.createHash('sha256').update(b).digest('hex'),FIELD='OXSTEED_DEK_KEYRING';
function run(bin,args,input){
 const p=spawnSync(bin,args,{input,env:{PATH:'/usr/bin:/bin:/opt/homebrew/bin',LANG:'C',LC_ALL:'C',HOME:os.homedir()},timeout:30000,maxBuffer:7*1024*1024});
 try{assert.equal(p.status,0,'synthetic age command failed');return Buffer.from(p.stdout);}
 finally{p.stdout?.fill(0);p.stderr?.fill(0);}
}
function write(file,bytes){fs.writeFileSync(file,bytes,{flag:'wx',mode:0o600});}
function setup(t,{lastLineRing=false}={}){
 const dir=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'ox-selective-dek-age-')));
 t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
 const identity=path.join(dir,'fixture.agekey'),otherIdentity=path.join(dir,'other.agekey');
 run(KEYGEN,['-o',identity]);run(KEYGEN,['-o',otherIdentity]);
 const recipient=run(KEYGEN,['-y',identity]).toString('ascii').trim(),otherRecipient=run(KEYGEN,['-y',otherIdentity]).toString('ascii').trim();
 const legacy='a'.repeat(64),kek='b'.repeat(64),keys=ring.generateExplicitKeyring({newKekHex:kek,oldEncryptionKeyHex:legacy,version:'fixture1'});
 for(const e of keys){
  if(['messaging','jsonb'].includes(e.purpose))e.status=e.keyId.endsWith('bootstrap-1')?'active':'retired';
 }
 const lines=['SOME_UNRELATED= spaces = héllo  ','ENCRYPTION_KEY='+legacy,'OXSTEED_KEK='+kek,'OXSTEED_TIN_HMAC_KEY='+'c'.repeat(64),'OXSTEED_BLIND_INDEX_KEY='+'d'.repeat(64),'EMPTY_VALUE='];
 const assignment=FIELD+'='+JSON.stringify(keys);
 if(lastLineRing)lines.push(assignment);else lines.splice(2,0,assignment);
 const raw=Buffer.from(lines.join('\n')+(lastLineRing?'':'\n')),current=path.join(dir,'current.age');
 const ciphertext=run(AGE,['-r',recipient],raw);write(current,ciphertext);
 const base=['--current',current,'--current-cipher-sha',SHA(ciphertext),'--current-plain-sha',SHA(raw),'--identity',identity,'--recipient',recipient,
 '--purposes','messaging,jsonb','--version','rotation2'];
 ciphertext.fill(0);
 t.after(()=>raw.fill(0));
 return {dir,identity,recipient,otherIdentity,otherRecipient,raw,base,current,
  encrypt:(bytes,recipients=[recipient])=>run(AGE,recipients.flatMap(r=>['-r',r]),bytes),decrypt:bytes=>run(AGE,['-d','-i',identity],bytes)};
}
function argsReplace(args,key,value){const a=[...args],i=a.indexOf('--'+key);assert(i>=0);a[i+1]=value;return a;}
function prep(f,file=path.join(f.dir,'bundle.age')){const receipt=executeOwnerAdapter(['prepare',...f.base,'--output',file]);return {file,receipt};}
function verifyArgs(f,p){return ['verify',...f.base,'--package',p.file,'--package-sha',p.receipt.packageSha256,
 '--compatibility-sha',p.receipt.compatibilitySha256,'--active-sha',p.receipt.activeSha256];}
function refused(fn){assert.throws(fn,e=>e.code==='selective_dek_owner_adapter_refused'&&e.message==='Selective DEK owner adapter refused'&&!('cause' in e));}
function parseBody(raw){
 const magic=Buffer.from('OXSTEED-SELECTIVE-DEK-RECOVERY-v1\0');assert(raw.subarray(0,magic.length).equals(magic));
 const lengths=Array.from({length:4},(_,i)=>raw.readUInt32BE(magic.length+i*4));
 let i=magic.length+16;const records=lengths.map(n=>{const b=raw.subarray(i,i+n);i+=n;return b;});assert.equal(i,raw.length);return records;
}
function getRing(raw){const line=raw.toString('utf8').split('\n').find(x=>x.startsWith(FIELD+'='));return line.slice(FIELD.length+1);}
const PHASE='selective_dek_phase_';
function syntheticFixture(t,{fault=null}={}){
 const f=setup(t),p=prep(f),v=verifyArgs(f,p);
 const journalRoot=path.join(f.dir,'journal');fs.mkdirSync(journalRoot,{mode:0o700});
 const fenceId='synthetic-private-fence-001',binding={intentSha256:SHA('synthetic-intent'),backupManifestSha256:SHA('synthetic-backup'),
  packageSha256:p.receipt.packageSha256,originalSha256:p.receipt.currentSha256,compatibilitySha256:p.receipt.compatibilitySha256,
  activeSha256:p.receipt.activeSha256,sourceSha256:SHA('synthetic-source'),fenceSha256:SHA(fenceId)};
 const journal={root:journalRoot,operationNonce:SHA('one-use-synthetic-nonce'),binding};
 let current=Buffer.from(f.raw),counter=0,pid=30,writePid,mutations=0,allowed=true;const handed=[];
 const nativeIdentity=SHA('synthetic-isolated-native-db');
 function before(){return {snapshot_sha256:SHA('snapshot-'+counter),production_row_id:42,
  production_raw_value_sha256:SHA('encrypted-raw-'+counter),production_wrapped_value_sha256:SHA(Buffer.from(getRing(current))),
  environment_rows:8,preview_present:true,existing_runtime_only_literal:true,production_is_shown_once:false};}
 const transport={
  inspect(){return {operation:'inspect',backendPid:++pid,dbIdentitySha256:nativeIdentity,receipt:before()};},
  replace(plan,candidate){
   assert(Buffer.isBuffer(candidate));handed.push(candidate);assert.equal(candidate[0],91);assert.equal(SHA(candidate),plan.expectedCandidateSha256);
   assert(!candidate.includes(Buffer.from('OXSTEED_KEK')));assert.equal(plan.expectedWrappedValueSha256,before().production_wrapped_value_sha256);
   const oldRing=getRing(current),changed=Buffer.from(current.toString('utf8').replace(FIELD+'='+oldRing,FIELD+'='+candidate.toString('utf8')));
   current.fill(0);current=changed;++counter;++mutations;writePid=++pid;
   if(fault==='lost-ack')throw Error('synthetic lost native ack after write');
   return {operation:'replace',backendPid:writePid,dbIdentitySha256:nativeIdentity,receipt:{...before(),production_keyring_verified:true,
    preview_rows_unchanged:true,unrelated_environment_rows_unchanged:true,runtime_restart_verified:false,
    external_writer_fence_verified:false,owner_authority_verified:false}};
  },
  readback(){
   if(fault==='readback-failure')throw Error('synthetic independent readback unavailable');
   return {operation:'inspect',backendPid:fault==='same-pid'?writePid:++pid,dbIdentitySha256:fault==='other-db'?SHA('other-db'):nativeIdentity,
    receipt:fault==='mismatch'?{...before(),environment_rows:9}:before()};
  },
 };
 const verifyFence=(b,step)=>{
  assert(!('candidateBytes' in b));assert(!('currentBytes' in b));
  return allowed&&b.fenceId===fenceId&&b.packageSha256===binding.packageSha256&&b.operationNonce===journal.operationNonce&&
   b.fenceSha256===binding.fenceSha256&&b.intentSha256===binding.intentSha256&&!(fault==='fence-after'&&step==='after-native-readback');
 };
 const readFencedCurrent=()=>Buffer.from(current);
 const verifyIsolatedCandidate=scope=>{
  assert.equal(SHA(current),scope.runtimeConfigSha256);
  return {...scope,operationNonce:fault==='wrong-probe-nonce'?SHA('wrong-nonce'):scope.operationNonce,isolatedCryptoProbeVerified:fault!=='probe',encryptedRecoveryVerified:fault!=='recovery',oldFleetStopped:fault!=='old-fleet',noWorkerStarted:fault!=='worker-started',
   noCompetingWriters:true,productionRestartVerified:fault==='prod-restart',syntheticOnly:true,proofDigest:SHA('synthetic-'+scope.phase+'-isolated-probe')};
 };
 const input={syntheticOnly:true,journal,ownerVerifyArgs:v,fenceId,expectedDatabaseIdentitySha256:nativeIdentity,
  expectedInitialSnapshotSha256:before().snapshot_sha256,expectedProductionRowId:42,verifyFence,readFencedCurrent,transport,verifyIsolatedCandidate};
 t.after(()=>current.fill(0));
 return {input,journal,mutations:()=>mutations,current:()=>SHA(current),buffersWiped:()=>handed.every(b=>b.every(x=>x===0)),p,denyFence:()=>{allowed=false;},
  states:()=>fs.readdirSync(path.join(journal.root,journal.operationNonce)).sort().map(name=>JSON.parse(fs.readFileSync(path.join(journal.root,journal.operationNonce,name))).state)};
}
test('actual age handoff plus durable journal governs exact compatibility and active configuration phases',t=>{
 const f=syntheticFixture(t),r=testOnly.runSyntheticConfigurationFixture(f.input);
 assert.equal(f.mutations(),2);assert(f.buffersWiped());assert.equal(f.current(),f.p.receipt.activeSha256);assert.equal(r.productionAuthorized,false);assert.equal(r.rotationComplete,false);
 assert.deepEqual(f.states(),['intent-recorded','compatibility-entering','compatibility-verified','active-entering','active-verified']);
 assert(r.phases.every(p=>p.writerBackendPid!==p.readerBackendPid&&p.syntheticOnly));
 assert.throws(()=>testOnly.runSyntheticConfigurationFixture(f.input),{code:PHASE+'refused'});assert.equal(f.mutations(),2);
});
for(const fault of ['lost-ack','readback-failure','same-pid','other-db','mismatch','probe','recovery','old-fleet','worker-started','prod-restart','wrong-probe-nonce','fence-after'])test('no replay or later activation after '+fault,t=>{
 const f=syntheticFixture(t,{fault});
 assert.throws(()=>testOnly.runSyntheticConfigurationFixture(f.input),{code:PHASE+'reconciliation_required'});
 assert.equal(f.mutations(),1);assert(f.buffersWiped());assert.equal(f.current(),f.p.receipt.compatibilitySha256);
 assert.deepEqual(f.states(),['intent-recorded','compatibility-entering','reconciliation-required']);
 assert.throws(()=>testOnly.runSyntheticConfigurationFixture(f.input),{code:PHASE+'refused'});assert.equal(f.mutations(),1);
});
test('revoked initial fence aborts before any mutation; nonce still consumed',t=>{
 const f=syntheticFixture(t);f.denyFence();assert.throws(()=>testOnly.runSyntheticConfigurationFixture(f.input),{code:PHASE+'refused'});
 assert.equal(f.mutations(),0);assert.deepEqual(f.states(),['intent-recorded','aborted-before-mutation']);
 assert.throws(()=>testOnly.runSyntheticConfigurationFixture(f.input),{code:PHASE+'refused'});assert.equal(f.mutations(),0);
});
test('independently pinned DB identity, exact initial snapshot and row ID must agree before mutation',t=>{
 for(const patch of [{expectedDatabaseIdentitySha256:SHA('wrong-db')},{expectedInitialSnapshotSha256:SHA('stale-snapshot')},{expectedProductionRowId:999}]){
  const f=syntheticFixture(t);assert.throws(()=>testOnly.runSyntheticConfigurationFixture({...f.input,...patch}),{code:PHASE+'refused'});
  assert.equal(f.mutations(),0);assert.deepEqual(f.states(),['intent-recorded','aborted-before-mutation']);
 }
});
test('native program carries only fixed source and metadata, never candidate input/args; production always refuses',()=>{
 const plan={phase:'compatibility',expectedSnapshotSha256:SHA('snapshot'),expectedProductionRowId:42,expectedRawValueSha256:SHA('raw'),
 expectedWrappedValueSha256:SHA('old'),expectedCandidateSha256:SHA('new'),packageSha256:SHA('package'),
 ownerAuthorityVerified:false,externalWriterFenceVerified:false,mutationAuthorized:false};
 const program=buildPrivateNativeProgram({applicationUuid:'synthetic-app-15',mode:'replace',plan});
 assert.match(program,/stream_get_contents\(STDIN,1048577\)/);assert.match(program,/pg_backend_pid/);
 assert.match(program,/replaceExisting\('synthetic-app-15'/);assert(!program.includes('synthetic-candidate-secret'));
 assert.throws(()=>buildPrivateNativeProgram({applicationUuid:"unsafe'argument",mode:'inspect'}),{code:PHASE+'refused'});
 assert.throws(()=>runSelectiveDekCoolifyRotation({ownerApproved:true,transport:{replace(){throw Error('never');}}}),{code:PHASE+'refused'});
});
const nativeEnabled=process.env.OXSTEED_NATIVE_SELECTIVE_DEK_FIXTURE==='1';
function nativeFixture(t,{lostAck=false}={}){
 const f=setup(t),p=prep(f),v=verifyArgs(f,p);
 const root=path.join(f.dir,'journal');fs.mkdirSync(root,{mode:0o700});
 const DOCKER='/usr/local/bin/docker',PG='sha256:9b8a3e9df409af98166c2faa940273f65a7a09fe4d5639c12027106aaaf3f8c1';
 const COOLIFY='sha256:2a6d994513284cae8b5d8a07ae02f981d78fd286e096a0157a2fd38e482191f4';
 const env={PATH:'/usr/local/bin:/usr/bin:/bin:/opt/homebrew/bin',LANG:'C',LC_ALL:'C',HOME:os.homedir()};
 const cidRoot=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'ox-dek-native-ids-')));
 const ids=[],prefix='ox-dek-phase-fixture-'+crypto.randomBytes(8).toString('hex');let c=0;
 function docker(args,input,allow=false){
  const r=spawnSync(DOCKER,['--context','colima',...args],{input,env,timeout:30000,maxBuffer:3*1024*1024});
  try{
   if(!allow)assert(r.status===0&&!r.error&&!r.signal&&r.stderr.length===0,'isolated Coolify fixture Docker command failed');
   return {ok:r.status===0&&!r.error&&!r.signal,output:Buffer.from(r.stdout||[])};
  }finally{r.stdout?.fill(0);r.stderr?.fill(0);}
 }
 function cleanup(){
  for(const file of ids.reverse()){
   if(!fs.existsSync(file))continue;const id=fs.readFileSync(file,'ascii').trim();
   if(!/^[a-f0-9]{64}$/.test(id))continue;
   docker(['rm','-f',id],undefined,true).output.fill(0);
   assert(!docker(['container','inspect',id],undefined,true).ok,'fixture container remains');
  }
 }
 t.after(()=>{try{cleanup();}finally{fs.rmSync(cidRoot,{recursive:true,force:true});}});
 for(const image of [PG,COOLIFY])assert.equal(docker(['image','inspect','--format','{{.Id}}',image]).output.toString('ascii').trim(),image);
 const pgFile=path.join(cidRoot,'pg.cid');ids.push(pgFile);
 const pg=docker(['run','--rm','--pull','never','-d','--cidfile',pgFile,'--name',prefix+'-pg','--network','none','--memory','256m','--cpus','.75',
 '--tmpfs','/var/lib/postgresql/data:rw,size=128m','-e','POSTGRES_USER=fixture','-e','POSTGRES_PASSWORD=synthetic-fixture-only','-e','POSTGRES_DB=coolify_fixture',
 PG,'postgres','-c','listen_addresses=127.0.0.1','-c','shared_buffers=24MB','-c','max_connections=12']).output.toString('ascii').trim();
 assert.match(pg,/^[a-f0-9]{64}$/);
 let ready=false;for(let i=0;i<40;i++){if(docker(['exec',pg,'pg_isready','-h','127.0.0.1','-U','fixture','-d','coolify_fixture'],undefined,true).ok){ready=true;break;}
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,250);}
 assert(ready);
 docker(['exec','-i',pg,'psql','-X','-v','ON_ERROR_STOP=1','-U','fixture','-d','coolify_fixture'],fs.readFileSync(path.join(__dirname,'selective-dek-coolify-native-fixture.sql'))).output.fill(0);
 const settings=['APP_ENV=testing','APP_DEBUG=false','APP_CONFIG_CACHE=/tmp/fixture-no-cache.php','DB_CONNECTION=pgsql','DB_HOST=127.0.0.1',
 'DB_DATABASE=coolify_fixture','DB_USERNAME=fixture','DB_PASSWORD=synthetic-fixture-only','APP_KEY=base64:WFhYWFhYWFhYWFhYWFhYWFhYWFhYWFhYWFhYWFhYWFg=',
 'CACHE_STORE=array','SESSION_DRIVER=array','QUEUE_CONNECTION=sync','LOG_CHANNEL=stderr'];
 function php(code,privateInput){
  const cid=path.join(cidRoot,'php-'+(++c)+'.cid');ids.push(cid);
  const response=docker(['run','--rm','--pull','never','-i','--cidfile',cid,'--name',prefix+'-'+c,'--network','container:'+pg,
   '--memory','300m','--cpus','.75','--cap-drop','ALL','--security-opt','no-new-privileges','--entrypoint','php',
   ...settings.flatMap(x=>['-e',x]),COOLIFY,'-d','display_errors=0','-r',code],privateInput);
  return response.output;
 }
 const boot=`ini_set('display_errors','0');ini_set('log_errors','0');
 require '/var/www/html/vendor/autoload.php';$app=require '/var/www/html/bootstrap/app.php';
 $app->make(\\Illuminate\\Contracts\\Console\\Kernel::class)->bootstrap();
 \\Illuminate\\Support\\Facades\\DB::disableQueryLog();
 $identity=\\Illuminate\\Support\\Facades\\DB::selectOne("select current_database() db,current_user usr,host(inet_server_addr()) addr");
 if($identity->db!=='coolify_fixture'||$identity->usr!=='fixture'||$identity->addr!=='127.0.0.1')exit(1);`;
 const origRing=Buffer.from(getRing(f.raw));
 try{php(boot+`
 function v($k,$v,$preview){return \\App\\Models\\EnvironmentVariable::create(['key'=>$k,'value'=>$v,
 'resourceable_type'=>\\App\\Models\\Application::class,'resourceable_id'=>15,'is_preview'=>$preview,
 'is_literal'=>true,'is_runtime'=>true,'is_buildtime'=>false,'is_multiline'=>false,'is_shown_once'=>true,'is_shared'=>false]);}
 $raw=stream_get_contents(STDIN,1048577);if(strlen($raw)<1||strlen($raw)>1048576)exit(1);
 v('OXSTEED_DEK_KEYRING','synthetic-preview',true);v('OXSTEED_DEK_KEYRING',$raw,false);v('UNRELATED','synthetic-other',false);
 `,origRing).fill(0);}finally{origRing.fill(0);}
 const fenceId='isolated-native-fence-fixture',binding={intentSha256:SHA('native-intent'),backupManifestSha256:SHA('native-synthetic-backup'),
  packageSha256:p.receipt.packageSha256,originalSha256:p.receipt.currentSha256,compatibilitySha256:p.receipt.compatibilitySha256,
  activeSha256:p.receipt.activeSha256,sourceSha256:SHA('synthetic-native-source'),fenceSha256:SHA(fenceId)};
 const journal={root,operationNonce:SHA('one-native-fixture-nonce'),binding};
 function privateCurrent(){
  // Fixture-only read of generated synthetic assignment, stdout never
  // forwarded. The real host authority uses its separate private config read.
  let buf;
  try{
   buf=php(boot+`$m=\\App\\Models\\EnvironmentVariable::query()->where('key','OXSTEED_DEK_KEYRING')->where('is_preview',false)->sole();fwrite(STDOUT,$m->value);`);
   return Buffer.from(f.raw.toString('utf8').replace(FIELD+'='+getRing(f.raw),FIELD+'='+buf.toString('utf8')));
  }finally{buf?.fill(0);}
 }
 function invoke(mode,plan=null,raw){
  const program=buildPrivateNativeProgram({applicationUuid:'synthetic-app-15',mode,plan});
  let out;try{out=php(program,raw);return JSON.parse(out.toString('utf8'));}
  finally{out?.fill(0);}
 }
 let writes=0;
 const transport={inspect:()=>invoke('inspect'),replace(plan,raw){
   const r=invoke('replace',plan,raw);writes++;
   if(lostAck)throw Error('synthetically discarded actual commit ack');
   return r;
  },readback:()=>invoke('inspect')};
 const initial=invoke('inspect');
 const input={syntheticOnly:true,journal,ownerVerifyArgs:v,fenceId,
  expectedDatabaseIdentitySha256:initial.dbIdentitySha256,expectedInitialSnapshotSha256:initial.receipt.snapshot_sha256,expectedProductionRowId:initial.receipt.production_row_id,
  verifyFence:b=>b.fenceId===fenceId&&b.packageSha256===binding.packageSha256,
  readFencedCurrent:privateCurrent,transport,
  verifyIsolatedCandidate:scope=>({...scope,isolatedCryptoProbeVerified:true,encryptedRecoveryVerified:true,oldFleetStopped:true,noWorkerStarted:true,noCompetingWriters:true,productionRestartVerified:false,
   syntheticOnly:true,proofDigest:SHA('only-synthetic-isolated-probe-'+scope.phase)})};
 return {input,privateCurrent,p,writes:()=>writes,states:()=>fs.readdirSync(path.join(root,journal.operationNonce)).sort().map(name=>JSON.parse(fs.readFileSync(path.join(root,journal.operationNonce,name))).state)};
}
test('native isolated Coolify + PG15 exact age handoff and independent backend readback', {skip:!nativeEnabled},t=>{
 const f=nativeFixture(t),r=testOnly.runSyntheticConfigurationFixture(f.input);
 assert.equal(f.writes(),2);assert(r.phases.every(p=>p.writerBackendPid!==p.readerBackendPid&&p.syntheticOnly));
 let bytes;try{bytes=f.privateCurrent();assert.equal(SHA(bytes),f.p.receipt.activeSha256);}finally{bytes?.fill(0);}
 assert.deepEqual(f.states(),['intent-recorded','compatibility-entering','compatibility-verified','active-entering','active-verified']);
});
test('native isolated actual committed compatibility write with ACK discarded remains reconciliation required', {skip:!nativeEnabled},t=>{
 const f=nativeFixture(t,{lostAck:true});
 assert.throws(()=>testOnly.runSyntheticConfigurationFixture(f.input),{code:PHASE+'reconciliation_required'});
 assert.equal(f.writes(),1);let bytes;
 try{bytes=f.privateCurrent();assert.equal(SHA(bytes),f.p.receipt.compatibilitySha256);}finally{bytes?.fill(0);}
 assert.deepEqual(f.states(),['intent-recorded','compatibility-entering','reconciliation-required']);
 assert.throws(()=>testOnly.runSyntheticConfigurationFixture(f.input),{code:PHASE+'refused'});assert.equal(f.writes(),1);
});
