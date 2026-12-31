'use strict';
// SOURCE ONLY. The production coordinator remains hard refused. The test-only
// path below composes the actual age handoff, durable journal and private PHP
// transaction protocol; its injected fleet proof is not operational authority.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {createSelectiveDekOwnerHandoff,executeOwnerAdapter}=require('./selectiveDekRotationOwnerAdapter.cjs');
const {createSelectiveRotationJournal}=require('./selectiveDekRotationJournal.cjs');
const {verifyTransitionMetadata,verifyMutationReceipt}=require('./selectiveDekCoolifyOwnerBridge.cjs');
const HEX=/^[a-f0-9]{64}$/,FIELD=Buffer.from('OXSTEED_DEK_KEYRING='),MAX=1024*1024;
const SHA_SOURCE='aaf1bf9412184177a328a7d650ee883b26957b41440703fb57cae29caf5dbfcb';
const MODELS=Object.freeze({
 '/var/www/html/app/Models/EnvironmentVariable.php':'cd195d2102d6279a01e35caff335d2b06c122e1dd69bf69fb9610344a3b57102',
 '/var/www/html/app/Models/Application.php':'d073d29146f37fd6eb7a995685fd0dcc9b1673d35801a473676c184c14bc3c8b',
 '/var/www/html/app/Traits/Auditable.php':'86c4a855e7add9a909a1269d2d7f393e1212c69e00a3fc74b9908496fbc7ec97',
});
const PRE=['snapshot_sha256','production_row_id','production_raw_value_sha256','production_wrapped_value_sha256',
 'environment_rows','preview_present','existing_runtime_only_literal','production_is_shown_once'];
const BIND=['intentSha256','backupManifestSha256','packageSha256','originalSha256','compatibilitySha256','activeSha256','sourceSha256','fenceSha256'];
const PLAN=['phase','expectedSnapshotSha256','expectedProductionRowId','expectedRawValueSha256','expectedWrappedValueSha256',
 'expectedCandidateSha256','packageSha256','ownerAuthorityVerified','externalWriterFenceVerified','mutationAuthorized'];
