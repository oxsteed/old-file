'use strict';
// A Coolify history resource is a small, private receipt viewer, not a second
// production controller, app instance, database, or worker. A green record
// can only be issued by the release coordinator after actual rollout proof.
const {exactServing}=require('./two-host-release-plan.cjs');
const SHA=/^[a-f0-9]{40}$/;const HASH=/^[a-f0-9]{64}$/;const DIGEST=/^sha256:[a-f0-9]{64}$/;
const BACKUP=/^encrypted-cloud-\d{8}T\d{6}Z-[a-f0-9-]{36}$/;
const failure=()=>{throw Error('release receipt refused');};
function verifiedReceipt({build,checks,readiness,backup,finishedAt,baseline=false}){
 const live=exactServing(readiness);
 if(!build||!SHA.test(build.sha)||!SHA.test(build.tree)||!DIGEST.test(build.digest)||build.architecture!=='arm64'||
    build.sha!==live.sha||build.digest!==live.digest||
    !checks||checks.ok!==true||checks.sha!==build.sha||checks.passed!==checks.required||checks.required<21||
    !Array.isArray(checks.failed)||checks.failed.length||!Array.isArray(checks.waiting)||checks.waiting.length||
    !backup||!BACKUP.test(backup.snapshot)||!HASH.test(backup.manifestSha256)||backup.releaseSha!==build.sha||
    backup.cloudVerified!==true||backup.macVerified!==true||backup.offsiteVerified!==true||
    !Number.isFinite(Date.parse(finishedAt))||!Number.isFinite(Date.parse(backup.verifiedAt))||Date.parse(backup.verifiedAt)>Date.parse(finishedAt))
  failure();
 return Object.freeze({
  version:1,kind:baseline?'adopted_verified_baseline':'verified_two_origin_release',status:'verified',
  releaseSha:build.sha,tree:build.tree,imageDigest:build.digest,architecture:'arm64',
  schema:live.schema,requiredChecks:checks.required,
  originModes:{cloud:'delegated',mac:'delegated',worker:'combined'},
  encryptedBackup:{snapshot:backup.snapshot,manifestSha256:backup.manifestSha256,cloud:true,mac:true,offsite:true},
  finishedAt,
 });
}
function validateReceipt(r){
 if(!r||r.version!==1||!['adopted_verified_baseline','verified_two_origin_release'].includes(r.kind)||
    r.status!=='verified'||!SHA.test(r.releaseSha)||!SHA.test(r.tree)||!DIGEST.test(r.imageDigest)||r.architecture!=='arm64'||
    !Number.isSafeInteger(r.schema)||r.schema<=0||!Number.isSafeInteger(r.requiredChecks)||r.requiredChecks<21||
    r.originModes?.cloud!=='delegated'||r.originModes?.mac!=='delegated'||r.originModes?.worker!=='combined'||
    !BACKUP.test(r.encryptedBackup?.snapshot)||!HASH.test(r.encryptedBackup?.manifestSha256)||
    r.encryptedBackup.cloud!==true||r.encryptedBackup.mac!==true||r.encryptedBackup.offsite!==true||
    !Number.isFinite(Date.parse(r.finishedAt)))failure();
 return r;
}
module.exports={verifiedReceipt,validateReceipt};
