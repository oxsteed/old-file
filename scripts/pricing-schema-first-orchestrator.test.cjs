'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const {FILE,CHECKSUM}=require('./pricing-scope-schema-bridge.cjs');
const {runPricingSchemaFirst}=require('./pricing-schema-first-orchestrator.cjs');
const sha=c=>c.repeat(40),hash=c=>c.repeat(64),dig=c=>'sha256:'+hash(c);
const base={sha:sha('a'),digest:dig('a'),schema:1619},target={sha:sha('b'),digest:dig('b'),schema:1620};
const plan={kind:'reviewed_additive_schema_bridge',base,sha:target.sha,tree:sha('c'),migrations:{[FILE]:CHECKSUM},checks:{ok:true,sha:target.sha,required:21,passed:21,failed:[],waiting:[]}};
const approval={ownerApproved:true,scope:'pricing-publication-fence',base,targetSha:target.sha,tree:plan.tree,migrationChecksum:CHECKSUM,
 completeOldStop:true,retainFenceOnRollback:true,controlledWorkerAdmission:true,publicReopenApproved:true,controllerSha:sha('d')};
function fixture(fault={}){
 const trace=[],records=[];let stateValue=null,locked=false,isClosed=false,oldRunning=true,schemaApplied=false,workerAdmitted=false,webs=false;
 const state={acquire(){assert.equal(locked,false);locked=true;return()=>{locked=false;};},read(){return stateValue;},write(v){
  if(fault.journal===v.pendingOperation||fault.journalState===v.status)return false;
  stateValue=structuredClone(v);records.push(stateValue);return true;
 }};
 const ingress=Object.fromEntries(['website','api','cloud-edge','mac-edge','cloud-direct','mac-direct','worker-direct'].map(k=>[k,true]));
 const closed=()=>({cloudPersistent:isClosed,macPersistent:isClosed,freshVerification:true,directIsolated:isClosed,ingress});
 const old=()=>({oldRestartDisabled:!oldRunning,oldAdmissionRevoked:!oldRunning,gracefulDrainVerified:!oldRunning,providerTraceComplete:!fault.provider,
  old:Object.fromEntries(['processes','listeners','pools','sessions','unknownSessions','queuedWrites','inflightRequests','workerLeases','cronLeases','providerInFlight','unreconciledProviderOperations'].map(k=>[k,oldRunning?1:0]))});
 const publicResult=()=>({website:target,api:target,cloud:target,mac:target,worker:target,soleWorker:workerAdmitted,oldAbsent:!oldRunning,noDirectBypass:true});
 const privateResult=()=>({cloud:target,mac:target,worker:target,soleWorker:workerAdmitted,oldAbsent:!oldRunning,directIsolated:isClosed,activationGatesUnchanged:true});
 const backup=sha=>({releaseSha:sha,snapshot:'encrypted-cloud-20261229T000000Z-'+ (sha===base.sha?'a':'b').repeat(36),manifestSha256:hash('c'),cloudVerified:true,macVerified:true,offsiteVerified:true,verifiedAt:fault.staleBackup?'2020-01-01T00:00:00Z':new Date().toISOString(),untrusted:'do not persist'});
 const raw={
  ordinaryInhibited:()=>!fault.notInhibited,defaultProof:()=>({sha:fault.stale?sha('f'):target.sha,tree:plan.tree,checks:plan.checks}),verifyBaseExact:()=>({website:base,api:base,cloud:base,mac:base,worker:base,soleWorker:true,oldAbsent:true,noDirectBypass:true}),
  prebuild:()=>({...target,tree:plan.tree,imageId:dig('c'),architecture:'arm64'}),
  verifyRollbackBridge:()=>({oldCodeSha:base.sha,baseDigest:base.digest,digest:dig('d'),imageId:dig('e'),architecture:'arm64',oldCatalogCount:1619,actualSchemaCount:1620,
   compatibilityManifest:{[FILE]:CHECKSUM},exactOldCode:true,exactOldEntrypoint:true,allRoleRehearsalVerified:!fault.rollback,networkIsolatedRehearsal:true}),
  createBackup:s=>fault.postbackup&&s===target.sha?{...backup(s),offsiteVerified:false}:backup(s),
  verifyPreRestore:(b,r)=>({ok:true,restoreAuthenticated:true,release:r,snapshot:b.snapshot,manifestSha256:b.manifestSha256}),closeIngressAndDisableOldRestart:()=>{isClosed=true;},
  verifyPublicClosure:closed,verifyClosure:closed,drainStopOld:()=>{if(!fault.oldWorker)oldRunning=false;},verifyOldDrain:old,
  captureIndependentBaseline:()=>({ruleDigest:hash('a'),auditDigest:hash('b')}),
  applyExactSchema:({plan:p,approval:a,baseline,operationNonce})=>{
   assert.equal(isClosed,true);assert.equal(oldRunning,false);assert.equal(p.base.schema,1619);assert.equal(p.target.schema,1620);assert.equal(a.target.schema,1620);
   schemaApplied=true;if(fault.unknownCommit)throw Object.assign(Error('private SQL diagnostic'),{code:'pricing_bridge_commit_or_postflight_uncertain'});
   return {ok:true,schemaVerified:true,ruleAndAuditHistoryUnchanged:true,quoteCountUnchanged:true,migrationChecksum:CHECKSUM,functionDigest:hash('e'),base:p.base,target:fault.receiptTarget?{...p.target,digest:dig('f')}:p.target,tree:p.tree,operationNonce:fault.receiptNonce?hash('f'):operationNonce,baselineProof:fault.receiptBaseline?{...baseline,ruleDigest:hash('f')}:baseline,retainedSchemaRollbackRequired:true,observerResumeAuthorized:false};
  },
  stagePrivateCombined:()=>{assert.equal(schemaApplied,true);assert.equal(isClosed,true);assert.equal(oldRunning,false);},
  verifyPrivateCombinedStandby:()=>({role:'combined-standby',release:target,oldAbsent:!oldRunning,providerEgressDisabled:!fault.egress,workerAdmissionDisabled:true,restartDisabled:true,noPublicOrDirectIngress:true}),
  admitSoleNewWorker:()=>{assert.equal(oldRunning,false);assert.equal(isClosed,true);workerAdmitted=true;},
  verifySoleNewWorker:()=>({release:target,soleWorker:workerAdmitted&&!fault.lateWorker,oldAbsent:!oldRunning,mode:'combined'}),
  startPrivateNewWebs:()=>{assert.equal(workerAdmitted,true);assert.equal(isClosed,true);webs=true;},
  verifyPrivateTarget:()=>{assert.equal(webs,true);return privateResult();},
  reopenExactNew:()=>{assert.equal(workerAdmitted,true);assert.equal(oldRunning,false);isClosed=false;if(fault.reopen)throw Error('synthetic ambiguous switch');},
  verifyPublicTarget:()=>fault.public?{...publicResult(),soleWorker:false}:publicResult(),
  recordHistory:()=>{assert.equal(isClosed,false);if(fault.history)throw Error('synthetic dashboard failure');return {verified:true,releaseSha:target.sha,imageDigest:target.digest,schema:target.schema,deploymentId:'synthetic-history'};},
  emergencyClose:()=>{isClosed=true;}
 };
 const measured=new Set(['ordinaryInhibited','defaultProof','verifyBaseExact','verifyRollbackBridge','createBackup','verifyPreRestore','verifyPublicClosure','verifyClosure','verifyOldDrain','captureIndependentBaseline','verifyPrivateCombinedStandby','verifySoleNewWorker','verifyPrivateTarget','verifyPublicTarget','recordHistory']);
 const ops=Object.fromEntries(Object.entries(raw).map(([name,fn])=>[name,async(...args)=>{
  trace.push(name);
  if(!measured.has(name))return fn(...args);
  const context=args.pop(),result=fn(...args);
  return {...context,challenge:fault.replayProof===name?'f'.repeat(64):context.challenge,
    observedAt:fault.staleProof===name?'2020-01-01T00:00:00Z':new Date().toISOString(),result};
 }]));
 return {state,ops,trace,records,last:()=>stateValue,closed:()=>isClosed,locked:()=>locked,schemaApplied:()=>schemaApplied};
}
test('exact schema-first ordering: closure and stopped old, schema proof, isolated combined, new sole worker, private webs, backup, public history',async()=>{
 const f=fixture();const out=await runPricingSchemaFirst(plan,{...f,approval});
 assert.equal(out.status,'verified_keep_ordinary_inhibited');assert.equal(out.schema,1620);assert.equal(out.observerResumeAuthorized,false);
 assert.equal(f.closed(),false);assert.equal(f.locked(),false);
 const order=['prebuild','verifyRollbackBridge','createBackup','verifyPreRestore','closeIngressAndDisableOldRestart','drainStopOld','captureIndependentBaseline','applyExactSchema','stagePrivateCombined','admitSoleNewWorker','startPrivateNewWebs','reopenExactNew','recordHistory'];
 for(let i=1;i<order.length;i++)assert.ok(f.trace.indexOf(order[i-1])<f.trace.indexOf(order[i]),order[i]);
 assert.equal(f.trace.filter(x=>x==='createBackup').length,2);assert.equal(f.last().postBackup.untrusted,undefined);
 assert.ok(f.records.every(r=>r.observerResumeAuthorized===false));
});
test('stale default, missing authorization and unproved rollback artifact refuse before closure',async()=>{
 for(const fault of [{stale:true},{rollback:true},{notInhibited:true}]){
  const f=fixture(fault);const r=await runPricingSchemaFirst(plan,{...f,approval});
  assert.equal(r.status,'reconciliation_required_keep_closed');assert.ok(!f.trace.includes('closeIngressAndDisableOldRestart'));
 }
 const f=fixture();await assert.rejects(runPricingSchemaFirst(plan,{...f,approval:{...approval,publicReopenApproved:false}}),{code:'pricing_rollout_approval'});assert.deepEqual(f.trace,[]);
});
test('old worker or provider trace uncertainty prevents any schema or worker admission',async()=>{
 for(const fault of [{oldWorker:true},{provider:true}]){
  const f=fixture(fault);const r=await runPricingSchemaFirst(plan,{...f,approval});
  assert.equal(r.status,'reconciliation_required_keep_closed');assert.equal(f.closed(),true);
  assert.ok(!f.trace.includes('applyExactSchema'));assert.ok(!f.trace.includes('admitSoleNewWorker'));assert.ok(!f.trace.includes('reopenExactNew'));
 }
});
test('ambiguous COMMIT remains closed, no schema retry, rollback, new stage or reopen',async()=>{
 const f=fixture({unknownCommit:true});const r=await runPricingSchemaFirst(plan,{...f,approval});
 assert.equal(r.status,'reconciliation_required_keep_closed');assert.equal(f.schemaApplied(),true);assert.equal(f.closed(),true);
 assert.equal(f.trace.filter(x=>x==='applyExactSchema').length,1);assert.ok(!f.trace.includes('stagePrivateCombined'));assert.ok(!f.trace.includes('reopenExactNew'));
 assert.equal(f.last().schemaAttempted,true);assert.equal(f.last().error,'pricing_bridge_commit_or_postflight_uncertain');
});
test('standby egress or postbackup failure remains closed; no automatic reopen',async()=>{
 for(const fault of [{egress:true},{postbackup:true}]){
  const f=fixture(fault);const r=await runPricingSchemaFirst(plan,{...f,approval});
  assert.equal(r.status,'reconciliation_required_keep_closed');assert.equal(f.closed(),true);assert.ok(!f.trace.includes('reopenExactNew'));
 }
});
test('ambiguous reopen or failed public proof re-closes; verified target with failed history stays healthy but inhibited',async()=>{
 for(const fault of [{reopen:true},{public:true}]){
  const f=fixture(fault);const r=await runPricingSchemaFirst(plan,{...f,approval});
  assert.equal(r.status,'reconciliation_required_keep_closed');assert.equal(f.closed(),true);assert.ok(f.trace.includes('emergencyClose'));
 }
 const f=fixture({history:true});const r=await runPricingSchemaFirst(plan,{...f,approval});
 assert.equal(r.status,'healthy_target_history_pending');assert.equal(r.observerResumeAuthorized,false);assert.equal(f.closed(),false);assert.ok(!f.trace.includes('emergencyClose'));
});
test('journal failure after opening re-closes even if journal unavailable; previous residue refuses replay',async()=>{
 const f=fixture({journalState:'healthy_target_history_pending'});
 await assert.rejects(runPricingSchemaFirst(plan,{...f,approval}),{code:'pricing_rollout_journal_reconciliation_required'});
 assert.equal(f.closed(),true);assert.ok(f.trace.includes('emergencyClose'));
 const g=fixture();await runPricingSchemaFirst(plan,{...g,approval});
 await assert.rejects(runPricingSchemaFirst(plan,{...g,approval}),{code:'pricing_rollout_prior_reconciliation'});
});

