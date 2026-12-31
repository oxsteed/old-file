'use strict';
// Explicit private installation only. Source/default build has no trusted
// helper path or digest and refuses without reading input. The actual host
// transport has its own separate pinned owner/fence policy and real runner.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),Module=require('node:module');
const {createPrivateCoolifyHostTransport,createPrivateActiveOnlyHostTransport}=require('./selectiveDekCoolifyPrivateHostTransport.cjs');
const {createSelectiveDekOwnerHandoff,executeOwnerAdapter}=require('./selectiveDekRotationOwnerAdapter.cjs');
const {isOpenSelectiveRotationJournal}=require('./selectiveDekRotationJournal.cjs');
const {verifyTransitionMetadata,verifyMutationReceipt}=require('./selectiveDekCoolifyOwnerBridge.cjs');
const INSTALLED_HELPER_PATH = null;
const INSTALLED_HELPER_SHA256 = null;
const HEX=/^[a-f0-9]{64}$/,MAX=1024*1024,FIELD=Buffer.from('OXSTEED_DEK_KEYRING='),C=fs.constants;
const PRE=['snapshot_sha256','production_row_id','production_raw_value_sha256','production_wrapped_value_sha256','environment_rows',
 'preview_present','existing_runtime_only_literal','production_is_shown_once'];
const BIND=['intentSha256','backupManifestSha256','packageSha256','originalSha256','compatibilitySha256','activeSha256','sourceSha256','fenceSha256'];
const PROBE=['phase','packageSha256','runtimeConfigSha256','snapshotSha256','operationNonce','intentSha256','backupManifestSha256','sourceSha256',
 'fenceSha256','dbIdentitySha256','productionRowId','productionIsShownOnce','ownerProofSha256','challenge'];
