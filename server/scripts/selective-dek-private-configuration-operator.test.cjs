'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),crypto=require('node:crypto');
const {spawnSync}=require('node:child_process');
const ring=require('../utils/encryptionKeyring');
const {executeOwnerAdapter}=require('./selectiveDekRotationOwnerAdapter.cjs');
const {runPrivateConfigurationPhases,reconstructFencedRawConfig,testOnly}=require('./selectiveDekPrivateConfigurationOperator.cjs');
const {testOnly:hostFixture}=require('./selectiveDekCoolifyPrivateHostTransport.cjs');
const {createSelectiveRotationJournal,isOpenSelectiveRotationJournal}=require('./selectiveDekRotationJournal.cjs');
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
const canonical=v=>v===null||typeof v!=='object'?JSON.stringify(v):Array.isArray(v)?'['+v.map(canonical).join(',')+']':
 '{'+Object.keys(v).sort().map(k=>JSON.stringify(k)+':'+canonical(v[k])).join(',')+'}';
const DOMAIN=Buffer.from('OxSteed selective DEK private host receipt v1\0'),sha=SHA;
const sign=(payload,k)=>({keyId:sha(k.publicKey.export({type:'spki',format:'der'})),payload,
 signature:crypto.sign(null,Buffer.concat([DOMAIN,Buffer.from(canonical(payload))]),k.privateKey).toString('base64')});
