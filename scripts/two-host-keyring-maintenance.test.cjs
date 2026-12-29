'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {controlledWrap}=require('./two-host-keyring-maintenance.cjs');
const {runRelease}=require('./two-host-release-coordinator.cjs');
const old={sha:'a'.repeat(40),digest:'sha256:'+'d'.repeat(64),schema:1619};
const next={sha:'b'.repeat(40),digest:'sha256:'+'e'.repeat(64),tree:'c'.repeat(40),architecture:'arm64'};
const plan={kind:'zero_schema_change',sha:next.sha,tree:next.tree,base:old,
  checks:{sha:next.sha,ok:true,passed:21,required:21,failed:[],waiting:[]}};
const intent={baseSha:old.sha,baseDigest:old.digest,baseSchema:old.schema,targetSha:next.sha,targetTree:next.tree,
  oldConfigId:'cfg-synthetic-old',newConfigId:'cfg-synthetic-new'};
const clock=()=> '2026-12-29T16:00:00.000Z';
const ready=(r,mode)=>({status:'ready',releaseMetadata:{gitSha:r.sha,imageDigest:r.digest},checks:{
  workers:{ok:true,mode},migrations:{ok:true,applied:1619,expected:1619,pendingCount:0,unexpectedCount:0}}});
const backup=sha=>({releaseSha:sha,snapshot:'encrypted-cloud-20261229T160000Z-73148efe-c981-4146-82fc-893e13e1a9b8',
  manifestSha256:'f'.repeat(64),cloudVerified:true,macVerified:true,offsiteVerified:true,verifiedAt:clock()});
const fields=['allDekIdsBytesPurposesStatusesEqual','legacyV1KeyEqual','effectiveTinKeyEqual','effectiveBlindIndexRootEqual',
  'otherKeyMaterialAndNoncryptoEnvEqual','oldNewCrossDecryptVerified','activationGatesUnchanged','oldServingRolesExact',
  'oldConfigCasReady','offlineRestoreAuthenticated','exactSnapshotConfigAndSource','pinnedCandidateArtifactExact','reviewedTrustedController',
  'newCloudWebEnvExact','newMacWebEnvDerivedExact','newWorkerEnvExact','privateCandidateNoActiveWorker',
  'candidateArtifactExact','privateConfigCasStillExact','soleNewWorker','oldOriginsDrained',
  'oldRoleEnvExact','oldPointersExact','soleOldWorker','candidatesStopped','configArtifactKnown','oldRolesAndPrivateConfigExact'];
