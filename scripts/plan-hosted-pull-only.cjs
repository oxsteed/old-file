'use strict';
// This module is a dry-run planner, not an installer or deployment command.
// Its injected observations must eventually come from a reviewed local
// authority receiver. No injected boolean is operational authorization.
const fs=require('node:fs');
const path=require('node:path');
const UUID='tdrapz1vvcoftfwsk7fcdq0h';
const SHA=/^[a-f0-9]{40}$/;
const DIGEST=/^sha256:[a-f0-9]{64}$/;
function need(v,message){if(!v)throw Error(message);}
function planDryRun({candidate,current,rollback,authority,schema,backup,browserParity}){
  need(candidate?.readOnly===true&&candidate.productionAuthorized===false&&candidate.pullVerified===true&&candidate.attestationsVerified===true&&candidate.privatePackageVerified===true
    &&SHA.test(candidate.gitSha)&&DIGEST.test(candidate.digest)&&DIGEST.test(candidate.configId)
    &&candidate.reference==='ghcr.io/oxsteed/old-file-web-private@'+candidate.digest,'Candidate immutable receipt is unverified');
  need(current?.resourceUuid===UUID&&SHA.test(current.gitSha)&&DIGEST.test(current.configId)
    &&current.publicReady===true&&current.privateReady===true&&current.role==='combined'&&current.workerOwners===1,'Current combined runtime is unverified');
  need(rollback?.configId===current.configId&&rollback.gitSha===current.gitSha
    &&rollback.localImageVerified===true&&rollback.pinned===true,'Exact retained rollback identity is unverified');
  need(schema?.candidateSha===candidate.gitSha&&schema.sourceSha===current.gitSha
    &&schema.checksumVerified===schema.appliedMigrations&&schema.appliedMigrations>0
    &&schema.pending===0&&schema.unexpected===0&&schema.changed===0&&schema.incomplete===0
    &&schema.duplicate===0&&schema.legacyUnverified===0,'Exact same-schema proof is required');
  need(backup?.sourceSha===current.gitSha&&backup.encrypted===true&&backup.offsiteVerified===true
    &&backup.restoreVerified===true&&DIGEST.test(backup.receiptDigest),'Authenticated recoverable backup is required');
  need(browserParity?.sourceSha===current.gitSha&&browserParity.targetSha===candidate.gitSha
    &&browserParity.buildProfile===candidate.buildProfile&&browserParity.allowlistedBrowserFeaturesEquivalent===true
    &&browserParity.noPrivateBuildInputs===true&&DIGEST.test(browserParity.receiptDigest),
    'Browser-public configuration parity must be independently verified');
  // Do not synthesize a lock path or infer old native trigger has stopped.
  if(authority?.provisioned!==true||authority.nativeAutoDeployDisabled!==true||authority.nativeQueueEmpty!==true
    ||authority.localReleaseMutexVerified!==true||authority.noCompetingController!==true)
    return {status:'blocked_native_authority_not_transferred',productionAuthorized:false,promotionPerformed:false};
  if(current.managedWorker!==true||authority.stablePrivateRouteVerified!==true||authority.workerHandoffVerified!==true)
    return {status:'blocked_combined_transition_not_rehearsed',productionAuthorized:false,promotionPerformed:false};
  return {status:'dry_run_ready_for_separate_owner_cutover_review',currentSha:current.gitSha,
    targetSha:candidate.gitSha,targetReference:candidate.reference,rollbackConfig:rollback.configId,
    resourceUuid:UUID,productionAuthorized:false,promotionPerformed:false};
}
// One provisioned mutex only. No stale deletion, takeover, directory creation
// or lock-path discovery. A real receiver supplies exact owner/private path
// from an independently reviewed installation. This primitive is only tested
// with disposable fixture paths; no operational entrypoint invokes it.
function withProvisionedMutex(lock,action){
  need(path.isAbsolute(lock)&&typeof action==='function','Explicit absolute mutex path required');
  const dir=fs.lstatSync(path.dirname(lock));
  need(dir.isDirectory()&&!dir.isSymbolicLink()&&dir.uid===process.getuid()&&(dir.mode&0o077)===0,
    'Mutex parent must be an approved private owner directory');
  let fd;
  try{fd=fs.openSync(lock,fs.constants.O_WRONLY|fs.constants.O_CREAT|fs.constants.O_EXCL|fs.constants.O_NOFOLLOW,0o600);}
  catch{throw Error('Release mutex unavailable; no stale removal or second controller');}
  const stat=fs.fstatSync(fd);
  try{
    fs.writeFileSync(fd,JSON.stringify({version:1,pid:process.pid,kind:'dry-run-only'})+'\n');
    fs.fsyncSync(fd);
    const result=action();
    need(!result?.then,'Mutex callback must complete synchronously');
    return result;
  }finally{
    fs.closeSync(fd);
    const after=fs.lstatSync(lock);
    need(after.dev===stat.dev&&after.ino===stat.ino,'Mutex ownership changed; leave untouched');
    fs.unlinkSync(lock);
  }
}
module.exports={planDryRun,withProvisionedMutex};
