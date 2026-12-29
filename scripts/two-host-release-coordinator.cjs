'use strict';
// Source-only coordinator contract. Host adapters are trusted local tooling,
// not executable code downloaded from a release. This module is never auto
// installed by a GitHub merge. A crash must be reconciled before retrying.
const fs=require('node:fs');const path=require('node:path');
const {exactServing}=require('./two-host-release-plan.cjs');
const {verifiedReceipt,validateReceipt}=require('./two-host-release-receipt.cjs');
const SHA=/^[a-f0-9]{40}$/;const DIGEST=/^sha256:[a-f0-9]{64}$/;
function refuse(code){throw Object.assign(Error('Release refused: '+code),{code});}
function journal(directory){
 if(!path.isAbsolute(directory))refuse('journal_path');
 fs.mkdirSync(directory,{recursive:true,mode:0o700});
 const st=fs.lstatSync(directory);if(!st.isDirectory()||(st.mode&0o077)!==0)refuse('journal_permissions');
 const file=path.join(directory,'state.json'),lock=path.join(directory,'active.lock');
 function read(){if(!fs.existsSync(file))return null;const s=fs.lstatSync(file);if(!s.isFile()||s.size>131072||(s.mode&0o077)!==0)refuse('journal_invalid');return JSON.parse(fs.readFileSync(file,'utf8'));}
 function write(value){
  const next=file+'.next';let fd;
  try{fd=fs.openSync(next,'wx',0o600);fs.writeFileSync(fd,JSON.stringify(value,null,2)+'\n');fs.fsyncSync(fd);fs.closeSync(fd);fd=undefined;fs.renameSync(next,file);
   const d=fs.openSync(directory,'r');try{fs.fsyncSync(d);}finally{fs.closeSync(d);}
  }catch(e){if(fd!==undefined)fs.closeSync(fd);throw e;}
 }
 function acquire(){
  let fd;try{fd=fs.openSync(lock,'wx',0o600);}catch(e){if(e.code==='EEXIST')refuse('release_lock_busy_or_uncertain');throw e;}
  fs.writeFileSync(fd,JSON.stringify({pid:process.pid,at:new Date().toISOString()}));fs.fsyncSync(fd);
  return ()=>{fs.closeSync(fd);fs.unlinkSync(lock);};
 }
 function archive(record){
  if(record?.status!=='verified'||!SHA.test(record.sha)||record.history?.verified!==true)refuse('archive_unverified_release');
  validateReceipt(record.receipt);
  const dir=path.join(directory,'verified');fs.mkdirSync(dir,{recursive:true,mode:0o700});
  const st=fs.lstatSync(dir);if(!st.isDirectory()||(st.mode&0o077)!==0)refuse('archive_permissions');
  const dest=path.join(dir,record.sha+'.json'),bytes=JSON.stringify(record,null,2)+'\n';
  if(fs.existsSync(dest)){
   const old=fs.lstatSync(dest);if(!old.isFile()||(old.mode&0o077)!==0||fs.readFileSync(dest,'utf8')!==bytes)refuse('archive_conflict');
   return;
  }
  const fd=fs.openSync(dest,'wx',0o600);try{fs.writeFileSync(fd,bytes);fs.fsyncSync(fd);}finally{fs.closeSync(fd);}
  const d=fs.openSync(dir,'r');try{fs.fsyncSync(d);}finally{fs.closeSync(d);}
 }
 return {read,write,acquire,archive};
}
function same(a,b){return a.sha===b.sha&&a.digest===b.digest&&a.schema===b.schema;}
function requireBase(live,base){if(!same(exactServing(live),base))refuse('serving_base_changed');}
function validateBuild(b,plan){
 if(!b||b.sha!==plan.sha||b.tree!==plan.tree||b.architecture!=='arm64'||!DIGEST.test(b.digest)||b.digest===plan.base.digest)refuse('image_receipt_mismatch');
 return b;
}
function requireBackup(b,sha){
 if(!b||b.releaseSha!==sha||!b.cloudVerified||!b.macVerified||!b.offsiteVerified||!/^encrypted-cloud-\d{8}T\d{6}Z-[a-f0-9-]{36}$/.test(b.snapshot)||! /^[a-f0-9]{64}$/.test(b.manifestSha256)||!Number.isFinite(Date.parse(b.verifiedAt)))refuse('encrypted_backup_unverified');
 return b;
}
async function runRelease(plan,{state,ops,clock=()=>new Date().toISOString()}){
 if(plan.kind==='already_live'){
  const recovery=await resumeReceipt({state,ops,clock});
  return recovery??{status:'already_live',sha:plan.sha};
 }
 // Initial auto lane is ordinary schema-compatible releases. Additive DDL
 // must use a separately rehearsed bridge controller, not this rollback path.
 if(plan.kind!=='zero_schema_change'||!SHA.test(plan.sha)||!SHA.test(plan.tree)||!plan.base||
    !plan.checks?.ok||plan.checks.sha!==plan.sha||plan.checks.passed!==plan.checks.required||plan.checks.required<21||
    plan.checks.failed?.length||plan.checks.waiting?.length)refuse('release_plan_not_eligible');
 const releaseLock=state.acquire();
 let record,build,promotionStarted=false,stageAttempted=false;
 const save=(patch)=>{record={...record,...patch,updatedAt:clock()};state.write(record);};
 const step=async(name,fn)=>{
   save({pendingOperation:name});
   const out=await fn();
   save({pendingOperation:null,completed:[...record.completed,name]});return out;
 };
 const fresh=async()=>{if(await ops.defaultHead()!==plan.sha)refuse('stale_default');};
 try{
  const prior=state.read();
  if(prior?.pendingOperation||prior?.status==='running'||prior?.status==='rollback_failed')refuse('previous_release_requires_reconciliation');
  if(prior&&prior.sha!==plan.sha&&['post_backup_pending','history_pending'].includes(prior.status))refuse('prior_release_receipt_pending');
  if(prior?.sha===plan.sha){
   if(prior.status==='verified')return {status:'already_verified',sha:plan.sha};
   if(['history_pending','post_backup_pending'].includes(prior.status))return {status:prior.status,sha:plan.sha};
   // Avoid blindly replaying failed or rolled-back deployment attempts.
   refuse('prior_release_requires_review');
  }
  if(prior?.status==='verified'&&state.archive)state.archive(prior);
  record={version:1,sha:plan.sha,tree:plan.tree,base:plan.base,checks:plan.checks,status:'running',completed:[],pendingOperation:null,startedAt:clock()};
  save({});
  try{
   await fresh();requireBase(await ops.liveReadiness(),plan.base);
   // No trust in a user-controlled release file declaring its own rolling
   // safety: host-side approved policy checks the exact diff, including jobs.
   if(await ops.rollingCompatibility(plan)!==true)refuse('rolling_compatibility_unproven');
   build=validateBuild(await step('build',()=>ops.buildVerifiedImage(plan)),plan);save({build});
   if(await step('schema_preflight',()=>ops.schemaPreflight(build,plan.base))!==true)refuse('candidate_schema_unverified');
   const pre=requireBackup(await step('pre_backup',()=>ops.encryptedBackup(plan.base.sha)),plan.base.sha);save({preBackup:pre});
   stageAttempted=true;
   await step('stage_standbys',()=>ops.stageStandbys(build,plan.base));
   if(await step('verify_standbys',()=>ops.verifyStandbys(build,plan.base))!==true)refuse('standbys_unready');
   await fresh();requireBase(await ops.liveReadiness(),plan.base);
   promotionStarted=true;
   // Each switch is compare-and-set to the exact previously served target.
   // A tunnel connection established before pointer CAS can keep reaching
   // the old web until that web drains. Each drain checks the new private
   // route first and leaves the other serving origin and sole worker intact.
   // Do not require the public probe to advance on a pooled TCP connection
   // before draining the old web on that host.
   await step('switch_cloud',()=>ops.switchOrigin('cloud',plan.base,build));
   await step('drain_cloud',()=>ops.drainPreviousWeb('cloud',plan.base,build));
   if(await step('verify_cloud',()=>ops.verifyOrigin('cloud',build,plan.base))!==true)refuse('cloud_origin_unready');
   await step('switch_mac',()=>ops.switchOrigin('mac',plan.base,build));
   await step('drain_mac',()=>ops.drainPreviousWeb('mac',plan.base,build));
   if(await step('verify_mac',()=>ops.verifyOrigin('mac',build,plan.base))!==true)refuse('mac_origin_unready');
   if(await step('verify_new_webs',()=>ops.verifyNewWebs(build,plan.base))!==true)refuse('new_webs_unready_after_drain');
   await step('worker_handoff',()=>ops.handoffWorker(plan.base,build));
   const next={sha:build.sha,digest:build.digest,schema:plan.base.schema};
   if(ops.verifyPromoted&&await step('wait_promoted',()=>ops.verifyPromoted(next))!==true)refuse('promoted_origins_unready');
   const live=await step('verify_all',()=>ops.liveReadiness());
   requireBase(live,next);
   if(await step('verify_single_worker',()=>ops.verifySingleWorker(build))!==true)refuse('worker_lease_unverified');
   // Once both origins and the sole worker are proved healthy, a
   // backup transport problem blocks further releases but must not roll
   // back an otherwise good live release or discard intervening traffic.
   save({status:'post_backup_pending'});
   let post;
   try{post=requireBackup(await step('post_backup',()=>ops.encryptedBackup(build.sha)),build.sha);save({postBackup:post});}
   catch(e){save({status:'post_backup_pending',pendingOperation:null,error:e.code||'post_backup_failed'});return {status:'post_backup_pending',sha:build.sha};}
   let receipt;
   try{receipt=verifiedReceipt({build,checks:plan.checks,readiness:await ops.liveReadiness(),backup:post,finishedAt:clock()});}
   catch(e){save({status:'post_backup_pending',error:e.code||'receipt_proof_failed'});return {status:'post_backup_pending',sha:build.sha};}
   save({status:'history_pending',receipt});
   // Recording history is a separate side effect. A dashboard outage must
   // not undo a healthy, verified production deployment.
   try{const history=await step('coolify_history',()=>ops.recordHistory(receipt));
    if(history?.verified!==true||history.releaseSha!==build.sha||typeof history.deploymentId!=='string'||!history.deploymentId)refuse('history_unverified');
    save({status:'verified',history});return {status:'verified',sha:build.sha,history};
   }catch(e){save({status:'history_pending',pendingOperation:null,error:e.code||'history_failed'});return {status:'history_pending',sha:build.sha};}
  }catch(e){
   save({status:'failed',error:e.code||'release_step_failed',pendingOperation:null});
   try{
    if(promotionStarted){
     // Restore the single lease first if handoff may have reached the host.
     if(stageAttempted)await step('rollback_worker',()=>ops.restoreWorker(plan.base,build));
     // Idempotent adapter reconciles actual pointer, never guessing whether
     // a prior switch completed after an ambiguous response.
     for(const origin of ['mac','cloud'])await step('rollback_'+origin,()=>ops.restoreOrigin(origin,plan.base,build));
     requireBase(await step('rollback_verify',()=>ops.liveReadiness()),plan.base);
     if(await step('rollback_single_worker',()=>ops.verifySingleWorker(plan.base))!==true)refuse('rollback_worker_unverified');
    }else{
     if(stageAttempted){
      // Fenced candidate admission must be removed even if staging failed
      // before any pointer switch; do not leave a second running standby.
      await step('abort_staged_worker',()=>ops.restoreWorker(plan.base,build));
      for(const origin of ['mac','cloud'])await step('abort_staged_'+origin,()=>ops.restoreOrigin(origin,plan.base,build));
      if(await step('abort_single_worker',()=>ops.verifySingleWorker(plan.base))!==true)refuse('abort_worker_unverified');
     }
     requireBase(await ops.liveReadiness(),plan.base);
    }
    save({status:promotionStarted?'rolled_back':'failed_before_promotion'});
   }catch(rollback){save({status:'rollback_failed',pendingOperation:null,rollbackError:rollback.code||'rollback_step_failed'});}
   return {status:record.status,sha:plan.sha,error:record.error};
  }
 }finally{releaseLock();}
}
// Recovery may only repeat a backup or the idempotent Coolify receipt, never
// an ambiguous routing or worker side effect. Run before observing new default.
async function resumeReceipt({state,ops,clock=()=>new Date().toISOString()}){
 const unlock=state.acquire();
 try{
  let record=state.read();
  if(!record||record.status==='verified'||record.status==='rolled_back'||record.status==='failed_before_promotion')return null;
  const save=patch=>{record={...record,...patch,updatedAt:clock()};state.write(record);};
  const status=record.status;
  if(!['post_backup_pending','history_pending'].includes(status)||
     (record.pendingOperation&&record.pendingOperation!==(status==='history_pending'?'coolify_history':'post_backup')))refuse('previous_release_requires_reconciliation');
  const build=validateBuild(record.build,{sha:record.sha,tree:record.tree,base:record.base});
  const expected={sha:build.sha,digest:build.digest,schema:record.base.schema};
  const checks=record.checks;
  if(!checks?.ok||checks.sha!==build.sha||checks.passed!==checks.required||checks.required<21||checks.failed?.length||checks.waiting?.length)refuse('receipt_checks_invalid');
  requireBase(await ops.liveReadiness(),expected);
  if(await ops.verifySingleWorker(build)!==true)refuse('worker_lease_unverified');
  if(status==='post_backup_pending'){
   try{
    let post=record.postBackup;
    if(!post){save({pendingOperation:'post_backup'});post=requireBackup(await ops.encryptedBackup(build.sha),build.sha);save({postBackup:post,pendingOperation:null});}
    else requireBackup(post,build.sha);
    const receipt=verifiedReceipt({build,checks,readiness:await ops.liveReadiness(),backup:post,finishedAt:clock()});
    save({status:'history_pending',receipt,pendingOperation:null,error:null});
   }catch(e){save({pendingOperation:null,error:e.code||'post_backup_failed'});return {status:'post_backup_pending',sha:build.sha};}
  }
  try{
   const receipt=validateReceipt(record.receipt);
   if(receipt.releaseSha!==build.sha||receipt.imageDigest!==build.digest||receipt.schema!==expected.schema)refuse('recovery_receipt_identity');
   save({pendingOperation:'coolify_history'});
   const history=await ops.recordHistory(receipt);
   if(history?.verified!==true||history.releaseSha!==build.sha||typeof history.deploymentId!=='string'||!history.deploymentId)refuse('history_unverified');
   save({status:'verified',history,pendingOperation:null,error:null});return {status:'verified',sha:build.sha,history};
  }catch(e){save({pendingOperation:null,error:e.code||'history_failed'});return {status:'history_pending',sha:build.sha};}
 }finally{unlock();}
}
module.exports={journal,runRelease,resumeReceipt,requireBackup,validateBuild};
