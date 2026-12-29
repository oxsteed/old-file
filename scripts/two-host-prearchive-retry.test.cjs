'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const {eligible,verifyPreserved}=require('./two-host-prearchive-retry.cjs');
const {buildFailureCode,runBuildAdapter}=require('./two-host-auto-release.cjs');
const now=Date.parse('2026-12-29T10:00:00Z'),base={sha:'a'.repeat(40),digest:'sha256:'+'b'.repeat(64),schema:2};
const rec={status:'failed_before_promotion',pendingOperation:null,completed:[],sha:'c'.repeat(40),tree:'d'.repeat(40),base,error:'build_archive_transfer_ssh_transport'};
function readiness(){return Object.fromEntries(['website','api','cloud','mac','worker'].map(k=>[k,base]));}
function facts(){return {sha:rec.sha,tree:rec.tree,base,defaultHead:rec.sha,requiredChecksGreen:true,journalSha256:'e'.repeat(64),
 stage:{path:'builds/auto-'+rec.sha,mode:'0700',ownerVerified:true,entries:[],symlink:false,fingerprint:'f'.repeat(64),producerProcesses:0,proxyProcesses:0},
 candidateImageCount:0,registryManifestCount:0,cloudCandidateContainers:0,macCandidateContainers:0,buildProcesses:0,promotionStarted:false,soleWorkerVerified:true,ordinaryFlightExclusive:true,readiness:readiness(),observedAt:new Date(now).toISOString(),attemptId:'a'.repeat(32)};}
function preservation(p){return {sha:p.sha,attemptId:p.attemptId,preservedStage:p.preservedStage,stageFingerprint:p.stageFingerprint,preservedJournal:p.preservedJournal,journalSha256:p.journalSha256,stagePreservedVerified:true,journalPreservedVerified:true,canonicalStageAbsent:true,newJournalAbsent:true,ordinaryFlightExclusive:true,defaultHead:p.sha,requiredChecksGreen:true,readiness:readiness(),soleWorkerVerified:true,candidateImageCount:0,registryManifestCount:0,cloudCandidateContainers:0,macCandidateContainers:0,buildProcesses:0,archiveProducerProcesses:0,proxyProcesses:0,observedAt:new Date(now).toISOString()};}
test('typed adapter failure reports only allowlisted small machine category',()=>{
 const receipt={status:'build_refused',stage:'archive_transfer',reason:'ssh_transport'};
 assert.equal(buildFailureCode(JSON.stringify(receipt)),'build_archive_transfer_ssh_transport');
 for(const x of [{...receipt,detail:'sensitive'},{...receipt,reason:'sensitive'},{...receipt,stage:'not_known'},'secret'])assert.equal(buildFailureCode(JSON.stringify(x)),null);
 assert.equal(buildFailureCode('x'.repeat(1024)),null);
 assert.throws(()=>runBuildAdapter(rec,'/synthetic/repo',()=>{throw Object.assign(Error('private stderr'),{stdout:JSON.stringify(receipt),stderr:'secret'})}),e=>e.code==='build_archive_transfer_ssh_transport'&&!e.message.includes('secret'));
 assert.throws(()=>runBuildAdapter(rec,'/synthetic/repo',()=>{throw Object.assign(Error('private'),{stdout:'sensitive',stderr:'secret'})}),e=>e.code==='build_adapter_unclassified');
 assert.throws(()=>runBuildAdapter(rec,'/synthetic/repo',()=>{throw Object.assign(Error('private'),{code:'ETIMEDOUT'})}),e=>e.code==='build_adapter_timeout');
 assert.deepEqual(runBuildAdapter(rec,'/synthetic/repo',()=>JSON.stringify({sha:rec.sha})),{sha:rec.sha});
});
test('one retry only for known transient before archive, exact preserved failed stage and journal',()=>{
 const p=eligible(rec,facts(),now);
 assert.equal(p.maxAdditionalAttempts,1);assert.ok(p.preservedStage.includes(rec.sha));assert.notEqual(p.stage,p.preservedStage);
 assert.deepEqual(verifyPreserved(p,preservation(p),now),{sha:rec.sha,tree:rec.tree,base,retryOf:p.attemptId,maxAdditionalAttempts:1});
});
test('unknown generic historical failure, build/publish failure, non-transient startup, completed step and repeat all refuse',()=>{
 for(const change of [{error:'trusted_operation_failed'},{error:'build_cloud_build_timeout'},{error:'build_archive_git_start_startup_or_io'},{error:'build_archive_transfer_git_exit'},{error:'build_archive_transfer_git_repository'},{error:'build_archive_transfer_git_permission'},{error:'build_archive_transfer_git_object'},{error:'build_archive_receive_partial_stream'},{error:'build_archive_receive_stage_exists'},{error:'build_archive_receive_hash_mismatch'},{error:'build_archive_receive_receipt_mismatch'},{error:'build_archive_receive_timeout'},{completed:['build']},{build:{}},{retryOf:'prior'},{pendingOperation:'build'},{status:'rolled_back'}])
  assert.throws(()=>eligible({...rec,...change},facts(),now),/not_known_prearchive_transient/);
});
test('every uncertainty in prearchive evidence prevents retry: partial file, symlink, process, image, registry/container, promotion, worker or stale CI',()=>{
 const changes=[
  e=>e.stage.entries=['source.tar.gz'],e=>e.stage.entries=['source.tar.gz.part'],e=>e.stage.symlink=true,e=>e.stage.mode='0755',e=>e.stage.ownerVerified=false,e=>e.stage.proxyProcesses=1,
  e=>e.stage.producerProcesses=1,e=>e.buildProcesses=1,e=>e.candidateImageCount=1,e=>e.registryManifestCount=1,e=>e.cloudCandidateContainers=1,e=>e.macCandidateContainers=1,
  e=>e.promotionStarted=true,e=>e.soleWorkerVerified=false,e=>e.ordinaryFlightExclusive=false,e=>e.defaultHead='f'.repeat(40),e=>e.requiredChecksGreen=false,e=>e.readiness.mac.sha='0'.repeat(40)
 ];
 for(const change of changes){
  const e=facts();e.readiness.mac={...base};change(e);assert.throws(()=>eligible(rec,e,now),/prearchive_evidence_incomplete/);
 }
 const e=facts();e.observedAt=new Date(now-61000).toISOString();assert.throws(()=>eligible(rec,e,now),/stale_prearchive_evidence/);
});
test('preservation proof is rechecked and cannot discard artifacts or repeat when stage still exists',()=>{
 const p=eligible(rec,facts(),now);
 for(const change of [
  e=>e.stagePreservedVerified=false,e=>e.journalPreservedVerified=false,e=>e.journalSha256='0'.repeat(64),
  e=>e.stageFingerprint='0'.repeat(64),e=>e.canonicalStageAbsent=false,e=>e.newJournalAbsent=false,e=>e.proxyProcesses=1,e=>e.defaultHead='0'.repeat(40),e=>e.candidateImageCount=1
 ]){const e=preservation(p);change(e);assert.throws(()=>verifyPreserved(p,e,now),/preservation_unproven/);}
});
