'use strict';
// Source-only validation of sanitized, independently measured host evidence.
// No filesystem, shell, Docker, launchd, DB, network, credentials or CLI.
// The known installed ordinary bundle is deliberately pinned; any update
// requires fresh independent source inspection and a reviewed new pin.
const PIN=Object.freeze({
  "commit": "50de501eda9900c2942ad5ba56d3a6a5b8fae389",
  "files": {
    "build-two-host-history-image.cjs": "d6723a72fdaf5ac02f4e18b0ecbe74f1aa764a9300a98d33f3d324595cebcfdf",
    "coolify-two-host-history.cjs": "2a62c16282c5814a5c6e4db3e4709f0e9c32d7a60735499a61bb7a2b016354f7",
    "two-host-archive-receiver.py": "3d3d533e5263f5e79545a597577fe5c7748b3538d6a3bdd7415026b9daa0800b",
    "two-host-auto-release.cjs": "e80a5a3df96ff44eebf1154ae78f76a176a5e5f6119bfcf074af07d253ade7f9",
    "two-host-backup-adapter.py": "462e53abb52cc23f1acfc8fe8c3fc0eb2103725279d3ceb074288ddd4b8c2d1d",
    "two-host-build-adapter.py": "4496e1135c8875f2c58da1318a724f86460063be94ddf74f93347e8cdcc3019b",
    "two-host-cloud-build.py": "be0739cf8cbcead33b090af55552a0e7cd100e123b347ccc9c8eb17c0d6604c0",
    "two-host-cloud-runtime.py": "d8645e4450f89d77fbcade890fa726840ac724d55f3f71d65a101ef54fdcc217",
    "two-host-mac-runtime.py": "afb6edc93df889823ab11f5dd7cdc1c83bc86748f56eec4a75b6959d0b2fc303",
    "two-host-registry-push.sh": "58e09240a0fb907e780c19497ed646e9e57432a0fab3a300c5097c41edccec23",
    "two-host-release-coordinator.cjs": "f33748c5d6619bcb1ea1cbd548f466f97a0cf71eb072f239093d7c1c614aa9d3",
    "two-host-release-plan.cjs": "77092498af7bcc570cac9e6c7eafa184d64caab55d0658f17d18fb030131309d",
    "two-host-release-receipt.cjs": "56d22a6dee6844244131228966ca0807b0a6a455b3d230ff7f147598fa542a78",
    "two-host-schema-preflight.py": "3781f54984d66ff9439e947a677f16e5c93494d3a7dacde774331441b33b0dbf",
    "verify-container-shutdown.cjs": "71d85d9b82f476a7a0fddc8423cc2ec9f77ca5a4a8fad3478da0dd7442c9c339",
    "verify-web-release.cjs": "375ea10c2a136d5f680b31bc7ed870dd39932a25f7bcb82bbb124e59de19c589"
  }
});
Object.freeze(PIN.files);
const SHA=/^[a-f0-9]{40}$/,CID=/^[a-f0-9]{64}$/,DIGEST=/^sha256:[a-f0-9]{64}$/;
const SLOTS=['cloudWeb','macWeb','cloudWorker'];
const EDGES=['website','api','cloud-edge','mac-edge','cloud-direct','mac-direct','worker-direct'];
const fail=code=>{throw Object.assign(Error('Pricing host proof refused'),{code:'pricing_host_'+code});};
function exactKeys(a,b){return !!a&&typeof a==='object'&&!Array.isArray(a)&&Object.keys(a).sort().join(',')===[...b].sort().join(',');}
function identity(r){return r&&SHA.test(r.sha)&&DIGEST.test(r.digest)&&DIGEST.test(r.imageId)&&Number.isSafeInteger(r.schema)&&r.schema>0;}
function roleName(r,k){const x=r.sha.slice(0,12);return k==='cloudWeb'?'ox-prod-release-'+x+'-web':k==='macWeb'?'ox-mac-release-'+x+'-web':'ox-prod-release-'+x+'-worker';}
function setSame(a,b){return Array.isArray(a)&&new Set(a).size===a.length&&[...a].sort().join(',')===[...b].sort().join(',');}
function match(r,x,k,id){return r&&x&&x.id===id&&CID.test(id)&&x.name===roleName(r,k)&&x.imageId===r.imageId&&x.sha===r.sha&&x.digest===r.digest&&x.role===(k==='cloudWorker'?'combined':'web')&&x.managed===(k==='cloudWorker')&&x.noPublicPortBinding===true&&x.gatesUnchanged===true;}
function validatePins(p){return p?.commit===PIN.commit&&exactKeys(p.files,Object.keys(PIN.files))&&Object.keys(PIN.files).every(k=>p.files[k]===PIN.files[k]);}
function requireProof(p,context,now){
 if(!context||!CID.test(context.challenge)||!SHA.test(context.tree)||!identity(context.base)||!identity(context.target)||context.target.schema!==context.base.schema+1||context.base.sha===context.target.sha||
  !p||p.challenge!==context.challenge||p.tree!==context.tree||p.baseSha!==context.base.sha||p.baseDigest!==context.base.digest||p.baseSchema!==context.base.schema||p.targetSha!==context.target.sha||p.targetDigest!==context.target.digest||p.targetSchema!==context.target.schema||
  !Number.isSafeInteger(p.observedAtMs)||p.observedAtMs>now||now-p.observedAtMs>10000)fail('binding');
}
function verifyInhibit(p){
 if(!validatePins(p?.installedOrdinaryBundle)||p.launchAgentDisabled!==true||p.launchAgentBootedOut!==true||p.competingObserverAbsent!==true||
  p.pinnedWrapperHashVerified!==true||p.ordinaryFlightOwnerExact!==true||p.stickyInhibitFsynced!==true||p.privateJournalFsynced!==true||
  !Array.isArray(p.controllerOrBuildChildren)||p.controllerOrBuildChildren.length!==0)fail('inhibit');
 return true;
}
function verifyClosed(p,context){
 if(p?.cloudPersistent!==true||p.macPersistent!==true||p.gateAuthVerified!==true||p.oldTcpPairsDrained!==true||!exactKeys(p.probes,EDGES))fail('closure');
 for(const k of EDGES){
  const x=p.probes[k],direct=k.endsWith('-direct');
  if(!x||x.challenge!==context.challenge||x.path!==k||x.freshConnection!==true||x.noOldOrNewAppReachable!==true||
   !(direct?x.outcome==='transport_denied'||(x.outcome==='maintenance_503'&&x.authenticatedGateResponse===true):x.outcome==='maintenance_503'&&x.authenticatedGateResponse===true))fail('ingress');
 }
 return {cloudPersistent:true,macPersistent:true,freshVerification:true,directIsolated:true,ingress:Object.fromEntries(EDGES.map(k=>[k,true]))};
}
function verifyDrain(p,context){
 if(!exactKeys(p?.oldRoles,SLOTS)||!exactKeys(context.oldIds,SLOTS)||new Set(Object.values(context.oldIds)).size!==3)fail('role_inventory');
 for(const k of SLOTS){
  const x=p.oldRoles[k];
  if(!match(context.base,x,k,context.oldIds[k])||x.running!==false||x.restart!=='no'||x.exitCode!==0||x.oom!==false)fail('old_role');
 }
 const census=p.census,zero=['oldProcesses','oldListeners','oldPools','oldSessions','unknownSessions','queuedWrites','inflightRequests','workerLeases','cronLeases','providerInFlight','unreconciledProviderOperations'];
 if(!census||zero.some(k=>census[k]!==0)||census.completeIdentityCoverage!==true||census.providerTraceComplete!==true||census.noUnknownOrphanProviderOperations!==true||
  p.oldMarkerRemovedBeforeStop!==true||p.gracefulStopEvidenceVerified!==true||p.oldAdmissionRevoked!==true)fail('old_drain');
 return {oldRestartDisabled:true,oldAdmissionRevoked:true,gracefulDrainVerified:true,providerTraceComplete:true,old:Object.fromEntries([
  ['processes','oldProcesses'],['listeners','oldListeners'],['pools','oldPools'],['sessions','oldSessions'],...zero.slice(4).map(k=>[k,k])
 ].map(([a,b])=>[a,census[b]]))};
}
function verifyPrivateWorker(p,context,mode){
 const w=p?.newWorker,r=context.target,id=context.newWorkerId;
 if(!match(r,w,'cloudWorker',id)||w.running!==true||w.readinessSha!==r.sha||w.readinessDigest!==r.digest||w.readinessSchema!==r.schema||
  w.readinessMode!==mode||p.oldAbsent!==true||p.workerRoleCensusComplete!==true||!setSame(p.runningCombinedIds,[id]))fail('worker_identity');
 if(mode==='combined-standby'){
  if(w.restart!=='no'||w.activeMarker!==false||!setSame(w.networks,['ox-prod-591-net'])||p.workerAdmissionDisabled!==true||p.providerEgressDisabled!==true||p.noPublicOrDirectIngress!==true)fail('standby');
  return {role:mode,release:{sha:r.sha,digest:r.digest,schema:r.schema},oldAbsent:true,providerEgressDisabled:true,workerAdmissionDisabled:true,restartDisabled:true,noPublicOrDirectIngress:true};
 }
 if(mode!=='combined'||w.activeMarker!==true||w.restart!=='unless-stopped'||!setSame(w.networks,['ox-prod-591-net','ox-prod-591-egress'])||p.workerAdmissionCurrent!==w.name||p.workerAdmissionCandidate!==null||p.soleWorkerLeaseProven!==true)fail('sole_worker');
 return {mode,release:{sha:r.sha,digest:r.digest,schema:r.schema},soleWorker:true,oldAbsent:true};
}
function verifyStoppedOldHostEvidence({evidence,context,now=Date.now()}){
 requireProof(evidence,context,now);
 return Object.freeze({inhibited:verifyInhibit(evidence.inhibit),closure:verifyClosed(evidence.closure,context),drain:verifyDrain(evidence.drain,context)});
}
function verifyPricingWorkerEvidence({evidence,context,mode,now=Date.now()}){
 requireProof(evidence,context,now);
 return Object.freeze(verifyPrivateWorker(evidence.worker,context,mode));
}
module.exports={PIN,verifyStoppedOldHostEvidence,verifyPricingWorkerEvidence};
