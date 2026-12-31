'use strict';
const {spawnSync}=require('node:child_process');
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os'),crypto=require('node:crypto');
const {createPrivateCoolifyHostTransport,testOnly}=require('./selectiveDekCoolifyPrivateHostTransport.cjs');
const {createSelectiveRotationJournal}=require('./selectiveDekRotationJournal.cjs');
const sha=b=>crypto.createHash('sha256').update(b).digest('hex');
const DOMAIN=Buffer.from('OxSteed selective DEK private host receipt v1\0');
const refused={code:'selective_dek_host_refused'},ambiguous={code:'selective_dek_host_ambiguous'};
const canonical=v=>v===null||typeof v!=='object'?JSON.stringify(v):Array.isArray(v)?'['+v.map(canonical).join(',')+']':
 '{'+Object.keys(v).sort().map(k=>JSON.stringify(k)+':'+canonical(v[k])).join(',')+'}';
const sign=(payload,k)=>({keyId:sha(k.publicKey.export({type:'spki',format:'der'})),payload,
 signature:crypto.sign(null,Buffer.concat([DOMAIN,Buffer.from(canonical(payload))]),k.privateKey).toString('base64')});
function setup(t,{fault=null}={}){
 const root=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'ox-selective-dek-host-')));
 const journalRoot=path.join(root,'journal'),attemptRoot=path.join(root,'attempts');fs.mkdirSync(journalRoot,{mode:0o700});fs.mkdirSync(attemptRoot,{mode:0o700});
 t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
 const localApproval=crypto.generateKeyPairSync('ed25519'),fenceKey=crypto.generateKeyPairSync('ed25519');
 const ring={original:Buffer.from('synthetic-original-raw-wrapped-ring'),compatibility:Buffer.from('synthetic-compatible-raw-wrapped-ring'),active:Buffer.from('synthetic-active-raw-wrapped-ring')};
 const ringDigests=Object.fromEntries(Object.entries(ring).map(([k,v])=>[k,sha(v)]));
 const operationNonce=sha('fixture operation');
 const binding=Object.fromEntries(['intentSha256','backupManifestSha256','packageSha256','originalSha256','compatibilitySha256','activeSha256','sourceSha256','fenceSha256'].map(k=>[k,sha(k)]));
 const target={containerId:'a'.repeat(64),imageId:'sha256:'+'b'.repeat(64),applicationUuid:'fixture-app-15',profileSha256:sha('profile'),
  dbIdentitySha256:sha('isolated native fixture identity'),productionRowId:42,initialSnapshotSha256:sha('snapshot0'),
  initialRawValueSha256:sha('raw0'),initialProductionIsShownOnce:false,mutationSourceSha256:'aaf1bf9412184177a328a7d650ee883b26957b41440703fb57cae29caf5dbfcb'};
 const payload={version:1,mode:'fixture',purpose:'local-attestation-of-authenticated-owner-keyring-config-approval',operationNonce,binding,target,ringDigests,
  selectedPurposes:['messaging','jsonb'],keyIdVersion:'fixture2',fenceId:'fixture-maintenance-fence',
  authenticatedOwnerReplyId:'Sentinel_fixture_owner_reply',authenticatedOwnerReplySha256:sha('fixture approved exact operation'),
  approvalQuestionSha256:sha('fixture exact owner question'),issuedAt:Date.now(),expiresAt:Date.now()+600000};
 const ownerApprovalAttestation=sign(payload,localApproval);
 let fenceCalls=0,mutations=0,version=0,pid=100,writePid,current='original',lastProof,ringInputRef;
 const calls=[];
 function observeFence(request){
  fenceCalls++;
  const facts={request,observedAt:Date.now(),expiresAt:Date.now()+10000,oldFleetStopped:true,noWorkerStarted:true,
   noCompetingDeployment:true,externalWriterFenceVerified:true,noOldWriters:true,routeClosureSha256:sha('route'),
   stoppedFleetSha256:sha('fleet'),backupLeaseSha256:sha('backup lease'),releaseLeaseSha256:sha('release lease'),writerCensusSha256:sha('writers')};
  if(fault==='bad-fence'&&request.step==='before-replace')facts.oldFleetStopped=false;
  if(fault==='old-writer'&&request.step==='immediate-replace')facts.noOldWriters=false;
  if(fault==='fence-replay'&&lastProof)return lastProof;
  lastProof=sign(facts,fenceKey);return lastProof;
 }
 function receipt(){return {snapshot_sha256:sha('snapshot'+version),production_row_id:42,production_raw_value_sha256:sha('raw'+version),
  production_wrapped_value_sha256:ringDigests[current],environment_rows:9,preview_present:true,existing_runtime_only_literal:true,production_is_shown_once:false};}
 function spawn(bin,args,options){
  assert.equal(bin,'/usr/local/bin/docker');assert.deepEqual(args.slice(0,2),['--context','colima']);assert.equal(options.timeout,25000);
  assert.deepEqual(Object.keys(options.env).sort(),['HOME','LANG','LC_ALL','PATH']);calls.push(args[2]);
  if(args[2]==='inspect'){
   assert.equal(args.at(-1),target.containerId);return {status:0,stdout:Buffer.from(target.containerId+' '+(fault==='wrong-image'?'sha256:'+'f'.repeat(64):target.imageId)+' true\n'),stderr:Buffer.alloc(0)};
  }
  assert.deepEqual(args.slice(2,7),['exec','-i',target.containerId,'php','-r']);assert.equal(args.length,8);
  const program=args[7];assert.match(program,/pg_backend_pid\(\)/);assert(!program.includes('synthetic-compat'));
  const replacing=Buffer.isBuffer(options.input);
  if(replacing){
   ringInputRef=options.input;assert(!JSON.stringify(args).includes(options.input.toString()));assert(!JSON.stringify(options.env).includes(options.input.toString()));
   assert.equal(sha(options.input),ringDigests[current==='original'?'compatibility':'active']);
   current=current==='original'?'compatibility':'active';++version;++mutations;writePid=++pid;
   if(fault==='lost-ack')return {status:1,stdout:Buffer.from('discarded private response'),stderr:Buffer.alloc(0)};
   return {status:0,stderr:Buffer.alloc(0),stdout:Buffer.from(JSON.stringify({operation:'replace',backendPid:writePid,dbIdentitySha256:target.dbIdentitySha256,receipt:{
    ...receipt(),production_keyring_verified:true,preview_rows_unchanged:true,unrelated_environment_rows_unchanged:true,
    runtime_restart_verified:false,external_writer_fence_verified:false,owner_authority_verified:false}}))};
  }
  const read=version>0;
  return {status:0,stderr:Buffer.alloc(0),stdout:Buffer.from(JSON.stringify({operation:'inspect',
   backendPid:read&&fault==='same-pid'?writePid:++pid,dbIdentitySha256:read&&fault==='different-db'?sha('other database'):target.dbIdentitySha256,
   receipt:read&&fault==='changed-readback'?{...receipt(),environment_rows:10}:((read&&fault==='changed-show-once')||(!read&&fault==='wrong-initial-show-once'))?{...receipt(),production_is_shown_once:true}:receipt()}))};
 }
 const input={syntheticOnly:true,ownerApprovalAttestation,localApprovalAttestationPublicKey:localApproval.publicKey,
  fencePublicKey:fenceKey.publicKey,observeFence,journalRoot,attemptRoot,spawn};
 const journal=createSelectiveRotationJournal({root:journalRoot,operationNonce,binding});journal.stamp('intent-recorded',binding.intentSha256);t.after(()=>journal.close());
 let host;function open(patch={}){host=testOnly.createSyntheticHostTransport({...input,...patch});t.after(()=>host?.close());return host;}
 function planFor(phase,before){
  const from=phase==='compatibility'?'original':'compatibility',to=phase==='compatibility'?'compatibility':'active';
  const phaseBinding={phase,fenceId:payload.fenceId,packageSha256:binding.packageSha256,
   originalSha256:binding.originalSha256,compatibilitySha256:binding.compatibilitySha256,activeSha256:binding.activeSha256,
   currentSha256:binding[from+'Sha256'],candidateSha256:binding[to+'Sha256'],ringDigests,selectedPurposes:payload.selectedPurposes,keyIdVersion:payload.keyIdVersion};
  const plan={phase,expectedSnapshotSha256:before.receipt.snapshot_sha256,expectedProductionRowId:before.receipt.production_row_id,
   expectedRawValueSha256:before.receipt.production_raw_value_sha256,expectedWrappedValueSha256:ringDigests[from],expectedCandidateSha256:ringDigests[to],
   packageSha256:binding.packageSha256,ownerAuthorityVerified:false,externalWriterFenceVerified:false,mutationAuthorized:false};
  const proof=sha(JSON.stringify({binding:phaseBinding,plan,db:before.dbIdentitySha256,backendPid:before.backendPid}));
  return {phaseBinding,plan,proof,raw:ring[to]};
 }
 return {root,input,payload,localApproval,fenceKey,journal,open,planFor,calls,mutations:()=>mutations,fenceCalls:()=>fenceCalls,
  wiped:()=>ringInputRef?.every(x=>x===0),attempt:phase=>path.join(attemptRoot,operationNonce,phase+'-attempt.json')};
}
test('signed local approval attestation and fresh fence, exact durable journal and one-use native attempts for both phases',t=>{
 const f=setup(t),h=f.open();
 for(const phase of ['compatibility','active']){
  const before=h.inspect(phase),{phaseBinding,plan,proof,raw}=f.planFor(phase,before);
  f.journal.stamp(phase+'-entering',proof);
  const writer=h.replace({phaseBinding,plan},raw);assert(f.wiped());assert(fs.existsSync(f.attempt(phase)));assert.equal(fs.statSync(f.attempt(phase)).mode&0o777,0o600);
  const reader=h.readback(phase);assert.notEqual(writer.backendPid,reader.backendPid);
  const final=h.verifyPersistedSnapshot(phase);assert.notEqual(writer.backendPid,final.backendPid);
  f.journal.stamp(phase+'-verified',sha('isolated verified fixture '+phase));
 }
 assert.equal(f.mutations(),2);assert(f.fenceCalls()>10);
 h.close();assert.throws(()=>f.open(),refused);
});
test('missing journal entering, wrong digest or caller-supplied plan cannot commit',t=>{
 for(const kind of ['missing','wrong-digest','wrong-plan']){
  const f=setup(t),h=f.open(),before=h.inspect('compatibility'),{phaseBinding,plan,proof,raw}=f.planFor('compatibility',before);
  if(kind!=='missing')f.journal.stamp('compatibility-entering',kind==='wrong-digest'?sha('wrong'):proof);
  assert.throws(()=>h.replace({phaseBinding,plan:kind==='wrong-plan'?{...plan,expectedProductionRowId:999}:plan},raw),refused);
  assert.equal(f.mutations(),0);
 }
});
test('invalid approval, same signer or production entry refuse before any subprocess/attempt',t=>{
 const f=setup(t);
 assert.throws(()=>f.open({ownerApprovalAttestation:{...f.input.ownerApprovalAttestation,payload:{...f.payload,authenticatedOwnerReplyId:'different-owner-reply'}}}),refused);
 assert.throws(()=>f.open({fencePublicKey:f.localApproval.publicKey}),refused);
 assert.throws(()=>f.open({ownerApprovalAttestation:sign({...f.payload,mode:'actual'},f.localApproval)}),refused);
 assert.equal(f.calls.length,0);assert.throws(()=>createPrivateCoolifyHostTransport(f.input),refused);
});
for(const fault of ['wrong-image','wrong-initial-show-once','fence-replay','bad-fence','old-writer','lost-ack','same-pid','different-db','changed-readback','changed-show-once'])test('native host refuses or becomes sticky ambiguous: '+fault,t=>{
 const f=setup(t,{fault}),h=f.open();
 if(['wrong-image','wrong-initial-show-once','fence-replay'].includes(fault)){
  assert.throws(()=>h.inspect('compatibility'),refused);assert.equal(f.mutations(),0);return;
 }
 const before=h.inspect('compatibility'),{phaseBinding,plan,proof,raw}=f.planFor('compatibility',before);
 f.journal.stamp('compatibility-entering',proof);
 if(['bad-fence','old-writer','lost-ack'].includes(fault)){
  assert.throws(()=>h.replace({phaseBinding,plan},raw),fault==='bad-fence'?refused:ambiguous);
  assert.equal(f.mutations(),fault==='lost-ack'?1:0);if(fault!=='bad-fence')assert(fs.existsSync(f.attempt('compatibility')));
 }else{
  h.replace({phaseBinding,plan},raw);
  assert.throws(()=>h.readback('compatibility'),ambiguous);assert.equal(f.mutations(),1);
 }
 assert.throws(()=>h.replace({phaseBinding,plan},raw),refused);assert.throws(()=>h.inspect('active'),refused);
 h.close();assert.throws(()=>f.open(),refused);
});
function fixturePolicy(f){
 const observerPath=path.join(f.root,'fixture-observer.cjs'),signerPath=path.join(f.root,'fixture-fence-private.pem');
 // Disposable synthetic key, fixture process only. No real owner/fence keys.
 fs.writeFileSync(signerPath,f.fenceKey.privateKey.export({type:'pkcs8',format:'pem'}),{mode:0o600,flag:'wx'});
 const source=`'use strict';const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
 const canon=v=>v===null||typeof v!=='object'?JSON.stringify(v):Array.isArray(v)?'['+v.map(canon).join(',')+']':
 '{'+Object.keys(v).sort().map(k=>JSON.stringify(k)+':'+canon(v[k])).join(',')+'}';
 const request=JSON.parse(fs.readFileSync(0,'utf8'));if(request.mode!=='fixture')process.exit(1);
 const sha=v=>crypto.createHash('sha256').update(v).digest('hex');
 const key=crypto.createPrivateKey(fs.readFileSync(path.join(__dirname,'fixture-fence-private.pem')));
 const payload={request,observedAt:Date.now(),expiresAt:Date.now()+10000,oldFleetStopped:true,noWorkerStarted:true,noCompetingDeployment:true,
 externalWriterFenceVerified:true,noOldWriters:true,routeClosureSha256:sha('synthetic route'),stoppedFleetSha256:sha('synthetic fleet'),
 backupLeaseSha256:sha('synthetic backup lease'),releaseLeaseSha256:sha('synthetic release lease'),writerCensusSha256:sha('synthetic writers')};
 const signature=crypto.sign(null,Buffer.concat([Buffer.from('OxSteed selective DEK private host receipt v1\\0'),Buffer.from(canon(payload))]),key).toString('base64');
 process.stdout.write(JSON.stringify({keyId:sha(crypto.createPublicKey(key).export({type:'spki',format:'der'})),payload,signature}));`;
 fs.writeFileSync(observerPath,source,{mode:0o600,flag:'wx'});
 const {issuedAt,expiresAt,...ownerExpectation}=f.payload;
 const policy={version:1,mode:'fixture',ownerExpectation,
  localApprovalAttestationPublicKeyDer:f.localApproval.publicKey.export({type:'spki',format:'der'}).toString('base64'),
  fenceAttestationPublicKeyDer:f.fenceKey.publicKey.export({type:'spki',format:'der'}).toString('base64'),
  journalRoot:f.input.journalRoot,attemptRoot:f.input.attemptRoot,observerPath,observerSourceSha256:sha(source),
  nodeExecutablePath:fs.realpathSync(process.execPath),nodeExecutableSha256:sha('fixture-only node identity'),dockerExecutableSha256:sha('fixture-only docker identity')};
 const policyPath=path.join(f.root,'fixture-policy.json');
 function write(value=policy){const bytes=Buffer.from(JSON.stringify(value)+'\n');fs.writeFileSync(policyPath,bytes,{mode:0o600});return sha(bytes);}
 const policySha256=write();
 let observerCalls=0;
 const observeSpawn=(bin,args,options)=>{
  observerCalls++;assert.equal(bin,policy.nodeExecutablePath);assert.equal(args[0],'-e');assert.equal(args.length,2);
  assert(!args[1].includes('BEGIN PRIVATE KEY'));assert(!JSON.stringify(options.env).includes('PRIVATE KEY'));
  assert.equal(options.stdio.length,4);assert(Number.isSafeInteger(options.stdio[3]));assert.equal(JSON.parse(options.input.toString()).mode,'fixture');
  return spawnSync(bin,args,options);
 };
 const input={syntheticOnly:true,policyPath,policySha256,ownerApprovalAttestation:f.input.ownerApprovalAttestation,observeSpawn,nativeSpawn:f.input.spawn};
 return {policy,policyPath,observerPath,input,write,observerCalls:()=>observerCalls};
}
test('distinct private fixture policy pins exact approval and runs real isolated challenged observer via descriptor, fixed native runner only',t=>{
 const f=setup(t),p=fixturePolicy(f),h=testOnly.createInstalledFixtureHostTransport(p.input);t.after(()=>h.close());
 for(const phase of ['compatibility','active']){
  const before=h.inspect(phase),{phaseBinding,plan,proof,raw}=f.planFor(phase,before);
  f.journal.stamp(phase+'-entering',proof);const writer=h.replace({phaseBinding,plan},raw),reader=h.readback(phase);
  assert.notEqual(writer.backendPid,reader.backendPid);h.verifyPersistedSnapshot(phase);f.journal.stamp(phase+'-verified',sha('synthetic isolated probe '+phase));
 }
 assert(f.mutations()===2&&p.observerCalls()>10);
 h.close();assert.throws(()=>testOnly.createInstalledFixtureHostTransport(p.input),refused);
});
test('untrusted policy digest, modified owner expectation, source replacement and insecure policy refuse before native command',t=>{
 for(const fault of ['digest','expectation','observer','permission','wrong-mode','duplicate-json']){
  const f=setup(t),p=fixturePolicy(f);let input={...p.input};
  if(fault==='digest')input.policySha256=sha('wrong');
  if(fault==='expectation')input.policySha256=p.write({...p.policy,ownerExpectation:{...p.policy.ownerExpectation,authenticatedOwnerReplyId:'Sentinel_different_fixture_reply'}});
  if(fault==='observer')fs.appendFileSync(p.observerPath,'\n// changed');
  if(fault==='permission')fs.chmodSync(p.policyPath,0o644);
  if(fault==='wrong-mode')input.policySha256=p.write({...p.policy,mode:'unrecognized'});
  if(fault==='duplicate-json'){const raw=fs.readFileSync(p.policyPath,'utf8').replace('"version":1,','"version":1,"version":1,');fs.writeFileSync(p.policyPath,raw);input.policySha256=sha(raw);}
  assert.throws(()=>testOnly.createInstalledFixtureHostTransport(input),refused);assert.equal(f.calls.length,0);assert.equal(p.observerCalls(),0);
 }
});
test('pinned policy and observer reverified at every challenge and default actual entry refuses before any caller getter',t=>{
 for(const changed of ['observer','policy']){
  const f=setup(t),p=fixturePolicy(f),h=testOnly.createInstalledFixtureHostTransport(p.input);t.after(()=>h.close());
  assert.equal(p.observerCalls(),1);if(changed==='observer')fs.appendFileSync(p.observerPath,'\n// changed after open');else fs.appendFileSync(p.policyPath,' ');
  assert.throws(()=>h.inspect('compatibility'),refused);assert.equal(f.calls.length,0);assert.equal(p.observerCalls(),1);
 }
 let accessed=false;const poison={get ownerApprovalAttestation(){accessed=true;throw Error('untrusted getter');}};
 assert.throws(()=>createPrivateCoolifyHostTransport(poison),refused);assert.equal(accessed,false);
});