const sha=b=>crypto.createHash('sha256').update(b).digest('hex');
const zero=b=>{if(Buffer.isBuffer(b))b.fill(0);};
function fail(reason='refused'){return Object.assign(Error('Private selective DEK configuration operator refused'),{code:'selective_dek_private_operator_'+reason});}
function check(v){if(!v)throw fail();}
function exact(o,keys){check(o&&[Object.prototype,null].includes(Object.getPrototypeOf(o))&&Reflect.ownKeys(o).length===keys.length&&keys.every(k=>{
 const d=Object.getOwnPropertyDescriptor(o,k);return d?.enumerable&&Object.hasOwn(d,'value');
}));}
function digest(v){check(typeof v==='string'&&HEX.test(v));return v;}
function assignment(bytes){
 check(Buffer.isBuffer(bytes)&&bytes.length>0&&bytes.length<=2*MAX&&!bytes.includes(0)&&!bytes.includes(13));
 let ring;
 try{
  for(let i=0;i<bytes.length;){const j=bytes.indexOf(10,i),end=j<0?bytes.length:j,line=bytes.subarray(i,end);
   if(line.subarray(0,FIELD.length).equals(FIELD)){check(!ring&&line.length>FIELD.length&&line.length-FIELD.length<=MAX);ring=Buffer.from(line.subarray(FIELD.length));}
   i=end+1;}
  check(ring);new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(ring);return ring;
 }catch(_){zero(ring);throw fail();}
}
// Private reader utility: the caller first authenticates the sealed
// original bytes and independently observes the actual current persisted
// row/complete raw snapshot (not the expected candidate). This function
// changes exactly that one assignment in memory, rejects any ambiguous
// dotenv grammar and wrong resulting digest. Caller must wipe all buffers.
function reconstructFencedRawConfig({authenticatedOriginalBytes,expectedOriginalSha256,actualPersistedRingBytes,expectedCurrentSha256}={}){
 let output,ok=false;
 try{
  digest(expectedOriginalSha256);digest(expectedCurrentSha256);
  const old=authenticatedOriginalBytes,ring=actualPersistedRingBytes;
  check(Buffer.isBuffer(old)&&old.length>0&&old.length<=2*MAX&&sha(old)===expectedOriginalSha256&&!old.includes(0)&&!old.includes(13));
  check(Buffer.isBuffer(ring)&&ring.length>0&&ring.length<=MAX&&!ring.includes(0)&&!ring.includes(13)&&!ring.includes(10));
  const decoder=new TextDecoder('utf-8',{fatal:true,ignoreBOM:true});decoder.decode(ring);
  const parts=[],names=new Set();let found=false;
  for(let i=0;i<old.length;){
   const j=old.indexOf(10,i),end=j<0?old.length:j,line=old.subarray(i,end),eq=line.indexOf(61);
   check(eq>0);const name=decoder.decode(line.subarray(0,eq));decoder.decode(line.subarray(eq+1));
   check(/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)&&!names.has(name));names.add(name);
   if(name==='OXSTEED_DEK_KEYRING'){check(!found&&line.length>FIELD.length);found=true;parts.push(FIELD,ring);}
   else parts.push(line);
   if(j>=0)parts.push(old.subarray(j,j+1));i=end+1;
  }
  check(found);output=Buffer.concat(parts);check(output.length<=2*MAX&&sha(output)===expectedCurrentSha256);ok=true;return output;
 }catch(_){throw fail();}finally{if(!ok)zero(output);}
}
function sameStat(a,b){return ['ino','dev','uid','nlink','size','mtimeMs','ctimeMs','mode'].every(k=>a[k]===b[k]);}
function pinnedHelperSource(file,hash){
 digest(hash);check(typeof file==='string'&&path.isAbsolute(file)&&path.normalize(file)===file);
 const dir=path.dirname(file);check(fs.realpathSync(dir)===dir);
 const d=fs.lstatSync(dir);check(d.isDirectory()&&d.uid===process.getuid()&&(d.mode&0o7777)===0o700);
 const fd=fs.openSync(file,C.O_RDONLY|C.O_NOFOLLOW|C.O_NONBLOCK);let bytes,ok=false;
 try{
  const st=fs.fstatSync(fd);check(st.isFile()&&st.uid===process.getuid()&&st.nlink===1&&[0o400,0o600].includes(st.mode&0o7777)&&
   st.size>0&&st.size<=1024*1024&&sameStat(st,fs.lstatSync(file)));
  bytes=fs.readFileSync(fd);const currentDir=fs.lstatSync(dir);
  check(sha(bytes)===hash&&bytes.length===st.size&&sameStat(st,fs.fstatSync(fd))&&sameStat(st,fs.lstatSync(file))&&
   currentDir.ino===d.ino&&currentDir.dev===d.dev&&fs.realpathSync(dir)===dir);
  ok=true;return bytes;
 }finally{if(!ok)zero(bytes);fs.closeSync(fd);}
}
function loadPrivateHelper(file,hash){
 let bytes;
 try{
  bytes=pinnedHelperSource(file,hash);const m=new Module(file,module);m.filename=file;m.paths=Module._nodeModulePaths(path.dirname(file));
  // This is independently reviewed private standalone source, not a caller
  // module or downloaded instruction. Never embed secret values in source.
  m._compile(bytes.toString('utf8'),file);exact(m.exports,['readFencedCurrent','verifyIsolatedCandidate']);
  check(typeof m.exports.readFencedCurrent==='function'&&typeof m.exports.verifyIsolatedCandidate==='function');
  const read=m.exports.readFencedCurrent,probe=m.exports.verifyIsolatedCandidate;
  function stillPinned(){let b;try{b=pinnedHelperSource(file,hash);}finally{zero(b);}}
  return Object.freeze({readFencedCurrent(scope,step){stillPinned();return read(scope,step);},
   verifyIsolatedCandidate(scope,privateCandidate){stillPinned();return probe(scope,privateCandidate);}});
 }finally{zero(bytes);}
}
function nativeResult(r,kind,meta){
 exact(r,['operation','backendPid','dbIdentitySha256','receipt']);
 check(r.operation===kind&&Number.isSafeInteger(r.backendPid)&&r.backendPid>0&&r.dbIdentitySha256===meta.target.dbIdentitySha256&&
  r.receipt.production_row_id===meta.target.productionRowId&&r.receipt.production_is_shown_once===meta.target.initialProductionIsShownOnce);
 return r;
}
function readbackMatches(write,readback){
 exact(readback.receipt,PRE);
 check(write.backendPid!==readback.backendPid&&write.dbIdentitySha256===readback.dbIdentitySha256&&PRE.every(k=>write.receipt[k]===readback.receipt[k]));
}
function proofCheck(r,expected,mode){
 exact(r,[...PROBE,'mode','syntheticOnly','isolatedCryptoProbeVerified','encryptedRecoveryVerified','noNetworkIsolationVerified',
  'oldFleetStopped','noWorkerStarted','noCompetingWriters','productionRestartVerified','receiptIntegrityVerified',
  'probeReceiptSha256','encryptedRecoveryEvidenceSha256','isolationEvidenceSha256','observedAt']);
 check(PROBE.every(k=>r[k]===expected[k])&&r.mode===mode&&r.syntheticOnly===(mode==='fixture')&&
  r.isolatedCryptoProbeVerified===true&&r.encryptedRecoveryVerified===true&&r.noNetworkIsolationVerified===true&&
  r.oldFleetStopped===true&&r.noWorkerStarted===true&&r.noCompetingWriters===true&&r.productionRestartVerified===false&&r.receiptIntegrityVerified===true);
 for(const k of ['probeReceiptSha256','encryptedRecoveryEvidenceSha256','isolationEvidenceSha256'])digest(r[k]);
 check(Number.isSafeInteger(r.observedAt)&&r.observedAt<=Date.now()&&Date.now()-r.observedAt<=30000);
}
function canonical(v){if(v===null||typeof v!=='object')return JSON.stringify(v);if(Array.isArray(v))return '['+v.map(canonical).join(',')+']';return '{'+Object.keys(v).sort().map(k=>JSON.stringify(k)+':'+canonical(v[k])).join(',')+'}';}
function runCore({mode,transport,helper,ownerVerifyArgs:args,journal,activeOnly=false}){
 check(['actual','fixture'].includes(mode));check(Array.isArray(args)&&args.every(x=>typeof x==='string'));
 const ownerVerifyArgs=Object.freeze([...args]),meta=transport.operationMetadata();
 exact(meta,['mode','operationNonce','binding','target','ringDigests','selectedPurposes','keyIdVersion','fenceId','journalRoot','ownerProofSha256',...(activeOnly?['reconciliation']:[])]);
 check(meta.mode===mode);digest(meta.operationNonce);digest(meta.ownerProofSha256);exact(meta.binding,BIND);for(const k of BIND)digest(meta.binding[k]);
 check(isOpenSelectiveRotationJournal(journal,{root:meta.journalRoot,operationNonce:meta.operationNonce,binding:meta.binding},'new',activeOnly));
 const verified=executeOwnerAdapter(ownerVerifyArgs);
 check(verified.authenticatedPackageVerified===true&&verified.productionAuthorized===false&&verified.packageSha256===meta.binding.packageSha256&&
  verified.currentSha256===meta.binding.originalSha256&&verified.compatibilitySha256===meta.binding.compatibilitySha256&&verified.activeSha256===meta.binding.activeSha256&&
  ['original','compatibility','active'].every(k=>verified.ringDigests[k]===meta.ringDigests[k])&&
  JSON.stringify(verified.selectedPurposes)===JSON.stringify(meta.selectedPurposes)&&verified.keyIdVersion===meta.keyIdVersion);
 const scope=b=>Object.freeze({...b,operationNonce:meta.operationNonce,intentSha256:meta.binding.intentSha256,
  backupManifestSha256:meta.binding.backupManifestSha256,sourceSha256:meta.binding.sourceSha256,fenceSha256:meta.binding.fenceSha256});
 const fenced=(b,step)=>transport.assertPhaseFence(scope(b),step);
 const readFenced=(b,step)=>{
  const s=scope(b);let observed,ok=false;
  try{
   // The age handoff itself challenges immediately before/after issue
   // and consume reads; do not duplicate those expensive physical probes.
   const handoffRead=['issue','consume'].includes(step);
   if(!handoffRead)check(transport.assertPhaseFence(s,step)===true);
   observed=helper.readFencedCurrent(s,step);
   check(Buffer.isBuffer(observed)&&observed.length>0&&observed.length<=2*MAX&&sha(observed)===s.currentSha256);
   if(!handoffRead)check(transport.assertPhaseFence(s,step)===true);ok=true;return observed;
  }finally{if(!ok)zero(observed);}
 };
 const gate=createSelectiveDekOwnerHandoff({verifyFence:fenced,readFencedCurrent:readFenced});
 let state='new';
 function stamp(s,d){journal.stamp(s,d);state=s;}
 try{
  stamp(activeOnly?'reconciliation-intent-recorded':'intent-recorded',activeOnly?sha(canonical({intentSha256:meta.binding.intentSha256,reconciliation:meta.reconciliation})):meta.binding.intentSha256);const phases=[];
  for(const [phase,current,candidate] of [...(activeOnly?[]:[['compatibility',verified.currentSha256,verified.compatibilitySha256]]),['active',verified.compatibilitySha256,verified.activeSha256]]){
   const capability=gate.issue(ownerVerifyArgs,{phase,expectedObservedCurrentSha256:current,fenceId:meta.fenceId});
   let evidence;
   const handoff=gate.consume(ownerVerifyArgs,capability,row=>{
    const {currentBytes,candidateBytes,...binding}=row;let from,to,observed,privateCandidate;
    try{
     check(binding.phase===phase&&binding.packageSha256===verified.packageSha256&&binding.currentSha256===current&&binding.candidateSha256===candidate);
     check(fenced(binding,'before-native-inspect')===true);
     from=assignment(currentBytes);to=assignment(candidateBytes);
     const before=nativeResult(transport.inspect(phase),'inspect',meta);
     if(phase==='compatibility'||activeOnly)check(before.receipt.snapshot_sha256===meta.target.initialSnapshotSha256&&before.receipt.production_raw_value_sha256===meta.target.initialRawValueSha256);
     const plan=verifyTransitionMetadata({phase,ringDigests:binding.ringDigests,before:before.receipt,expectedPackageSha256:meta.binding.packageSha256,
      actualPackageSha256:binding.packageSha256,currentRingBytes:from,candidateRingBytes:to});
     check(fenced(binding,'before-native-mutation')===true);
     stamp(phase+'-entering',sha(JSON.stringify({binding,plan,db:before.dbIdentitySha256,backendPid:before.backendPid})));
     const write=nativeResult(transport.replace({phaseBinding:binding,plan},to),'replace',meta);
     const consistency=verifyMutationReceipt({before:before.receipt,after:write.receipt,plan});
     const readback=nativeResult(transport.readback(phase),'inspect',meta);readbackMatches(write,readback);
     check(fenced(binding,'after-native-readback')===true);
     observed=readFenced({...binding,currentSha256:candidate},'after-native-write');check(observed.equals(candidateBytes));zero(observed);observed=null;
     const probeScope=Object.freeze({phase,packageSha256:verified.packageSha256,runtimeConfigSha256:candidate,snapshotSha256:consistency.snapshotSha256,
      operationNonce:meta.operationNonce,intentSha256:meta.binding.intentSha256,backupManifestSha256:meta.binding.backupManifestSha256,
      sourceSha256:meta.binding.sourceSha256,fenceSha256:meta.binding.fenceSha256,dbIdentitySha256:write.dbIdentitySha256,
      productionRowId:meta.target.productionRowId,productionIsShownOnce:meta.target.initialProductionIsShownOnce,ownerProofSha256:meta.ownerProofSha256,
      challenge:crypto.randomBytes(32).toString('hex')});
     privateCandidate=Buffer.from(candidateBytes);
     const started=Date.now(),proof=helper.verifyIsolatedCandidate(probeScope,privateCandidate);
     check(Buffer.isBuffer(privateCandidate)&&privateCandidate.equals(candidateBytes));proofCheck(proof,probeScope,mode);check(proof.observedAt>=started);
     zero(privateCandidate);privateCandidate=null;
     check(fenced(binding,'after-isolated-candidate-proof')===true);
     observed=readFenced({...binding,currentSha256:candidate},'after-isolated-candidate-proof-readback');check(observed.equals(candidateBytes));
     const finalRead=nativeResult(transport.verifyPersistedSnapshot(phase),'inspect',meta);readbackMatches(write,finalRead);
     evidence=Object.freeze({phase,packageSha256:verified.packageSha256,configurationSha256:candidate,snapshotSha256:consistency.snapshotSha256,
      writerBackendPid:write.backendPid,readerBackendPid:readback.backendPid,finalSnapshotBackendPid:finalRead.backendPid,dbIdentitySha256:write.dbIdentitySha256,productionRowId:meta.target.productionRowId,
      productionIsShownOnce:meta.target.initialProductionIsShownOnce,probeReceiptSha256:proof.probeReceiptSha256,
      encryptedRecoveryEvidenceSha256:proof.encryptedRecoveryEvidenceSha256,isolationEvidenceSha256:proof.isolationEvidenceSha256,
      mode,syntheticOnly:mode==='fixture',productionRestartVerified:false,workerAdmissionVerified:false});
    }finally{zero(from);zero(to);zero(observed);zero(privateCandidate);}
   });
   check(evidence&&handoff.authenticatedCandidateVerified===true&&handoff.oneUseReceiptConsumed===true&&handoff.phase===phase&&
    handoff.packageSha256===verified.packageSha256&&handoff.currentSha256===current&&handoff.candidateSha256===candidate&&handoff.productionAuthorized===false);
   stamp(phase+'-verified',sha(JSON.stringify(evidence)));phases.push(evidence);
  }
  check(isOpenSelectiveRotationJournal(journal,{root:meta.journalRoot,operationNonce:meta.operationNonce,binding:meta.binding},'active-verified',activeOnly));
  // Root retains the same in-process journal handle (not returned/exported)
  // for later separately verified ciphertext and final backup phases.
  return Object.freeze({mode,syntheticOnly:mode==='fixture',operationNonce:meta.operationNonce,phases:Object.freeze(phases),
   journalState:'active-verified',configurationPhasesVerified:!activeOnly,...(activeOnly?{activeOnlyReconciliationVerified:true}:{}),productionRestartVerified:false,workerAdmissionVerified:false,rotationComplete:false});
 }catch(_){
  try{
   if(['intent-recorded','reconciliation-intent-recorded'].includes(state))stamp('aborted-before-mutation',sha('configuration-pre-mutation-refusal'));
   else if(['compatibility-entering','compatibility-verified','active-entering','active-verified'].includes(state))
    stamp('reconciliation-required',sha('configuration-requires-reconciliation'));
  }catch(_){}
  throw fail(state==='new'||state==='aborted-before-mutation'?'refused':'reconciliation_required');
 }
}
// Both this private helper source pin and the separate private host transport
// policy must be installed after actual scoped owner approval. No fixture
// path, injected transport, helper callback, mode or trust flags accepted.
function runPrivateOperator(input,activeOnly){
 let transport;
 try{
  check(typeof INSTALLED_HELPER_PATH==='string'&&typeof INSTALLED_HELPER_SHA256==='string');digest(INSTALLED_HELPER_SHA256);
  exact(input,['ownerApprovalAttestation','ownerVerifyArgs','journal']);
  const helper=loadPrivateHelper(INSTALLED_HELPER_PATH,INSTALLED_HELPER_SHA256);
  transport=(activeOnly?createPrivateActiveOnlyHostTransport:createPrivateCoolifyHostTransport)({ownerApprovalAttestation:input.ownerApprovalAttestation});
  return runCore({mode:'actual',transport,helper,ownerVerifyArgs:input.ownerVerifyArgs,journal:input.journal,activeOnly});
 }catch(e){throw fail(e?.code==='selective_dek_private_operator_reconciliation_required'?'reconciliation_required':'refused');}
 finally{transport?.close();}
}
function runPrivateConfigurationPhases(input){return runPrivateOperator(input,false);}
function runPrivateActiveOnlyReconciliation(input){return runPrivateOperator(input,true);}
function runInstalledFixture(input,activeOnly=false){
 let transport;
 try{
  check(process.env.NODE_ENV==='test');exact(input,['syntheticOnly','transport','helper','ownerVerifyArgs','journal']);
  check(input.syntheticOnly===true);transport=input.transport;
  return runCore({mode:'fixture',transport,helper:input.helper,ownerVerifyArgs:input.ownerVerifyArgs,journal:input.journal,activeOnly});
 }catch(e){throw fail(e?.code==='selective_dek_private_operator_reconciliation_required'?'reconciliation_required':'refused');}
 finally{transport?.close();}
}
module.exports=Object.freeze({runPrivateConfigurationPhases,runPrivateActiveOnlyReconciliation,reconstructFencedRawConfig,
 ...(process.env.NODE_ENV==='test'?{testOnly:Object.freeze({runInstalledFixture,runInstalledActiveOnlyFixture:input=>runInstalledFixture(input,true)})}:{})});
