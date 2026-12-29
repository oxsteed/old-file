'use strict';
// Source-only retry eligibility and preservation contract. This does not
// inspect live state, move stages/journals or invoke a deployment. Only a
// separately pinned host adapter can produce measured facts for this contract.
const SHA=/^[a-f0-9]{40}$/,DIGEST=/^sha256:[a-f0-9]{64}$/,HASH=/^[a-f0-9]{64}$/;
const TRANSIENT=new Set(['build_archive_stage_timeout','build_archive_stage_ssh_transport','build_archive_transfer_timeout','build_archive_transfer_ssh_transport']);
const ENDPOINTS=['website','api','cloud','mac','worker'];
function refusal(code){throw Object.assign(Error('Prearchive retry refused: '+code),{code});}
function same(a,b){return a&&b&&SHA.test(a.sha)&&SHA.test(b.sha)&&DIGEST.test(a.digest)&&DIGEST.test(b.digest)&&a.sha===b.sha&&a.digest===b.digest&&Number.isSafeInteger(a.schema)&&a.schema>0&&a.schema===b.schema;}
function eligible(record,evidence,now=Date.now()){
 if(!record||record.status!=='failed_before_promotion'||record.pendingOperation!==null||
  !Array.isArray(record.completed)||record.completed.length!==0||record.build!==undefined||
  !SHA.test(record.sha)||!SHA.test(record.tree)||!TRANSIENT.has(record.error)||
  record.retryOf!==undefined)refusal('not_known_prearchive_transient');
 if(!evidence||evidence.sha!==record.sha||evidence.tree!==record.tree||
  !same(evidence.base,record.base)||evidence.defaultHead!==record.sha||evidence.requiredChecksGreen!==true||
  !HASH.test(evidence.journalSha256)||!HASH.test(evidence.stage?.fingerprint)||
  evidence.stage?.path!=='builds/auto-'+record.sha||evidence.stage?.mode!=='0700'||evidence.stage?.ownerVerified!==true||
  !Array.isArray(evidence.stage?.entries)||evidence.stage.entries.length!==0||
  evidence.stage?.symlink!==false||evidence.stage?.producerProcesses!==0||evidence.stage?.proxyProcesses!==0||
  evidence.candidateImageCount!==0||evidence.registryManifestCount!==0||
  evidence.cloudCandidateContainers!==0||evidence.macCandidateContainers!==0||
  evidence.buildProcesses!==0||evidence.promotionStarted!==false||evidence.soleWorkerVerified!==true||
  evidence.ordinaryFlightExclusive!==true||
  !evidence.readiness||!ENDPOINTS.every(k=>same(evidence.readiness[k],record.base)))refusal('prearchive_evidence_incomplete');
 const observed=Date.parse(evidence.observedAt);
 if(!Number.isFinite(observed)||observed>now||now-observed>60000)refusal('stale_prearchive_evidence');
 const attemptId=evidence.attemptId;
 if(typeof attemptId!=='string'||!/^[a-f0-9]{32}$/.test(attemptId))refusal('attempt_identity');
 return {sha:record.sha,tree:record.tree,base:record.base,attemptId,
  stage:'builds/auto-'+record.sha,
  preservedStage:'builds/failed-auto-'+record.sha+'-'+attemptId,
  journalSha256:evidence.journalSha256,stageFingerprint:evidence.stage.fingerprint,
  preservedJournal:'failed-attempt-'+record.sha+'-'+attemptId+'.json',
  maxAdditionalAttempts:1};
}
function verifyPreserved(plan,proof,now=Date.now()){
 if(!proof||proof.sha!==plan.sha||proof.attemptId!==plan.attemptId||
  proof.preservedStage!==plan.preservedStage||proof.stageFingerprint!==plan.stageFingerprint||
  proof.preservedJournal!==plan.preservedJournal||proof.journalSha256!==plan.journalSha256||
  proof.stagePreservedVerified!==true||proof.journalPreservedVerified!==true||
  proof.canonicalStageAbsent!==true||proof.newJournalAbsent!==true||proof.ordinaryFlightExclusive!==true||
  proof.defaultHead!==plan.sha||proof.requiredChecksGreen!==true||
  !proof.readiness||!ENDPOINTS.every(k=>same(proof.readiness[k],plan.base))||
  proof.soleWorkerVerified!==true||proof.candidateImageCount!==0||proof.registryManifestCount!==0||
  proof.cloudCandidateContainers!==0||proof.macCandidateContainers!==0||proof.buildProcesses!==0||
  proof.archiveProducerProcesses!==0||proof.proxyProcesses!==0)refusal('preservation_unproven');
 const observed=Date.parse(proof.observedAt);
 if(!Number.isFinite(observed)||observed>now||now-observed>60000)refusal('stale_preservation_evidence');
 return {sha:plan.sha,tree:plan.tree,base:plan.base,retryOf:plan.attemptId,maxAdditionalAttempts:1};
}
module.exports={eligible,verifyPreserved};
