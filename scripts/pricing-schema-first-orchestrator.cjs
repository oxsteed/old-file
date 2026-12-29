'use strict';
// Source-only pricing-specific orchestration contract. No executable CLI,
// default transport, credentials, host/DB/provider access or installation.
// Every injected operation must be independently measured by a trusted pinned
// operator. Never treat synthetic booleans as actual maintenance authorization.
const {randomBytes}=require('node:crypto');
const {FILE,CHECKSUM}=require('./pricing-scope-schema-bridge.cjs');
const SHA=/^[a-f0-9]{40}$/,DIGEST=/^sha256:[a-f0-9]{64}$/,HASH=/^[a-f0-9]{64}$/;
const INGRESS=['website','api','cloud-edge','mac-edge','cloud-direct','mac-direct','worker-direct'];
const deny=code=>{throw Object.assign(Error('Pricing rollout refused'),{code:'pricing_rollout_'+code});};
const requireTrue=(v,code)=>{if(v!==true)deny(code);};
function identity(r){return r&&SHA.test(r.sha)&&DIGEST.test(r.digest)&&Number.isInteger(r.schema)&&r.schema>0;}
function same(a,b){return identity(a)&&identity(b)&&a.sha===b.sha&&a.digest===b.digest&&a.schema===b.schema;}
function checks(p,sha){return p?.ok===true&&p.sha===sha&&Number.isInteger(p.required)&&p.required>=21&&p.passed===p.required&&Array.isArray(p.failed)&&!p.failed.length&&Array.isArray(p.waiting)&&!p.waiting.length;}
function migration(m){return m&&Object.keys(m).length===1&&m[FILE]===CHECKSUM;}
function artifact(b,p){return b&&b.sha===p.sha&&b.tree===p.tree&&DIGEST.test(b.digest)&&DIGEST.test(b.imageId)&&b.digest!==p.base.digest&&b.architecture==='arm64'&&b.schema===p.base.schema+1;}
function backup(b,sha){return b?.releaseSha===sha&&/^encrypted-cloud-\d{8}T\d{6}Z-[a-f0-9-]{36}$/.test(b.snapshot)&&HASH.test(b.manifestSha256)&&b.cloudVerified===true&&b.macVerified===true&&b.offsiteVerified===true&&Number.isFinite(Date.parse(b.verifiedAt));}
function backupMetadata(b){return Object.freeze({releaseSha:b.releaseSha,snapshot:b.snapshot,manifestSha256:b.manifestSha256,cloudVerified:true,macVerified:true,offsiteVerified:true,verifiedAt:b.verifiedAt});}
function proofOfRollback(r,p){return r?.oldCodeSha===p.base.sha&&r.baseDigest===p.base.digest&&DIGEST.test(r.digest)&&r.digest!==p.base.digest&&DIGEST.test(r.imageId)&&r.architecture==='arm64'&&r.oldCatalogCount===p.base.schema&&r.actualSchemaCount===p.base.schema+1&&migration(r.compatibilityManifest)&&r.exactOldCode===true&&r.exactOldEntrypoint===true&&r.allRoleRehearsalVerified===true&&r.networkIsolatedRehearsal===true;}
function validate(p,approval){
 if(p?.kind!=='reviewed_additive_schema_bridge'||!identity(p.base)||!SHA.test(p.sha)||p.sha===p.base.sha||!SHA.test(p.tree)||!migration(p.migrations)||!checks(p.checks,p.sha))deny('plan');
 if(approval?.ownerApproved!==true||approval.scope!=='pricing-publication-fence'||!same(approval.base,p.base)||approval.targetSha!==p.sha||approval.tree!==p.tree||
  approval.migrationChecksum!==CHECKSUM||approval.completeOldStop!==true||approval.retainFenceOnRollback!==true||approval.controlledWorkerAdmission!==true||
  approval.publicReopenApproved!==true||!SHA.test(approval.controllerSha))deny('approval');
}
function closure(p){return p?.cloudPersistent===true&&p.macPersistent===true&&p.freshVerification===true&&p.directIsolated===true&&
 p.ingress&&Object.keys(p.ingress).length===INGRESS.length&&INGRESS.every(k=>p.ingress[k]===true);}
