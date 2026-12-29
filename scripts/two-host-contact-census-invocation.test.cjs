'use strict';
process.env.NODE_ENV='test';
const {test}=require('node:test'),assert=require('node:assert/strict');
const {runTrustedCensusInvocation,testOnly}=require('./two-host-contact-census-invocation.cjs');
const time=Date.parse('2026-12-29T17:00:00.000Z');
let seq=0;
function plan(){return {
 action:'read-only-users-contact-integrity-census',operationId:'operation-fixture-'+String(++seq).padStart(5,'0'),
 approvalId:'approval-fixture-00001',releaseSha:'a'.repeat(40),releaseTree:'b'.repeat(40),
 imageDigest:'sha256:'+'c'.repeat(64),schemaCount:1619,dbScopeId:'db-scope-fixture-00001',
 roleClass:'existing-restricted-read-only',
};}
function report(){
 const counts=Object.fromEntries(testOnly.countFields.map(k=>[k,0]));
 Object.assign(counts,{activeRows:16,deletedRows:1,missingPairs:25,repairableRows:16});
 return {version:'users-contact-configured-census-v1',readOnly:true,scopeVerified:true,censusComplete:true,
  counts,diagnostics:Object.fromEntries(testOnly.diagnosticFields.map(k=>[k,0])),
  blockersPresent:false,strictReadiness:false,activationChanged:false,productionAuthorized:false};
}
function fixture(changes={}){
 const intent=plan(),calls=[],contextId='context-fixture-exact-00001';
 const approval={...intent,evidenceKind:'synthetic-owner-approval',approved:true,
  notBefore:'2026-12-29T16:55:00.000Z',expiresAt:'2026-12-29T17:20:00.000Z',
  repairAuthorized:false,keyChangeAuthorized:false,writeAuthorized:false};
 const scope=phase=>({...intent,evidenceKind:'synthetic-scope-attestation',phase,contextId,
  ...Object.fromEntries(testOnly.proofFields.map(k=>[k,true]))});
 const adapters={
  acquireExclusiveProof:async()=>{calls.push('lock');return()=>{calls.push('unlock');};},
  verifyOwnerApproval:async()=>{calls.push('approval');return {...approval,...changes.approval};},
  proveScope:async(_,phase)=>{calls.push(phase);return {...scope(phase),...changes[phase]};},
  claimApprovalOnce:async()=>{calls.push('claim');return {evidenceKind:'synthetic-approval-claim',
    operationId:intent.operationId,approvalId:intent.approvalId,contextId,claimedOnce:true,...changes.claim};},
  takeExactlyOneSnapshot:async()=>{calls.push('snapshot');return {evidenceKind:'synthetic-read-only-snapshot',
    operationId:intent.operationId,contextId,report:changes.report??report(),...changes.snapshot};},
  ...changes.adapters,
 };
 return {intent,adapters,calls,run:()=>testOnly.run(intent,{adapters,clock:()=>time})};
}
test('live entrypoint remains unavailable and synthetic receipt cannot claim actual owner/fleet evidence',async()=>{
 await assert.rejects(runTrustedCensusInvocation(),{code:'contact_census_invocation_owner_live_inactive'});
 const f=fixture(),out=await f.run();
 assert.deepEqual(f.calls,['lock','approval','before','claim','snapshot','after','approval','unlock']);
 assert.equal(out.counts.missingPairs,25);assert.equal(out.evidenceKind,'synthetic-contract-only');
 assert.equal(out.actualOwnerEvidenceVerified,false);assert.equal(out.actualFleetEvidenceVerified,false);
 assert.equal(out.liveInvocation,false);assert.equal(out.strictReadiness,false);assert.equal(out.productionAuthorized,false);
 for(const value of Object.values(f.intent))if(typeof value==='string')assert(!JSON.stringify(out).includes(value));
 assert(!JSON.stringify(out).includes('context-fixture-exact-00001'));
 await assert.rejects(f.run(),{code:'contact_census_invocation_operation_replay'});
 assert.equal(f.calls.filter(k=>k==='snapshot').length,1);
});
test('missing/expired/wrong owner or write scope refuses before snapshot',async()=>{
 for(const approval of [{approved:false},{expiresAt:'2026-12-29T16:59:59.000Z'},
   {releaseSha:'d'.repeat(40)},{writeAuthorized:true},{repairAuthorized:true},{keyChangeAuthorized:true},
   {evidenceKind:'actual-owner-approval'},{approvalId:'approval-other-00001'}]){
  const f=fixture({approval});await assert.rejects(f.run(),/refused/);
  assert(!f.calls.includes('snapshot'));assert.equal(f.calls.at(-1),'unlock');
 }
});
test('bad actual fleet, owner package, key context, direct DB or schema proof refuses before snapshot',async()=>{
 for(const field of testOnly.proofFields){
  const f=fixture({before:{[field]:false}});await assert.rejects(f.run(),{code:'contact_census_invocation_scope_attestation'});
  assert(!f.calls.includes('snapshot'));assert.equal(f.calls.at(-1),'unlock');
 }
 const f=fixture({claim:{claimedOnce:false}});
 await assert.rejects(f.run(),{code:'contact_census_invocation_approval_claim'});assert(!f.calls.includes('snapshot'));
});
test('unexpected output data, bogus counters or forged scope never returned, exactly one snapshot',async()=>{
 const huge=report();huge.counts.activeRows=1001;
 const bad=report();bad.counts.missingPairs=33;
 const extra=report();extra.counts.rowId='not-a-public-count';
 const probe=report();probe.blindIndexProbe='must-not-print';
 const malformed=report();malformed.diagnostics.malformedCipher=1;
 const active=report();active.productionAuthorized=true;
 for(const r of [huge,bad,extra,probe,malformed,active]){
  const f=fixture({report:r});await assert.rejects(f.run(),e=>e.code.startsWith('contact_census_invocation_')&&!e.message.includes('must-not-print'));
  assert.equal(f.calls.filter(k=>k==='snapshot').length,1);assert.equal(f.calls.at(-1),'unlock');
  await assert.rejects(f.run(),{code:'contact_census_invocation_operation_replay'});
 }
 const f=fixture({snapshot:{contextId:'context-fixture-wrong-00001'}});
 await assert.rejects(f.run(),{code:'contact_census_invocation_snapshot_binding'});
});
test('post-snapshot drift or scope mismatch fails closed and does not rerun snapshot',async()=>{
 for(const after of [{contextId:'context-fixture-changed-00001'},{currentContactKeyContextExact:false},{directAuthoritativeDbIdentityExact:false}]){
  const f=fixture({after});await assert.rejects(f.run(),{code:'contact_census_invocation_scope_attestation'});
  assert.equal(f.calls.filter(k=>k==='snapshot').length,1);assert.equal(f.calls.at(-1),'unlock');
  await assert.rejects(f.run(),{code:'contact_census_invocation_operation_replay'});
 }
});
test('adapter raw failure text and unlock error are suppressed',async()=>{
 const f=fixture({adapters:{takeExactlyOneSnapshot:async()=>{throw Object.assign(Error('private raw material'),{code:'contact_census_invocation_leak-secret'});}}});
 await assert.rejects(f.run(),e=>e.code==='contact_census_invocation_adapter_refused'&&!e.message.includes('private'));
 const g=fixture({adapters:{acquireExclusiveProof:async()=>()=>{throw Error('private unlock details');}}});
 await assert.rejects(g.run(),{code:'contact_census_invocation_lock_release_failed'});
});