const REF={code:'selective_dek_private_operator_refused'},RECON={code:'selective_dek_private_operator_reconciliation_required'};
function fixture(t,{fault=null}={}){
 const f=setup(t),p=prep(f),ownerVerifyArgs=verifyArgs(f,p);
 const journalRoot=path.join(f.dir,'journal'),attemptRoot=path.join(f.dir,'attempts');fs.mkdirSync(journalRoot,{mode:0o700});fs.mkdirSync(attemptRoot,{mode:0o700});
 const operationNonce=sha('synthetic operator nonce'),fenceId='synthetic-operator-fence';
 const binding={intentSha256:sha('intent'),backupManifestSha256:sha('backup'),packageSha256:p.receipt.packageSha256,originalSha256:p.receipt.currentSha256,
  compatibilitySha256:p.receipt.compatibilitySha256,activeSha256:p.receipt.activeSha256,sourceSha256:sha('source'),fenceSha256:sha('fence')};
 const target={containerId:'1'.repeat(64),imageId:'sha256:'+'2'.repeat(64),applicationUuid:'fixture-app-15',profileSha256:sha('profile'),
  dbIdentitySha256:sha('fixture-db-id'),productionRowId:42,initialSnapshotSha256:sha('snapshot0'),initialRawValueSha256:sha('raw0'),
  initialProductionIsShownOnce:false,mutationSourceSha256:'aaf1bf9412184177a328a7d650ee883b26957b41440703fb57cae29caf5dbfcb'};
 const ownerKey=crypto.generateKeyPairSync('ed25519'),fenceKey=crypto.generateKeyPairSync('ed25519');
 const payload={version:1,mode:'fixture',purpose:'local-attestation-of-authenticated-owner-keyring-config-approval',operationNonce,binding,target,
  ringDigests:p.receipt.ringDigests,selectedPurposes:p.receipt.selectedPurposes,keyIdVersion:p.receipt.keyIdVersion,fenceId,
  authenticatedOwnerReplyId:'Sentinel_fixture_operator_reply',authenticatedOwnerReplySha256:sha('fixture owner reply'),approvalQuestionSha256:sha('fixture question'),
  issuedAt:Date.now(),expiresAt:Date.now()+600000};
 let actualRing=Buffer.from(getRing(f.raw)),version=0,pid=100,writePid,mutations=0,probeCopies=[],steps=[],probeDone=false;
 t.after(()=>actualRing.fill(0));
 function receipt(){return {snapshot_sha256:sha('snapshot'+version),production_row_id:42,production_raw_value_sha256:sha('raw'+version),
  production_wrapped_value_sha256:sha(actualRing),environment_rows:7,preview_present:true,existing_runtime_only_literal:true,production_is_shown_once:false};}
 function observeFence(request){
  steps.push(request.step);const facts={request,observedAt:Date.now(),expiresAt:Date.now()+10000,oldFleetStopped:true,noWorkerStarted:true,
   noCompetingDeployment:true,externalWriterFenceVerified:true,noOldWriters:true,routeClosureSha256:sha('route'),stoppedFleetSha256:sha('fleet'),
   backupLeaseSha256:sha('backup lease'),releaseLeaseSha256:sha('release lease'),writerCensusSha256:sha('writers')};
  return sign(facts,fenceKey);
 }
 function spawn(bin,a,o){
  if(a[2]==='inspect')return {status:0,stdout:Buffer.from(target.containerId+' '+target.imageId+' true\n'),stderr:Buffer.alloc(0)};
  assert.deepEqual(a.slice(2,7),['exec','-i',target.containerId,'php','-r']);
  if(Buffer.isBuffer(o.input)){
   assert(!a.join(' ').includes(o.input.toString()));assert(!JSON.stringify(o.env).includes(o.input.toString()));
   actualRing.fill(0);actualRing=Buffer.from(o.input);version++;mutations++;writePid=++pid;
   if(fault==='lost-ack')return {status:1,stdout:Buffer.alloc(0),stderr:Buffer.alloc(0)};
   return {status:0,stderr:Buffer.alloc(0),stdout:Buffer.from(JSON.stringify({operation:'replace',backendPid:writePid,dbIdentitySha256:target.dbIdentitySha256,receipt:{
    ...receipt(),production_keyring_verified:true,preview_rows_unchanged:true,unrelated_environment_rows_unchanged:true,runtime_restart_verified:false,
    external_writer_fence_verified:false,owner_authority_verified:false}}))};
  }
  return {status:0,stderr:Buffer.alloc(0),stdout:Buffer.from(JSON.stringify({operation:'inspect',backendPid:++pid,dbIdentitySha256:target.dbIdentitySha256,receipt:fault==='unrelated-after-probe'&&probeDone?{...receipt(),snapshot_sha256:sha('changed unrelated snapshot')}:receipt()}))};
 }
 const transport=hostFixture.createSyntheticHostTransport({syntheticOnly:true,ownerApprovalAttestation:sign(payload,ownerKey),
  localApprovalAttestationPublicKey:ownerKey.publicKey,fencePublicKey:fenceKey.publicKey,observeFence,journalRoot,attemptRoot,spawn});
 const journalSpec={root:journalRoot,operationNonce,binding},journal=createSelectiveRotationJournal(journalSpec);t.after(()=>journal.close());t.after(()=>transport.close());
 const helper={readFencedCurrent(scope,step){
  if(fault==='reader-drift'&&step==='after-native-write')return Buffer.from('synthetic wrong full config');
  return reconstructFencedRawConfig({authenticatedOriginalBytes:f.raw,expectedOriginalSha256:p.receipt.currentSha256,
   actualPersistedRingBytes:actualRing,expectedCurrentSha256:scope.currentSha256});
 },verifyIsolatedCandidate(scope,candidate){
  probeCopies.push(candidate);assert.equal(sha(candidate),scope.runtimeConfigSha256);probeDone=true;
  assert.equal(scope.productionIsShownOnce,false);return {...scope,challenge:fault==='probe-nonce'?sha('wrong challenge'):scope.challenge,
   mode:'fixture',syntheticOnly:true,isolatedCryptoProbeVerified:fault!=='probe-false',encryptedRecoveryVerified:true,noNetworkIsolationVerified:true,
   oldFleetStopped:true,noWorkerStarted:true,noCompetingWriters:true,productionRestartVerified:fault==='prod-restart',receiptIntegrityVerified:true,
   probeReceiptSha256:sha('synthetic-probe'),encryptedRecoveryEvidenceSha256:sha('synthetic-recovery'),isolationEvidenceSha256:sha('synthetic-isolation'),observedAt:Date.now()};
 }};
 const input={syntheticOnly:true,transport,helper,ownerVerifyArgs,journal};
 return {input,journal,journalSpec,steps,mutations:()=>mutations,p,probeWiped:()=>probeCopies.every(b=>b.every(x=>x===0)),
  states:()=>fs.readdirSync(path.join(journalRoot,operationNonce)).sort().map(name=>JSON.parse(fs.readFileSync(path.join(journalRoot,operationNonce,name))).state)};
}
test('actual age one-use handoff, signed fixture host transport, journal and isolated proof compose both exact configuration phases',t=>{
 const f=fixture(t),r=testOnly.runInstalledFixture(f.input);
 assert.equal(f.mutations(),2);assert.equal(r.mode,'fixture');assert.equal(r.rotationComplete,false);assert.equal(r.productionRestartVerified,false);
 assert.equal(r.phases[1].configurationSha256,f.p.receipt.activeSha256);assert(f.probeWiped());
 assert.deepEqual(f.states(),['intent-recorded','compatibility-entering','compatibility-verified','active-entering','active-verified']);
 assert(f.steps.includes('handoff-issue')&&f.steps.includes('handoff-after-isolated-candidate-proof-readback'));
 assert(r.phases.every(x=>x.writerBackendPid!==x.readerBackendPid&&!x.workerAdmissionVerified));
 // Same actual in-process journal remains open for the separate later
 // ciphertext/recovery steps; never reopen the operation or return its handle.
 assert(isOpenSelectiveRotationJournal(f.journal,f.journalSpec,'active-verified'));
 assert(!JSON.stringify(r).includes('synthetic-original-raw')&&!('journal' in r));
});
for(const fault of ['lost-ack','probe-nonce','probe-false','prod-restart','reader-drift','unrelated-after-probe'])test('composed operator sticky uncertainty after '+fault,t=>{
 const f=fixture(t,{fault});assert.throws(()=>testOnly.runInstalledFixture(f.input),RECON);assert.equal(f.mutations(),1);assert(f.probeWiped());
 assert.deepEqual(f.states(),['intent-recorded','compatibility-entering','reconciliation-required']);
 assert.throws(()=>testOnly.runInstalledFixture(f.input),REF);assert.equal(f.mutations(),1);
});
test('forged/copied journal and uninstalled actual entry cannot enter configuration mutation',t=>{
 const f=fixture(t);
 assert.throws(()=>testOnly.runInstalledFixture({...f.input,journal:{...f.journal}}),REF);assert.equal(f.mutations(),0);
 let touched=false;assert.throws(()=>runPrivateConfigurationPhases({get ownerApprovalAttestation(){touched=true;throw Error('bad');}}),REF);assert.equal(touched,false);
});
test('private full-config reconstruction preserves exact unrelated bytes, trailing-line grammar and rejects expected-value substitution',()=>{
 const original=Buffer.from('OTHER= a=b  \nOXSTEED_DEK_KEYRING=old\nEMPTY=\n');
 const ring=Buffer.from('new'),expected=Buffer.from('OTHER= a=b  \nOXSTEED_DEK_KEYRING=new\nEMPTY=\n');
 const input={authenticatedOriginalBytes:original,expectedOriginalSha256:sha(original),actualPersistedRingBytes:ring,expectedCurrentSha256:sha(expected)};
 const out=reconstructFencedRawConfig(input);assert(out.equals(expected));out.fill(0);
 assert.throws(()=>reconstructFencedRawConfig({...input,actualPersistedRingBytes:Buffer.from('wrong')}),REF);
 assert.throws(()=>reconstructFencedRawConfig({...input,actualPersistedRingBytes:Buffer.from('new\nOTHER=bad')}),REF);
 const duplicate=Buffer.concat([original,Buffer.from('OXSTEED_DEK_KEYRING=duplicate')]);
 assert.throws(()=>reconstructFencedRawConfig({...input,authenticatedOriginalBytes:duplicate,expectedOriginalSha256:sha(duplicate)}),REF);
});