const sha=b=>crypto.createHash('sha256').update(b).digest('hex');
const zero=b=>{if(Buffer.isBuffer(b))b.fill(0);};
function refuse(code='refused'){return Object.assign(Error('Selective DEK phase coordinator refused'),{code:'selective_dek_phase_'+code});}
function check(v){if(!v)throw refuse();}
function exact(o,keys){check(o&&[Object.prototype,null].includes(Object.getPrototypeOf(o))&&Reflect.ownKeys(o).length===keys.length&&keys.every(k=>{
 const d=Object.getOwnPropertyDescriptor(o,k);return d?.enumerable&&Object.hasOwn(d,'value');
}));}
function digest(v){check(typeof v==='string'&&HEX.test(v));return v;}
function assignment(bytes){
 check(Buffer.isBuffer(bytes)&&bytes.length>0&&bytes.length<=2*MAX&&!bytes.includes(0)&&!bytes.includes(13));
 let value=null;
 try{
  for(let i=0;i<bytes.length;){
   const j=bytes.indexOf(10,i),end=j<0?bytes.length:j,line=bytes.subarray(i,end);
   if(line.subarray(0,FIELD.length).equals(FIELD)){check(!value&&line.length>FIELD.length&&line.length-FIELD.length<=MAX);value=Buffer.from(line.subarray(FIELD.length));}
   i=end+1;
  }
  check(value);new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(value);return value;
 }catch(_){zero(value);throw refuse();}
}
// Fixed PHP program; all interpolated fields are public digests/identifiers.
// Future reviewed private transport must pin actual image/container and supply
// ONLY ring bytes as stdin. This builder does not spawn or install anything.
function buildPrivateNativeProgram({applicationUuid,mode,plan=null}={}){
 check(typeof applicationUuid==='string'&&/^[A-Za-z0-9-]{8,64}$/.test(applicationUuid)&&['inspect','replace'].includes(mode));
 const bytes=fs.readFileSync(path.join(__dirname,'selectiveDekCoolifyMutation.php'));
 check(bytes.subarray(0,5).equals(Buffer.from('<?php'))&&sha(bytes)===SHA_SOURCE);
 let call;
 if(mode==='inspect'){check(plan===null);call="\\OxSteed\\Owner\\SelectiveDekCoolifyMutation::inspect('"+applicationUuid+"')";}
 else{
  exact(plan,PLAN);
  for(const k of ['expectedSnapshotSha256','expectedRawValueSha256','expectedWrappedValueSha256','expectedCandidateSha256','packageSha256'])digest(plan[k]);
  check(Number.isSafeInteger(plan.expectedProductionRowId)&&plan.expectedProductionRowId>0&&
   ['compatibility','active','rollback-compatibility'].includes(plan.phase)&&plan.ownerAuthorityVerified===false&&plan.externalWriterFenceVerified===false&&plan.mutationAuthorized===false);
  call="\\OxSteed\\Owner\\SelectiveDekCoolifyMutation::replaceExisting('"+applicationUuid+"','"+plan.expectedSnapshotSha256+"',"+
   plan.expectedProductionRowId+",'"+plan.expectedRawValueSha256+"','"+plan.expectedWrappedValueSha256+"','"+plan.expectedCandidateSha256+"',$candidate)";
 }
 const source=bytes.subarray(5).toString('base64'),models=Buffer.from(JSON.stringify(MODELS)).toString('base64');
 return `ini_set('display_errors','0'); ini_set('log_errors','0'); ob_start();
 try {
  foreach(json_decode(base64_decode('${models}'),true,512,JSON_THROW_ON_ERROR) as $file=>$hash)
    if(!hash_equals($hash,hash_file('sha256',$file))) throw new RuntimeException('source mismatch');
  require '/var/www/html/vendor/autoload.php';
  $app=require '/var/www/html/bootstrap/app.php';
  $app->make(\\Illuminate\\Contracts\\Console\\Kernel::class)->bootstrap();
  \\Illuminate\\Support\\Facades\\DB::disableQueryLog();
  function identity() {
    $r=\\Illuminate\\Support\\Facades\\DB::selectOne("select pg_backend_pid() pid,current_database() db,current_user usr,host(inet_server_addr()) addr,inet_server_port() port,pg_postmaster_start_time() started");
    return [(int)$r->pid,hash('sha256',json_encode([$r->db,$r->usr,$r->addr,$r->port,$r->started],JSON_THROW_ON_ERROR))];
  }
  eval(base64_decode('${source}'));
  $before=identity();
  ${mode==='replace'?"$candidate=stream_get_contents(STDIN,1048577); if(strlen($candidate)<1||strlen($candidate)>1048576) throw new RuntimeException('invalid private input');":"if(stream_get_contents(STDIN,1)!=='') throw new RuntimeException('unexpected private input');"}
  $receipt=${call};
  if(identity()!==$before) throw new RuntimeException('session changed');
  ob_end_clean(); fwrite(STDOUT,json_encode(['operation'=>'${mode}','backendPid'=>$before[0],'dbIdentitySha256'=>$before[1],'receipt'=>$receipt],JSON_THROW_ON_ERROR));
 } catch(Throwable $error){while(ob_get_level()>0)ob_end_clean();exit(1);}`;
}
function result(r,operation){
 exact(r,['operation','backendPid','dbIdentitySha256','receipt']);
 check(r.operation===operation&&Number.isSafeInteger(r.backendPid)&&r.backendPid>0&&r.receipt&&typeof r.receipt==='object');digest(r.dbIdentitySha256);
 return r;
}
function independent(before,write,readback){
 check(before.dbIdentitySha256===write.dbIdentitySha256&&write.dbIdentitySha256===readback.dbIdentitySha256&&write.backendPid!==readback.backendPid);
 exact(readback.receipt,PRE);
 check(PRE.every(k=>readback.receipt[k]===write.receipt[k]));
}
const PROBE_SCOPE=['phase','packageSha256','runtimeConfigSha256','snapshotSha256','operationNonce','intentSha256','backupManifestSha256','sourceSha256','fenceSha256','dbIdentitySha256','productionRowId'];
function checkCandidateProbe(r,expected){
 exact(r,[...PROBE_SCOPE,'isolatedCryptoProbeVerified','encryptedRecoveryVerified','oldFleetStopped','noWorkerStarted','noCompetingWriters','productionRestartVerified','syntheticOnly','proofDigest']);
 check(PROBE_SCOPE.every(k=>r[k]===expected[k])&&
  r.isolatedCryptoProbeVerified===true&&r.encryptedRecoveryVerified===true&&r.oldFleetStopped===true&&r.noWorkerStarted===true&&r.noCompetingWriters===true&&r.productionRestartVerified===false&&r.syntheticOnly===true);digest(r.proofDigest);
}
function runSelectiveDekCoolifyRotation(){throw refuse();}
function runSyntheticConfigurationFixture(input){
 check(process.env.NODE_ENV==='test');exact(input,['syntheticOnly','journal','ownerVerifyArgs','fenceId','expectedDatabaseIdentitySha256','expectedInitialSnapshotSha256','expectedProductionRowId','verifyFence','readFencedCurrent','transport','verifyIsolatedCandidate']);
 const {syntheticOnly,journal:journalInput,ownerVerifyArgs:argsInput,fenceId,expectedDatabaseIdentitySha256,expectedInitialSnapshotSha256,expectedProductionRowId,verifyFence,readFencedCurrent,transport:transportInput,verifyIsolatedCandidate}=input;
 digest(expectedDatabaseIdentitySha256);digest(expectedInitialSnapshotSha256);check(Number.isSafeInteger(expectedProductionRowId)&&expectedProductionRowId>0);
 check(syntheticOnly===true&&typeof verifyFence==='function'&&typeof readFencedCurrent==='function'&&typeof verifyIsolatedCandidate==='function');
 exact(journalInput,['root','operationNonce','binding']);exact(journalInput.binding,BIND);for(const k of BIND)digest(journalInput.binding[k]);digest(journalInput.operationNonce);
 const journal=Object.freeze({...journalInput,binding:Object.freeze({...journalInput.binding})});
 exact(transportInput,['inspect','replace','readback']);check(Object.values(transportInput).every(f=>typeof f==='function'));
 const transport=Object.freeze({...transportInput});
 check(Array.isArray(argsInput)&&argsInput.every(a=>typeof a==='string'));const ownerVerifyArgs=Object.freeze([...argsInput]);
 const verified=executeOwnerAdapter(ownerVerifyArgs);
 check(verified.authenticatedPackageVerified===true&&verified.productionAuthorized===false&&
  verified.packageSha256===journal.binding.packageSha256&&verified.currentSha256===journal.binding.originalSha256&&
  verified.compatibilitySha256===journal.binding.compatibilitySha256&&verified.activeSha256===journal.binding.activeSha256);
 const scope=b=>Object.freeze({...b,operationNonce:journal.operationNonce,intentSha256:journal.binding.intentSha256,
  backupManifestSha256:journal.binding.backupManifestSha256,sourceSha256:journal.binding.sourceSha256,fenceSha256:journal.binding.fenceSha256});
 const fenced=(b,step)=>verifyFence(scope(b),step);
 const readFenced=(b,step)=>readFencedCurrent(scope(b),step);
 const gate=createSelectiveDekOwnerHandoff({verifyFence:fenced,readFencedCurrent:readFenced});
 let state='new',j;
 function stamp(next,proof){j.stamp(next,proof);state=next;}
 try{
  // A nonce can never be reopened; every actual phase attempt is preceded by
  // durable entering. This fixture closes after active-verified and does not
  // perform or claim the later ciphertext/backup phases.
  j=createSelectiveRotationJournal(journal);
  stamp('intent-recorded',journal.binding.intentSha256);
  const phases=[];
  for(const [phase,current,candidate] of [['compatibility',verified.currentSha256,verified.compatibilitySha256],['active',verified.compatibilitySha256,verified.activeSha256]]){
   const capability=gate.issue(ownerVerifyArgs,{phase,expectedObservedCurrentSha256:current,fenceId});
   let safeProof;
   const handoff=gate.consume(ownerVerifyArgs,capability,row=>{
    const {currentBytes,candidateBytes,...binding}=row;
    let from,to,observed;
    try{
     check(binding.phase===phase&&binding.fenceId===fenceId&&binding.packageSha256===verified.packageSha256&&
      binding.currentSha256===current&&binding.candidateSha256===candidate&&binding.originalSha256===journal.binding.originalSha256&&
      binding.compatibilitySha256===journal.binding.compatibilitySha256&&binding.activeSha256===journal.binding.activeSha256);
     check(fenced(binding,'before-native-inspect')===true);
     from=assignment(currentBytes);to=assignment(candidateBytes);
     const before=result(transport.inspect(),'inspect');
     check(before.dbIdentitySha256===expectedDatabaseIdentitySha256&&before.receipt.production_row_id===expectedProductionRowId&&
      (phase!=='compatibility'||before.receipt.snapshot_sha256===expectedInitialSnapshotSha256));
     const plan=verifyTransitionMetadata({phase,ringDigests:binding.ringDigests,before:before.receipt,
      expectedPackageSha256:journal.binding.packageSha256,actualPackageSha256:binding.packageSha256,currentRingBytes:from,candidateRingBytes:to});
     check(fenced(binding,'before-native-mutation')===true);
     stamp(phase+'-entering',sha(JSON.stringify({binding,plan,db:before.dbIdentitySha256,backendPid:before.backendPid})));
     // Only the verified single assignment goes to the native mutation.
     // Transport must be synchronous, private stdin; never full config.
     const write=result(transport.replace(plan,to),'replace');
     const consistent=verifyMutationReceipt({before:before.receipt,after:write.receipt,plan});
     const readback=result(transport.readback(),'inspect');independent(before,write,readback);
     check(fenced(binding,'after-native-readback')===true);
     observed=readFenced({...binding,currentSha256:candidate},'after-native-write');
     check(Buffer.isBuffer(observed)&&observed.equals(candidateBytes));zero(observed);observed=null;
     const probeScope=Object.freeze({phase,packageSha256:verified.packageSha256,runtimeConfigSha256:candidate,snapshotSha256:consistent.snapshotSha256,
      operationNonce:journal.operationNonce,intentSha256:journal.binding.intentSha256,backupManifestSha256:journal.binding.backupManifestSha256,
      sourceSha256:journal.binding.sourceSha256,fenceSha256:journal.binding.fenceSha256,dbIdentitySha256:write.dbIdentitySha256,productionRowId:expectedProductionRowId});
     const isolatedProbe=verifyIsolatedCandidate(probeScope);
     checkCandidateProbe(isolatedProbe,probeScope);
     check(fenced(binding,'after-isolated-candidate-proof')===true);
     observed=readFenced({...binding,currentSha256:candidate},'after-isolated-candidate-proof-readback');
     check(Buffer.isBuffer(observed)&&observed.equals(candidateBytes));
     safeProof=Object.freeze({phase,packageSha256:verified.packageSha256,configurationSha256:candidate,
      snapshotSha256:consistent.snapshotSha256,writerBackendPid:write.backendPid,readerBackendPid:readback.backendPid,
      dbIdentitySha256:write.dbIdentitySha256,isolatedCandidateProofDigest:isolatedProbe.proofDigest,syntheticOnly:true});
    }finally{zero(from);zero(to);zero(observed);}
    // Required undefined return to one-use owner handoff.
   });
   check(safeProof&&handoff.authenticatedCandidateVerified===true&&handoff.oneUseReceiptConsumed===true&&
    handoff.phase===phase&&handoff.packageSha256===verified.packageSha256&&handoff.currentSha256===current&&handoff.candidateSha256===candidate&&handoff.productionAuthorized===false);
   stamp(phase+'-verified',sha(JSON.stringify(safeProof)));phases.push(safeProof);
  }
  return Object.freeze({phases:Object.freeze(phases),journalState:state,syntheticOnly:true,productionAuthorized:false,actualRuntimeVerified:false,rotationComplete:false});
 }catch(_){
  if(j){
   // If journal itself failed after a possible write, it may refuse further
   // stamps. Never retry or pretend a complete terminal record; its entering
   // event/nonce still forbids re-entry and requires reconciliation.
   try{
    if(state==='intent-recorded')stamp('aborted-before-mutation',sha('fixture-pre-mutation-refusal'));
    else if(['compatibility-entering','compatibility-verified','active-entering','active-verified'].includes(state))
     stamp('reconciliation-required',sha('fixture-state-requires-reconciliation'));
   }catch(_){}
  }
  throw refuse(state==='aborted-before-mutation'||state==='new'?'refused':'reconciliation_required');
 }finally{j?.close();}
}
module.exports=Object.freeze({buildPrivateNativeProgram,runSelectiveDekCoolifyRotation,
 ...(process.env.NODE_ENV==='test'?{testOnly:Object.freeze({runSyntheticConfigurationFixture})}:{})});
