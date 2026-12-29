'use strict';
const {test}=require('node:test');const assert=require('node:assert/strict');const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {journal,runRelease}=require('./two-host-release-coordinator.cjs');
const a='a'.repeat(40),b='b'.repeat(40),tree='c'.repeat(40),old='sha256:'+'d'.repeat(64),next='sha256:'+'e'.repeat(64);
const base={sha:a,digest:old,schema:1619},build={sha:b,digest:next,tree,architecture:'arm64'};
const plan={kind:'zero_schema_change',sha:b,tree,base,checks:{ok:true,sha:b,passed:21,required:21,failed:[],waiting:[]}};
const clock=()=> '2026-12-29T05:31:00.000Z';
const readiness=(r,mode)=>({status:'ready',releaseMetadata:{gitSha:r.sha,imageDigest:r.digest},checks:{workers:{ok:true,mode},migrations:{ok:true,expected:1619,applied:1619,pendingCount:0,unexpectedCount:0}}});
function fixture(failAt){
 let state=null,locked=false,cloud=base,mac=base,worker=base;let calls=[]; const pointers={cloud:base,mac:base};
 const hit=name=>{calls.push(name);if(name===failAt)throw Object.assign(Error('fixture failure'),{code:name+'_failed'});};
 const snapshot=()=>({website:readiness(cloud,'delegated'),api:readiness(cloud,'delegated'),cloud:readiness(cloud,'delegated'),mac:readiness(mac,'delegated'),worker:readiness(worker,'combined')});
 return {calls,get record(){return state;},state:{acquire:()=>{assert.equal(locked,false);locked=true;return()=>{locked=false;}},read:()=>state,write:x=>{state=structuredClone(x);}},
 ops:{defaultHead:async()=>b,liveReadiness:async()=>snapshot(),rollingCompatibility:async()=>true,
  buildVerifiedImage:async()=>{hit('build');return build;},schemaPreflight:async()=>true,
  encryptedBackup:async sha=>{hit(sha===a?'pre_backup':'post_backup');return {releaseSha:sha,snapshot:'encrypted-cloud-20261229T053006Z-73148efe-c981-4146-82fc-893e13e1a9b8',manifestSha256:'f'.repeat(64),cloudVerified:true,macVerified:true,offsiteVerified:true,verifiedAt:clock()};},
  stageStandbys:async()=>hit('stage'),verifyStandbys:async()=>true,
  switchOrigin:async(name)=>{pointers[name]=build;hit('switch_'+name);},
  verifyOrigin:async name=>{hit('verify_'+name);return (name==='cloud'?cloud:mac).sha===build.sha;},drainPreviousWeb:async(name)=>{assert.equal(worker.sha,base.sha);assert.equal(pointers[name].sha,build.sha);if(name==='cloud')cloud=build;else mac=build;hit('drain_'+name);},verifyNewWebs:async()=>true,handoffWorker:async()=>{worker=build;hit('handoff');},
  verifySingleWorker:async r=>worker.sha===r.sha,
  restoreWorker:async()=>{hit('restore_worker');worker=base;},restoreOrigin:async name=>{hit('restore_'+name);if(name==='cloud')cloud=base;else mac=base;},
  recordHistory:async r=>{hit('history');assert.equal(r.releaseSha,b);return {verified:true,releaseSha:b,deploymentId:'test-receipt'};}}
 };
}
test('verified orchestration orders build, backup, standbys, origin changes, single worker, postbackup then genuine history',async()=>{
 const f=fixture();const r=await runRelease(plan,{...f,clock});assert.equal(r.status,'verified');assert.equal(f.record.status,'verified');
 assert.deepEqual(f.calls,['build','pre_backup','stage','switch_cloud','drain_cloud','verify_cloud','switch_mac','drain_mac','verify_mac','handoff','post_backup','history']);
 assert.deepEqual(await runRelease(plan,{...f,clock}),{status:'already_verified',sha:b});
});
test('ambiguous first or second pointer change and worker handoff failure restore exact prior release',async()=>{
 for(const at of ['switch_cloud','drain_cloud','verify_cloud','switch_mac','drain_mac','verify_mac','handoff']){
  const f=fixture(at);const r=await runRelease(plan,{...f,clock});
  assert.equal(r.status,'rolled_back');assert.ok(f.calls.includes('restore_cloud'));assert.ok(f.calls.includes('restore_mac'));
  assert.equal(f.calls.includes('history'),false);
  if(at==='handoff')assert.ok(f.calls.includes('restore_worker'));
 }
});
test('failed build does not touch origins; Coolify-only failure preserves actual healthy release',async()=>{
 const f=fixture('build');assert.equal((await runRelease(plan,{...f,clock})).status,'failed_before_promotion');assert.deepEqual(f.calls,['build']);
 const backup=fixture('post_backup');assert.equal((await runRelease(plan,{...backup,clock})).status,'post_backup_pending');assert.equal(backup.calls.includes('restore_cloud'),false);
 const dashboard=fixture('history');assert.equal((await runRelease(plan,{...dashboard,clock})).status,'history_pending');assert.equal(dashboard.calls.includes('restore_cloud'),false);
 assert.equal(dashboard.record.receipt.releaseSha,b);
});
test('historical schema change and unresolved previous effect never run',async()=>{
 const f=fixture();await assert.rejects(runRelease({...plan,kind:'waiting_for_reviewed_schema_bridge'},{...f,clock}),{code:'release_plan_not_eligible'});
 f.state.write({status:'running',pendingOperation:'switch_cloud'});await assert.rejects(runRelease(plan,{...f,clock}),{code:'previous_release_requires_reconciliation'});assert.deepEqual(f.calls,[]);
});
test('journal persists fsync-backed state and rejects concurrent or uncertain lock',()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'ox-release-journal-'));
 try{const j=journal(dir),unlock=j.acquire();j.write({status:'running'});assert.deepEqual(j.read(),{status:'running'});assert.throws(()=>j.acquire(),{code:'release_lock_busy_or_uncertain'});unlock();const again=j.acquire();again();}
 finally{fs.rmSync(dir,{recursive:true,force:true});}
});
test('receipt recovery never repeats a healthy rollout or changes an immutable prior receipt',async()=>{
 const {resumeReceipt}=require('./two-host-release-coordinator.cjs');
 const f=fixture('history');
 assert.equal((await runRelease(plan,{...f,clock})).status,'history_pending');
 const receipt=f.record.receipt;let recorded=0;
 f.ops.recordHistory=async r=>{assert.deepEqual(r,receipt);recorded++;return {verified:true,releaseSha:b,deploymentId:'recovered-receipt'};};
 assert.equal((await resumeReceipt({...f,clock})).status,'verified');
 assert.equal(recorded,1);assert.equal(f.calls.filter(x=>x==='handoff').length,1);
});
test('backup recovery rechecks both live origins and sole worker before retrying',async()=>{
 const {resumeReceipt}=require('./two-host-release-coordinator.cjs');
 const f=fixture('post_backup');assert.equal((await runRelease(plan,{...f,clock})).status,'post_backup_pending');
 f.ops.verifySingleWorker=async()=>false;
 await assert.rejects(resumeReceipt({...f,clock}),{code:'worker_lease_unverified'});
 f.ops.verifySingleWorker=async()=>true;
 f.ops.encryptedBackup=async sha=>({releaseSha:sha,snapshot:'encrypted-cloud-20261229T053006Z-73148efe-c981-4146-82fc-893e13e1a9b8',manifestSha256:'f'.repeat(64),cloudVerified:true,macVerified:true,offsiteVerified:true,verifiedAt:clock()});
 assert.equal((await resumeReceipt({...f,clock})).status,'verified');assert.equal(f.calls.filter(x=>x==='handoff').length,1);
});