function fixture(fails=[]){
  let config=intent.oldConfigId,cloud=old,mac=old,worker=old,locked=false,maintenanceRecord=null,newRoleProofs=0;
  let record={sha:old.sha,status:'verified',history:{verified:true,releaseSha:old.sha},receipt:{
    releaseSha:old.sha,imageDigest:old.digest,schema:old.schema}};
  const calls=[],hit=n=>{assert.equal(locked,true,n+' outside lock');calls.push(n);if(fails.includes(n))throw Error('synthetic failure');};
  const proof=patch=>({ok:true,...intent,targetDigest:next.digest,...Object.fromEntries(fields.map(k=>[k,true])),...patch});
  const state={acquire:()=>{if(locked)throw Object.assign(Error('busy'),{code:'release_lock_busy_or_uncertain'});locked=true;calls.push('lock');return()=>{locked=false;calls.push('unlock');}},
    read:()=>record,write:r=>{assert(locked);record=structuredClone(r);},archive:r=>{assert(locked);assert.equal(r.sha,old.sha);}};
  const maintenance={
    proveQuiescence:async()=>{hit('quiescence');return {observerDisabled:!fails.includes('observer_running'),noControllerOrBuildChildRunning:true,noCompetingReleasePath:true};},
    readRecord:async()=>maintenanceRecord,
    writeRecord:r=>{assert(locked);maintenanceRecord=structuredClone(r);calls.push('journal:'+r.phase);return true;},
    provePrePatch:async ({preBackup})=>{
      hit('preproof');assert.equal(config,intent.oldConfigId);assert.equal(preBackup.releaseSha,old.sha);
      return proof({snapshot:preBackup.snapshot,manifestSha256:preBackup.manifestSha256,offlineRestoreAuthenticated:!fails.includes('old_restore_mismatch')});
    },
    applyConfigCas:async()=>{hit('patch');assert.equal(config,intent.oldConfigId);config=intent.newConfigId;
      if(fails.includes('patch_ambiguous'))throw Error('ambiguous patch');
      return proof({currentConfigId:config});},
    proveStandbyContinuity:async()=>{hit('standby_crypto');assert.equal(config,intent.newConfigId);
      return proof({newMacWebEnvDerivedExact:!fails.includes('standby_mismatch')});},
    provePromotedContinuity:async()=>{hit('promoted_crypto');newRoleProofs++;assert.equal(cloud.sha,next.sha);assert.equal(mac.sha,next.sha);assert.equal(worker.sha,next.sha);
      return proof({effectiveTinKeyEqual:!fails.includes('promoted_mismatch')&&!(fails.includes('final_mismatch')&&newRoleProofs>1)});},
    proveOldRollback:async()=>{hit('old_runtime_proof');assert.equal(cloud.sha,old.sha);assert.equal(mac.sha,old.sha);assert.equal(worker.sha,old.sha);
      return proof({oldRoleEnvExact:!fails.includes('old_runtime_mismatch'),configArtifactKnown:!fails.includes('unknown_config')});},
    restoreConfigCas:async()=>{hit('restore_config');assert([intent.oldConfigId,intent.newConfigId].includes(config));config=intent.oldConfigId;
      return proof({currentConfigId:config,oldRolesAndPrivateConfigExact:!fails.includes('restore_config_mismatch')});},
  };
  const ops={
    defaultHead:async()=>next.sha,rollingCompatibility:async()=>true,liveReadiness:async()=>({
      website:ready(cloud,'delegated'),api:ready(cloud,'delegated'),cloud:ready(cloud,'delegated'),mac:ready(mac,'delegated'),worker:ready(worker,'combined')}),
    buildVerifiedImage:async()=>{hit('build');return next;},schemaPreflight:async()=>true,
    encryptedBackup:async sha=>{hit(sha===old.sha?'pre_backup':'post_backup');assert.equal(config,sha===old.sha?intent.oldConfigId:intent.newConfigId);return backup(sha);},
    stageStandbys:async()=>{hit('stage');assert.equal(config,intent.newConfigId);},
    verifyStandbys:async()=>true,
    switchOrigin:async(origin)=>{hit('switch_'+origin);if(origin==='cloud')cloud=next;else mac=next;},
    drainPreviousWeb:async()=>{},verifyOrigin:async()=>true,verifyNewWebs:async()=>true,
    handoffWorker:async()=>{worker=next;hit('handoff');},verifySingleWorker:async r=>worker.sha===r.sha,
    restoreWorker:async()=>{hit('restore_worker');worker=old;},restoreOrigin:async origin=>{hit('restore_'+origin);if(origin==='cloud')cloud=old;else mac=old;},
    recordHistory:async()=>{hit('history');return {verified:true,releaseSha:next.sha,deploymentId:'fixture-history'};},
  };
  return {calls,state,maintenance,ops,run:()=>controlledWrap(plan,{intent,state,ops,maintenance,clock}),
    get config(){return config;},get record(){return record;},get maintenanceRecord(){return maintenanceRecord;}};
}
test('config CAS occurs after authenticated old snapshot, before private staging; exact proof precedes both pointer changes',async()=>{
  const f=fixture();const r=await f.run();
  assert.equal(r.status,'verified');assert.equal(r.observerResumeAuthorized,false);
  assert.equal(f.config,intent.newConfigId);assert.equal(f.maintenanceRecord.phase,'new_release_verified_restore_pending');
  const order=['lock','quiescence','build','pre_backup','preproof','journal:config_cas_pending','patch','stage',
    'standby_crypto','switch_cloud','switch_mac','handoff','promoted_crypto','post_backup','history','unlock'];
  for(let i=1;i<order.length;i++)assert(f.calls.indexOf(order[i-1])<f.calls.indexOf(order[i]),order[i]);
  assert.equal(f.calls.filter(x=>x==='promoted_crypto').length,2);
});
test('observer running or existing common lock refuses without patch',async()=>{
  const f=fixture(['observer_running']);await assert.rejects(f.run(),{code:'wrap_observer_not_quiescent'});
  assert.equal(f.config,intent.oldConfigId);assert(!f.calls.includes('patch'));
  const g=fixture();const unlock=g.state.acquire();
  try{await assert.rejects(g.run(),{code:'release_lock_busy_or_uncertain'});assert(!g.calls.includes('patch'));}finally{unlock();}
});
test('stale prepatch authenticated restore cannot touch app.env or pointers',async()=>{
  const f=fixture(['old_restore_mismatch']);const r=await f.run();
  assert.equal(r.status,'failed_before_promotion');assert.equal(r.maintenanceStatus,'old_configuration_unchanged');
  assert(!f.calls.includes('patch'));assert(!f.calls.some(x=>x.startsWith('switch_')));
});
test('ambiguous config patch or standby mismatch restores config only after exact old runtime rollback proof',async()=>{
  for(const fail of ['patch_ambiguous','stage','standby_mismatch']){
    const f=fixture([fail]);const r=await f.run();
    assert.equal(r.status,'failed_before_promotion');assert.equal(r.maintenanceStatus,'old_configuration_restored');
    assert(!f.calls.some(x=>x.startsWith('switch_')));assert.equal(f.config,intent.oldConfigId);
    assert(f.calls.indexOf('old_runtime_proof')<f.calls.indexOf('restore_config'));
    assert(f.calls.indexOf('restore_cloud')<f.calls.indexOf('old_runtime_proof'));
  }
});
test('partial promotion or promoted crypto mismatch restores old worker/origins before old config CAS',async()=>{
  for(const fail of ['switch_mac','handoff','promoted_mismatch']){
    const f=fixture([fail]);const r=await f.run();
    assert.equal(r.status,'rolled_back');assert.equal(f.config,intent.oldConfigId);
    assert(f.calls.indexOf('restore_worker')<f.calls.indexOf('old_runtime_proof'));
    assert(f.calls.indexOf('restore_cloud')<f.calls.indexOf('restore_config'));
    assert(!f.calls.includes('history'));
  }
});
test('failed rollback or unknown old config never blindly restores env; subsequent coordinator refuses',async()=>{
  for(const fail of ['restore_worker','old_runtime_mismatch','unknown_config','restore_config_mismatch']){
    const f=fixture(['standby_mismatch',fail]);
    if(fail==='restore_worker')assert.equal((await f.run()).status,'rollback_failed');
    else await assert.rejects(f.run());
    assert.equal(f.record.status,'rollback_failed');
    assert.equal(f.maintenanceRecord.phase,'reconciliation_required');
    if(fail!=='restore_config_mismatch')assert(!f.calls.includes('restore_config'));
    await assert.rejects(runRelease(plan,{state:f.state,ops:f.ops,clock}),{code:'previous_release_requires_reconciliation'});
    await assert.rejects(f.run(),{code:'wrap_previous_maintenance_unresolved'});
  }
});
test('healthy new backup/history pending retains new env; final proof failure requires reconciliation, not blind config rollback',async()=>{
  for(const [step,status] of [['post_backup','post_backup_pending'],['history','history_pending']]){
    const f=fixture([step]);const r=await f.run();assert.equal(r.status,status);
    assert.equal(f.config,intent.newConfigId);assert(!f.calls.includes('restore_config'));
    assert.equal(f.maintenanceRecord.phase,'healthy_new_receipt_pending');
    assert.equal(r.observerResumeAuthorized,false);
  }
  const f=fixture(['final_mismatch']);await assert.rejects(f.run(),{code:'wrap_final_new_continuity_unverified'});
  assert.equal(f.config,intent.newConfigId);assert(!f.calls.includes('restore_config'));
  assert.equal(f.record.status,'rollback_failed');
});
