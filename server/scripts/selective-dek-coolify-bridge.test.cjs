'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const {verifyTransitionMetadata,verifyMutationReceipt,applyCoolifySelectiveDekRing}=require('./selectiveDekCoolifyOwnerBridge.cjs');
const sha=b=>crypto.createHash('sha256').update(b).digest('hex');
const original=Buffer.from('synthetic-original-keyring'),compatibility=Buffer.from('synthetic-compatibility-keyring'),active=Buffer.from('synthetic-active-keyring');
const ringDigests={original:sha(original),compatibility:sha(compatibility),active:sha(active)};
const packageSha='a'.repeat(64),refused={code:'selective_dek_coolify_bridge_refused'};
function pre(value=original){return {snapshot_sha256:'b'.repeat(64),production_row_id:42,
 production_raw_value_sha256:'c'.repeat(64),production_wrapped_value_sha256:sha(value),environment_rows:17,preview_present:true,existing_runtime_only_literal:true,production_is_shown_once:false};}
function post(value=compatibility){return {...pre(value),snapshot_sha256:'d'.repeat(64),production_raw_value_sha256:'e'.repeat(64),
 production_keyring_verified:true,preview_rows_unchanged:true,unrelated_environment_rows_unchanged:true,runtime_restart_verified:false,
 external_writer_fence_verified:false,owner_authority_verified:false};}
function input(phase='compatibility',currentRingBytes=original,candidateRingBytes=compatibility){
 return {phase,ringDigests,before:pre(currentRingBytes),expectedPackageSha256:packageSha,actualPackageSha256:packageSha,currentRingBytes,candidateRingBytes};
}
test('exact phase map and wrapped value CAS, metadata only and no authority',()=>{
 for(const [phase,from,to] of [['compatibility',original,compatibility],['active',compatibility,active],['rollback-compatibility',active,compatibility]]){
  const i=input(phase,from,to),plan=verifyTransitionMetadata(i);
  assert.equal(plan.mutationAuthorized,false);assert.equal(plan.expectedWrappedValueSha256,sha(from));assert.equal(plan.expectedCandidateSha256,sha(to));
  assert(!JSON.stringify(plan).includes('synthetic-'));
  const receipt=verifyMutationReceipt({before:i.before,after:post(to),plan});
  assert.equal(receipt.configurationReceiptConsistent,true);assert.equal(receipt.runtimeRestartVerified,false);assert.equal(receipt.ownerAuthorityVerified,false);
 }
});
test('wrong phase/source/package/value, changed metadata or unsafe original rollback refused',()=>{
 for(const mutate of [
  i=>({...i,phase:'rollback-original'}),i=>({...i,currentRingBytes:active}),i=>({...i,candidateRingBytes:active}),
  i=>({...i,actualPackageSha256:'f'.repeat(64)}),i=>({...i,before:{...i.before,production_row_id:0}}),
  i=>({...i,before:{...i.before,expected:'extra'}}),i=>({...i,ringDigests:{...ringDigests,active:ringDigests.original}}),
  i=>({...i,before:{...i.before,existing_runtime_only_literal:false}}),
 ])assert.throws(()=>verifyTransitionMetadata(mutate(input())),refused);
 assert.throws(()=>verifyTransitionMetadata(input('rollback-compatibility',active,original)),refused);
});
test('postflight rejects stale raw receipt, changed app row/count/preview, false preservation or extra secret',()=>{
 const i=input(),plan=verifyTransitionMetadata(i);
 for(const patch of [{snapshot_sha256:i.before.snapshot_sha256},{production_raw_value_sha256:i.before.production_raw_value_sha256},
  {production_row_id:43},{environment_rows:18},{preview_present:false},{production_is_shown_once:true},{preview_rows_unchanged:false},
  {production_wrapped_value_sha256:ringDigests.active},{runtime_restart_verified:true},{owner_authority_verified:true},
  {external_writer_fence_verified:true},{raw:'discard'}]){
  assert.throws(()=>verifyMutationReceipt({before:i.before,after:{...post(),...patch},plan}),refused);
 }
 assert.throws(()=>verifyMutationReceipt({before:i.before,after:post(),plan:{...plan,mutationAuthorized:true}}),refused);
});
test('both existing show-once booleans accepted only when exactly preserved',()=>{
 for(const shown of [false,true]){
  const i=input();i.before={...i.before,production_is_shown_once:shown};
  const plan=verifyTransitionMetadata(i);
  assert.equal(verifyMutationReceipt({before:i.before,after:{...post(),production_is_shown_once:shown},plan}).configurationReceiptConsistent,true);
  assert.throws(()=>verifyMutationReceipt({before:i.before,after:{...post(),production_is_shown_once:!shown},plan}),refused);
 }
});
test('production entry refuses arbitrary apparent owner approvals, signed inputs and callbacks without invoking them',()=>{
 let called=false;
 assert.throws(()=>applyCoolifySelectiveDekRing({ownerApproved:true,externalWriterFenceVerified:true,consume(){called=true;}}),refused);
 assert.equal(called,false);
});
