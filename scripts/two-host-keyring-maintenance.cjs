'use strict';
// Source-only operator protocol. No executable entrypoint, env/secret reads,
// host access, default callbacks or installation. A separately reviewed local
// trusted wrapper must supply real independently authenticated private proofs,
// fsync-backed maintenance records and config CAS. Synthetic booleans are not
// an attestation, and this module must not be adopted by the auto observer.
const {runRelease}=require('./two-host-release-coordinator.cjs');
const SHA=/^[a-f0-9]{40}$/;
const DIGEST=/^sha256:[a-f0-9]{64}$/;
const CONFIG=/^cfg-[a-z0-9-]{12,80}$/;
const safeError=code=>Object.assign(Error('Controlled keyring wrap refused'),{code});
const requireThat=(ok,code)=>{if(ok!==true)throw safeError(code);};
const exact=(a,b)=>Boolean(a&&b&&a.sha===b.sha&&a.digest===b.digest&&a.schema===b.schema);
const OLD_STATES=new Set(['rolled_back','failed_before_promotion']);
const NEW_STATES=new Set(['verified','post_backup_pending','history_pending']);
function validateIntent(plan,intent){
  requireThat(plan?.kind==='zero_schema_change'&&SHA.test(plan.sha)&&SHA.test(plan.tree)
    &&SHA.test(plan.base?.sha)&&DIGEST.test(plan.base?.digest)&&Number.isSafeInteger(plan.base?.schema)
    &&plan.base.schema>0&&plan.base.sha!==plan.sha,'wrap_plan_invalid');
  requireThat(intent?.baseSha===plan.base.sha&&intent.baseDigest===plan.base.digest&&intent.baseSchema===plan.base.schema
    &&intent.targetSha===plan.sha&&intent.targetTree===plan.tree
    &&CONFIG.test(intent.oldConfigId)&&CONFIG.test(intent.newConfigId)
    &&intent.oldConfigId!==intent.newConfigId,'wrap_intent_invalid');
  // These are opaque local artifact identifiers, never hashes of env/key data.
  return Object.freeze({baseSha:intent.baseSha,baseDigest:intent.baseDigest,baseSchema:intent.baseSchema,
    targetSha:intent.targetSha,targetTree:intent.targetTree,oldConfigId:intent.oldConfigId,newConfigId:intent.newConfigId});
}
const bound=(p,i,b)=>p?.ok===true&&p.baseSha===i.baseSha&&p.baseDigest===i.baseDigest&&p.baseSchema===i.baseSchema&&
  p.targetSha===i.targetSha&&p.targetTree===i.targetTree&&p.oldConfigId===i.oldConfigId&&p.newConfigId===i.newConfigId&&
  p.targetDigest===b.digest;
function sameFields(p,fields){return fields.every(name=>p?.[name]===true);}
const unchangedCrypto=['allDekIdsBytesPurposesStatusesEqual','legacyV1KeyEqual','effectiveTinKeyEqual','effectiveBlindIndexRootEqual',
  'otherKeyMaterialAndNoncryptoEnvEqual','oldNewCrossDecryptVerified','activationGatesUnchanged'];
const standbyFields=[...unchangedCrypto,'oldServingRolesExact','newCloudWebEnvExact','newMacWebEnvDerivedExact',
  'newWorkerEnvExact','privateCandidateNoActiveWorker','candidateArtifactExact','privateConfigCasStillExact'];
const newFields=[...unchangedCrypto,'newCloudWebEnvExact','newMacWebEnvDerivedExact','newWorkerEnvExact',
  'candidateArtifactExact','privateConfigCasStillExact','soleNewWorker','oldOriginsDrained'];