function drained(p){return p?.oldRestartDisabled===true&&p.oldAdmissionRevoked===true&&p.gracefulDrainVerified===true&&p.providerTraceComplete===true&&
 p.old&&['processes','listeners','pools','sessions','unknownSessions','queuedWrites','inflightRequests','workerLeases','cronLeases','providerInFlight','unreconciledProviderOperations'].every(k=>p.old[k]===0);}
function standby(p,next){return p?.role==='combined-standby'&&same(p.release,next)&&p.oldAbsent===true&&p.providerEgressDisabled===true&&p.workerAdmissionDisabled===true&&p.restartDisabled===true&&p.noPublicOrDirectIngress===true;}
function promoted(p,next){return p?.soleWorker===true&&same(p.cloud,next)&&same(p.mac,next)&&same(p.worker,next)&&p.oldAbsent===true&&p.directIsolated===true&&p.activationGatesUnchanged===true;}
function publicProof(p,next){return p&&['website','api','cloud','mac','worker'].every(k=>same(p[k],next))&&p.soleWorker===true&&p.oldAbsent===true&&p.noDirectBypass===true;}
function equalSnapshot(a,b){return a&&b&&Object.keys(a).length===Object.keys(b).length&&Object.keys(a).every(k=>a[k]===b[k]);}
function schemaProof(p,plan,next,nonce,baseline){return same(p?.base,plan.base)&&same(p?.target,next)&&p.tree===plan.tree&&p.operationNonce===nonce&&equalSnapshot(p.baselineProof,baseline)&&p?.ok===true&&p.schemaVerified===true&&p.ruleAndAuditHistoryUnchanged===true&&p.quoteCountUnchanged===true&&p.migrationChecksum===CHECKSUM&&HASH.test(p.functionDigest)&&p.retainedSchemaRollbackRequired===true&&p.observerResumeAuthorized===false&&next.schema>1;}
async function runPricingSchemaFirst(rawPlan,{state,ops,approval:rawApproval,clock=()=>new Date().toISOString()}){
 validate(rawPlan,rawApproval);
 const plan=Object.freeze({...rawPlan,base:Object.freeze({...rawPlan.base}),migrations:Object.freeze({...rawPlan.migrations}),checks:Object.freeze({...rawPlan.checks,failed:Object.freeze([]),waiting:Object.freeze([])})});
 const approval=Object.freeze({...rawApproval,base:plan.base});
 const unlock=state.acquire();
 let record,build,next,rollback,closureAttempted=false,schemaAttempted=false,reopenAttempted=false,healthyOpen=false;
 const save=patch=>{record={...record,...patch,updatedAt:clock()};requireTrue(state.write(record),'journal');};
 // Trusted read proof is bound to this invocation, exact release identities
 // and measurement time; a reused receipt or wrong target is never accepted.
 const measure=async(name,...args)=>{
  const started=Date.now(),challenge=randomBytes(32).toString('hex');
  const context=Object.freeze({challenge,base:plan.base,targetSha:plan.sha,tree:plan.tree,target:next??null,stage:name});
  const p=await ops[name](...args,context),observed=Date.parse(p?.observedAt),now=Date.now();
  if(!p||p.challenge!==challenge||p.stage!==name||!same(p.base,plan.base)||p.targetSha!==plan.sha||p.tree!==plan.tree||
    (next?!same(p.target,next):p.target!==null)||!Number.isFinite(observed)||observed<started||observed>now||now-observed>10000)deny('proof_binding');
  return p.result;
 };
 const ensureInhibited=async()=>requireTrue(await measure('ordinaryInhibited',plan),'ordinary_not_inhibited');
 const fresh=async()=>{const p=await measure('defaultProof',plan);requireTrue(p?.sha===plan.sha&&p.tree===plan.tree&&checks(p.checks,plan.sha),'default_changed');};
 const closed=async()=>requireTrue(closure(await measure('verifyClosure',plan)),'closure');
 const oldGone=async()=>requireTrue(drained(await measure('verifyOldDrain',plan)),'old_not_drained');
 const step=async(name,fn,verify=()=>true)=>{
  await ensureInhibited();save({pendingOperation:name});
  const out=await fn();requireTrue(verify(out),name+'_proof');save({pendingOperation:null,completed:[...record.completed,name]});return out;
 };
 try {
  if(state.read()!==null)deny('prior_reconciliation');
  record={version:1,kind:'pricing_schema_first',scope:approval.scope,sha:plan.sha,tree:plan.tree,base:plan.base,controllerSha:approval.controllerSha,
   status:'preparing_keep_inhibited',pendingOperation:null,completed:[],observerResumeAuthorized:false,startedAt:clock()};
  save({});
  try{
   await step('base_default',async()=>{await fresh();requireTrue(publicProof(await measure('verifyBaseExact',plan.base),plan.base),'base');});
   build=await step('prebuild',()=>ops.prebuild(plan),v=>artifact(v,plan));
   build=Object.freeze({...build});next=Object.freeze({sha:build.sha,digest:build.digest,schema:build.schema});
   save({build:{sha:build.sha,tree:build.tree,digest:build.digest,imageId:build.imageId,architecture:build.architecture,schema:build.schema}});
   rollback=await step('retained_schema_rollback_artifact',()=>measure('verifyRollbackBridge',plan,next),v=>proofOfRollback(v,plan));rollback=Object.freeze({...rollback,compatibilityManifest:Object.freeze({...rollback.compatibilityManifest})});
   save({rollbackBridge:{oldCodeSha:rollback.oldCodeSha,baseDigest:rollback.baseDigest,digest:rollback.digest,imageId:rollback.imageId,
    oldCatalogCount:rollback.oldCatalogCount,actualSchemaCount:rollback.actualSchemaCount,compatibilityManifest:rollback.compatibilityManifest}});
   const preStarted=Date.now();
   const pre=await step('prebackup',()=>measure('createBackup',plan.base.sha),v=>backup(v,plan.base.sha)&&Date.parse(v.verifiedAt)>=preStarted&&Date.parse(v.verifiedAt)<=Date.now());
   await step('authenticate_prebackup_restore',()=>measure('verifyPreRestore',backupMetadata(pre),plan.base),
    v=>v?.ok===true&&v.restoreAuthenticated===true&&same(v.release,plan.base)&&v.snapshot===pre.snapshot&&v.manifestSha256===pre.manifestSha256);
   save({preBackup:backupMetadata(pre)});
   await fresh();
   closureAttempted=true;
   await step('close_public_and_direct_disable_restart',()=>ops.closeIngressAndDisableOldRestart(plan,next));
   // Initial public closure can precede stopping old direct listeners.
   await step('prove_public_closure',()=>measure('verifyPublicClosure',plan),v=>v?.cloudPersistent===true&&v.macPersistent===true&&v.freshVerification===true&&['website','api','cloud-edge','mac-edge'].every(k=>v.ingress?.[k]===true));
   await step('drain_stop_all_old',()=>ops.drainStopOld(plan,next));await step('prove_old_drained',oldGone);
   await step('prove_closed_before_schema',closed);
   await fresh();
   const baseline=Object.freeze({...await step('capture_independent_baseline',()=>measure('captureIndependentBaseline',plan,next),
    v=>v&&typeof v==='object'&&HASH.test(v.ruleDigest)&&HASH.test(v.auditDigest))});
   // applyExactSchema binds frozen native-tested pricing-scope-schema-bridge
   // (including its own durable precommit records and separately measured
   // closure/default/under-lock callbacks) to the trusted owner DB transport.
   const schemaPlan=Object.freeze({kind:plan.kind,base:plan.base,target:next,tree:plan.tree,migrations:plan.migrations,checks:plan.checks});
   const schemaApproval=Object.freeze({...approval,target:next});
   schemaAttempted=true;
   const operationNonce=randomBytes(32).toString('hex');
   // Bind the parent journal even when the native transaction ACK is lost.
   save({schemaIntent:{base:plan.base,target:next,tree:plan.tree,operationNonce,checksum:CHECKSUM}});
   const schema=await step('apply_exact_schema_transaction',()=>ops.applyExactSchema({plan:schemaPlan,approval:schemaApproval,baseline,rollbackBridge:rollback,operationNonce}),
    v=>schemaProof(v,plan,next,operationNonce,baseline));
   save({schemaProof:{checksum:CHECKSUM,functionDigest:schema.functionDigest,base:plan.base,target:next,tree:plan.tree,operationNonce,retainedSchemaRollbackRequired:true}});
   await step('prove_closed_after_schema',closed);await step('prove_old_absent_after_schema',oldGone);await fresh();
   // Candidate old/new catalogs differ. No service starts before actual
   // target-schema verification. The new worker starts isolated first;
   // delegated web bootstrap requires an active worker so admit exactly
   // one new worker only after another old-absence/closure proof.
   await step('start_private_combined_standby',()=>ops.stagePrivateCombined(next,build));
   await step('verify_combined_standby',()=>measure('verifyPrivateCombinedStandby',next),v=>standby(v,next));
   await step('prove_old_absent_before_admission',oldGone);await step('prove_closure_before_admission',closed);
   await step('admit_sole_new_worker',()=>ops.admitSoleNewWorker(next,build));
   await step('verify_sole_new_worker',()=>measure('verifySoleNewWorker',next),v=>v?.soleWorker===true&&v.oldAbsent===true&&v.mode==='combined'&&same(v.release,next));
   await step('start_private_new_webs',()=>ops.startPrivateNewWebs(next,build));
   await step('verify_private_target',()=>measure('verifyPrivateTarget',next),v=>promoted(v,next));
   await step('prove_closure_before_postbackup',closed);
   // Prefer authenticated backup under closure, if the independently
   // measured actual backup producer can identify private target. A failed
   // backup never grants reopening authority, do NOT silently move to public.
   const postStarted=Date.now();
   const post=await step('postbackup_under_closure',()=>measure('createBackup',next.sha),
    v=>backup(v,next.sha)&&v.snapshot!==pre.snapshot&&Date.parse(v.verifiedAt)>=postStarted&&Date.parse(v.verifiedAt)<=Date.now());save({postBackup:backupMetadata(post)});
   await fresh();await step('final_old_absent',oldGone);await step('final_closure',closed);
   await step('final_private_target',()=>measure('verifyPrivateTarget',next),v=>promoted(v,next));
   reopenAttempted=true;
   await step('reopen_only_exact_target',()=>ops.reopenExactNew(next,build));
   await step('verify_public_target',()=>measure('verifyPublicTarget',next),v=>publicProof(v,next));
   healthyOpen=true;save({status:'healthy_target_history_pending'});
   // Existing Coolify receipt needs actual five public/private endpoints.
   // History failure never rolls back already healthy exact target or traffic;
   // ordinary lane remains inhibited and owner reconciles receipt idempotently.
   const h=await step('record_exact_live_history',()=>measure('recordHistory',{plan,next,build,backup:backupMetadata(post)}),v=>v?.verified===true&&v.releaseSha===next.sha&&v.imageDigest===next.digest&&v.schema===next.schema&&typeof v.deploymentId==='string'&&v.deploymentId.length>0);
   await step('verify_public_after_history',()=>measure('verifyPublicTarget',next),v=>publicProof(v,next));
   save({status:'verified_keep_ordinary_inhibited',history:{verified:true,releaseSha:h.releaseSha,deploymentId:h.deploymentId}});
   return {status:record.status,sha:next.sha,schema:next.schema,observerResumeAuthorized:false};
  }catch(e){
   const uncertainOperation=record.pendingOperation;
   const isHistoryPending=healthyOpen&&['record_exact_live_history',null].includes(uncertainOperation);
   let journalFailed=false;
   const safeSave=patch=>{try{save(patch);}catch{journalFailed=true;}};
   safeSave({status:isHistoryPending?'healthy_target_history_pending':'reconciliation_required_keep_closed',
     error:typeof e?.code==='string'&&/^pricing_(?:rollout|bridge)_[a-z_]+$/.test(e.code)?e.code:'pricing_rollout_operation_failed',
     uncertainOperation,schemaAttempted,pendingOperation:null,observerResumeAuthorized:false});
   // A healthy open target may stay open ONLY if independently reverified
   // now AND its maintenance journal is durable. On proof/journal failure
   // close again even if the journal is unavailable. Leave the durable
   // external inhibitor intact; never assume cleanup grants authority.
   if(isHistoryPending&&!journalFailed){
    try{requireTrue(publicProof(await measure('verifyPublicTarget',next),next),'public_target');return {status:record.status,sha:next.sha,schema:next.schema,observerResumeAuthorized:false};}
    catch{safeSave({status:'reconciliation_required_keep_closed'});}
   }
   if(closureAttempted||reopenAttempted){
    try{await ops.emergencyClose(plan);await closed();safeSave({emergencyClosureVerified:true});}
    catch{safeSave({emergencyClosureVerified:false});}
   }
   if(journalFailed)deny('journal_reconciliation_required');
   return {status:record.status,sha:plan.sha,observerResumeAuthorized:false};
  }
 }finally{unlock();}
}
module.exports={runPricingSchemaFirst};
