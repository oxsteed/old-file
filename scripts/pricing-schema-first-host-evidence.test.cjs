'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const {PIN,verifyStoppedOldHostEvidence,verifyPricingWorkerEvidence}=require('./pricing-schema-first-host-evidence.cjs');
const h=c=>c.repeat(64),s=c=>c.repeat(40),d=c=>'sha256:'+h(c);
const now=Date.now(),base={sha:s('a'),digest:d('a'),imageId:d('c'),schema:1619},target={sha:s('b'),digest:d('b'),imageId:d('d'),schema:1620};
const context={challenge:h('1'),tree:s('e'),base,target,oldIds:{cloudWeb:h('2'),macWeb:h('3'),cloudWorker:h('4')},newWorkerId:h('5')};
function fixture(){
 const e={challenge:context.challenge,tree:context.tree,baseSha:base.sha,baseDigest:base.digest,baseSchema:base.schema,targetSha:target.sha,targetDigest:target.digest,targetSchema:target.schema,observedAtMs:now,
 inhibit:{installedOrdinaryBundle:structuredClone(PIN),launchAgentDisabled:true,launchAgentBootedOut:true,competingObserverAbsent:true,pinnedWrapperHashVerified:true,ordinaryFlightOwnerExact:true,stickyInhibitFsynced:true,privateJournalFsynced:true,controllerOrBuildChildren:[]},
 closure:{cloudPersistent:true,macPersistent:true,gateAuthVerified:true,oldTcpPairsDrained:true,probes:Object.fromEntries(['website','api','cloud-edge','mac-edge','cloud-direct','mac-direct','worker-direct'].map(k=>[k,{challenge:context.challenge,path:k,freshConnection:true,noOldOrNewAppReachable:true,outcome:k.endsWith('-direct')?'transport_denied':'maintenance_503',authenticatedGateResponse:true}]))},
 drain:{oldRoles:Object.fromEntries(Object.entries(context.oldIds).map(([k,id])=>[k,{id,name:k==='macWeb'?'ox-mac-release-'+base.sha.slice(0,12)+'-web':'ox-prod-release-'+base.sha.slice(0,12)+(k==='cloudWorker'?'-worker':'-web'),imageId:base.imageId,sha:base.sha,digest:base.digest,role:k==='cloudWorker'?'combined':'web',managed:k==='cloudWorker',noPublicPortBinding:true,gatesUnchanged:true,running:false,restart:'no',exitCode:0,oom:false}])),
 census:{...Object.fromEntries(['oldProcesses','oldListeners','oldPools','oldSessions','unknownSessions','queuedWrites','inflightRequests','workerLeases','cronLeases','providerInFlight','unreconciledProviderOperations'].map(k=>[k,0])),completeIdentityCoverage:true,providerTraceComplete:true,noUnknownOrphanProviderOperations:true},oldMarkerRemovedBeforeStop:true,gracefulStopEvidenceVerified:true,oldAdmissionRevoked:true},
 worker:{oldAbsent:true,workerRoleCensusComplete:true,runningCombinedIds:[context.newWorkerId],workerAdmissionDisabled:true,providerEgressDisabled:true,noPublicOrDirectIngress:true,
 newWorker:{id:context.newWorkerId,name:'ox-prod-release-'+target.sha.slice(0,12)+'-worker',imageId:target.imageId,sha:target.sha,digest:target.digest,role:'combined',managed:true,noPublicPortBinding:true,gatesUnchanged:true,running:true,readinessSha:target.sha,readinessDigest:target.digest,readinessSchema:target.schema,readinessMode:'combined-standby',restart:'no',activeMarker:false,networks:['ox-prod-591-net']}}
 };
 return e;
}
const verify=evidence=>verifyStoppedOldHostEvidence({evidence,context,now});
test('exact pinned ordinary source, persistent seven-path closure and exact stopped old identities',()=>{
 const r=verify(fixture());assert.equal(r.inhibited,true);assert.equal(Object.keys(r.closure.ingress).length,7);assert.ok(Object.values(r.drain.old).every(n=>n===0));
});
test('wrong pin, old process or unverifiable stop/readiness/provider census fail closed',()=>{
 for(const mutate of [e=>{e.inhibit.installedOrdinaryBundle.files['two-host-auto-release.cjs']=h('f');},e=>{e.inhibit.controllerOrBuildChildren=[123];},
  e=>{e.drain.oldRoles.cloudWorker.running=true;},e=>{e.drain.oldRoles.macWeb.id=h('f');},e=>{e.drain.oldRoles.cloudWeb.exitCode=137;},e=>{e.drain.census.unknownSessions=1;},e=>{e.drain.census.providerTraceComplete=false;}]){
  const e=fixture();mutate(e);assert.throws(()=>verify(e),/Pricing host proof refused/);
 }
});
test('stale or reused gate receipt, missing direct path and stale target fail closed',()=>{
 for(const mutate of [e=>{e.observedAtMs=now-10001;},e=>{e.targetSchema=1619;},e=>{e.closure.probes['cloud-direct'].challenge=h('f');},e=>{delete e.closure.probes['worker-direct'];},e=>{e.closure.probes.website.authenticatedGateResponse=false;},e=>{e.closure.oldTcpPairsDrained=false;}]){
  const e=fixture();mutate(e);assert.throws(()=>verify(e),/Pricing host proof refused/);
 }
});
test('isolated exact combined standby and active sole worker proofs distinguish admission',()=>{
 const e=fixture(),verifyMode=mode=>verifyPricingWorkerEvidence({evidence:e,context,mode,now});
 assert.equal(verifyMode('combined-standby').oldAbsent,true);
 e.worker.runningCombinedIds.push(h('f'));assert.throws(()=>verifyMode('combined-standby'),/Pricing host proof refused/);e.worker.runningCombinedIds.pop();
 e.worker.newWorker.activeMarker=true;assert.throws(()=>verifyMode('combined-standby'),/Pricing host proof refused/);
 Object.assign(e.worker.newWorker,{readinessMode:'combined',restart:'unless-stopped',networks:['ox-prod-591-net','ox-prod-591-egress']});
 Object.assign(e.worker,{workerAdmissionCurrent:e.worker.newWorker.name,workerAdmissionCandidate:null,soleWorkerLeaseProven:true});
 assert.equal(verifyMode('combined').soleWorker,true);
 e.worker.soleWorkerLeaseProven=false;assert.throws(()=>verifyMode('combined'),/Pricing host proof refused/);
});