test('receipt target, nonce or baseline mismatch and stale/replayed proof do not complete stage or reopen',async()=>{
 for(const fault of [{receiptTarget:true},{receiptNonce:true},{receiptBaseline:true}]){
  const f=fixture(fault);const r=await runPricingSchemaFirst(plan,{...f,approval});
  assert.equal(r.status,'reconciliation_required_keep_closed');assert.equal(f.closed(),true);
  assert.ok(!f.last().completed.includes('apply_exact_schema_transaction'));assert.ok(!f.trace.includes('stagePrivateCombined'));
 }
 for(const fault of [{replayProof:'verifyPrivateCombinedStandby'},{staleProof:'verifyPrivateCombinedStandby'}]){
  const f=fixture(fault);await runPricingSchemaFirst(plan,{...f,approval});assert.equal(f.closed(),true);
  assert.ok(!f.last().completed.includes('verify_combined_standby'));assert.ok(!f.trace.includes('admitSoleNewWorker'));
 }
});
test('late sole-worker proof and stale backup refuse completion and never reopen',async()=>{
 for(const [fault,step] of [[{lateWorker:true},'verify_sole_new_worker'],[{postbackup:true},'postbackup_under_closure'],[{staleBackup:true},'prebackup']]){
  const f=fixture(fault);await runPricingSchemaFirst(plan,{...f,approval});
  assert.ok(!f.last().completed.includes(step));assert.ok(!f.trace.includes('reopenExactNew'));
 }
});