// Callback contract: all booleans originate from trusted local checks, not
// GitHub, an HTTP readiness response, a new candidate script, or this wrapper.
async function controlledWrap(plan,{intent:rawIntent,state,ops,maintenance,clock=()=>new Date().toISOString()}){
  const intent=validateIntent(plan,rawIntent);
  // Source journal lock is the single mutex. Hold through private config CAS,
  // coordinator, old-runtime proof and config recovery. Never unlink it by hand.
  const unlock=state.acquire();
  let build,preBackup,patchAttempted=false,recordStarted=false,coordinatorEntered=false,innerAcquired=false;
  const journal=(phase)=>requireThat(maintenance.writeRecord({version:1,phase,intent,targetDigest:build?.digest??null,at:clock()})===true,'wrap_maintenance_journal_unverified');
  const markUncertain=()=>{
    // Existing pinned observer refuses rollback_failed even if it doesn't know
    // this separate maintenance record. Never auto-resume an uncertain effect.
    const current=state.read();
    if(current?.sha===plan.sha)state.write({...current,status:'rollback_failed',
      pendingOperation:null,rollbackError:'keyring_maintenance_reconciliation_required',updatedAt:clock()});
    journal('reconciliation_required');
  };
  try{
    const paused=await maintenance.proveQuiescence();
    requireThat(sameFields(paused,['observerDisabled','noControllerOrBuildChildRunning','noCompetingReleasePath']),
      'wrap_observer_not_quiescent');
    requireThat(await maintenance.readRecord()===null,'wrap_previous_maintenance_unresolved');
    const prior=state.read();
    requireThat(prior?.status==='verified'&&prior.sha===plan.base.sha&&!prior.pendingOperation&&prior.history?.verified===true
      &&prior.receipt?.releaseSha===plan.base.sha&&prior.receipt?.imageDigest===plan.base.digest&&prior.receipt?.schema===plan.base.schema,
      'wrap_base_receipt_unverified');
    journal('locked_old_base');recordStarted=true;
    // runRelease must still use its original journal steps/rollback semantics.
    // Its nested acquire is a borrowed, one-use lease, not a second lockfile.
    const heldState={read:()=>state.read(),write:v=>state.write(v),
      archive:state.archive?record=>state.archive(record):undefined,
      acquire:()=>{requireThat(!innerAcquired,'wrap_nested_lock');innerAcquired=true;return()=>{};}};
    const wrapped={...ops,
      buildVerifiedImage:async p=>{build=await ops.buildVerifiedImage(p);return build;},
      encryptedBackup:async sha=>{const receipt=await ops.encryptedBackup(sha);if(sha===plan.base.sha)preBackup=receipt;return receipt;},
      stageStandbys:async (b,base)=>{
        requireThat(b===build&&exact(base,plan.base)&&DIGEST.test(b.digest)&&b.digest!==base.digest,
          'wrap_build_identity');
        const p=await maintenance.provePrePatch({intent,base,build:b,preBackup});
        requireThat(bound(p,intent,b)&&p.snapshot===preBackup?.snapshot&&p.manifestSha256===preBackup?.manifestSha256
          &&sameFields(p,[...unchangedCrypto,'oldServingRolesExact','oldConfigCasReady','offlineRestoreAuthenticated',
            'exactSnapshotConfigAndSource','pinnedCandidateArtifactExact','reviewedTrustedController']),
          'wrap_prepatch_proof_unverified');
        // Journal the uncertain effect BEFORE attempting the private CAS.
        journal('config_cas_pending');patchAttempted=true;
        const result=await maintenance.applyConfigCas({intent,base,build:b});
        requireThat(bound(result,intent,b)&&result.currentConfigId===intent.newConfigId,'wrap_config_patch_unverified');
        journal('config_patched');
        await ops.stageStandbys(b,base);
      },
      verifyStandbys:async (b,base)=>{
        if(await ops.verifyStandbys(b,base)!==true)return false;
        const p=await maintenance.proveStandbyContinuity({intent,base,build:b});
        if(!bound(p,intent,b)||!sameFields(p,standbyFields))return false;
        journal('standby_continuity_verified');
        return true;
      },
      // Existing coordinator calls this after handoff/verify_all and before
      // declaring healthy-new/post-backup. Failure triggers real old rollback.
      verifySingleWorker:async r=>{
        if(await ops.verifySingleWorker(r)!==true)return false;
        if(r.sha!==plan.sha)return true;
        const p=await maintenance.provePromotedContinuity({intent,base:plan.base,build});
        if(!bound(p,intent,build)||!sameFields(p,newFields))return false;
        journal('promoted_continuity_verified');
        return true;
      },
    };
    coordinatorEntered=true;
    const result=await runRelease(plan,{state:heldState,ops:wrapped,clock});
    if(NEW_STATES.has(result.status)){
      const after=await maintenance.provePromotedContinuity({intent,base:plan.base,build});
      requireThat(bound(after,intent,build)&&sameFields(after,newFields),'wrap_final_new_continuity_unverified');
      // Healthy candidate: never revert config merely because backup/history
      // transport is pending. Keep observer paused through receipt recovery and
      // independent authenticated restore; source journal remains authoritative.
      journal(result.status==='verified'?'new_release_verified_restore_pending':'healthy_new_receipt_pending');
      return {...result,maintenanceStatus:'new_configuration_retained',observerResumeAuthorized:false};
    }
    if(OLD_STATES.has(result.status)){
      if(!patchAttempted){
        journal('old_release_unchanged');
        return {...result,maintenanceStatus:'old_configuration_unchanged',observerResumeAuthorized:false};
      }
      // Do not restore a config blindly: old containers keep their immutable
      // original Docker Env. Prove exact old pointers, sole old worker, old
      // config binding and stopped candidates before CAS on app.env.
      const p=await maintenance.proveOldRollback({intent,base:plan.base,build});
      requireThat(bound(p,intent,build)&&sameFields(p,['oldRoleEnvExact','oldPointersExact',
        'soleOldWorker','candidatesStopped','configArtifactKnown']),'wrap_old_rollback_unverified');
      journal('config_restore_cas_pending');
      const restored=await maintenance.restoreConfigCas({intent,base:plan.base,build});
      requireThat(bound(restored,intent,build)&&restored.currentConfigId===intent.oldConfigId
        &&restored.oldRolesAndPrivateConfigExact===true,'wrap_config_restore_unverified');
      journal('old_configuration_restored');
      return {...result,maintenanceStatus:'old_configuration_restored',observerResumeAuthorized:false};
    }
    markUncertain();
    return {...result,maintenanceStatus:'reconciliation_required',observerResumeAuthorized:false};
  }catch(e){
    if(recordStarted){
      if(coordinatorEntered)markUncertain();
      else journal('old_release_unchanged');
    }
    throw e;
  }finally{unlock();}
}
module.exports=Object.freeze({controlledWrap});
