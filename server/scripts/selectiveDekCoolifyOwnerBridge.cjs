'use strict';
// Pure metadata/receipt boundary for a future independently reviewed private
// owner runner. No Docker, shell, CLI, Coolify or runtime invocation. Public
// mutation hard-refuses until an installed authority/fence adapter exists.
const crypto = require('node:crypto');
const HEX = /^[a-f0-9]{64}$/;
const PHASES = Object.freeze({
  compatibility: ['original', 'compatibility'],
  active: ['compatibility', 'active'],
  'rollback-compatibility': ['active', 'compatibility'],
});
const PRE = ['snapshot_sha256','production_row_id','production_raw_value_sha256',
  'production_wrapped_value_sha256','environment_rows','preview_present','existing_runtime_only_literal','production_is_shown_once'];
const POST = [...PRE,'production_keyring_verified','preview_rows_unchanged',
  'unrelated_environment_rows_unchanged','runtime_restart_verified',
  'external_writer_fence_verified','owner_authority_verified'];
function fail(){return Object.assign(Error('Selective DEK Coolify owner bridge refused'),{code:'selective_dek_coolify_bridge_refused'});}
function check(ok){if(!ok)throw fail();}
function exact(o,fields){
 check(o&&typeof o==='object'&&[Object.prototype,null].includes(Object.getPrototypeOf(o))
  &&Reflect.ownKeys(o).length===fields.length&&fields.every(k=>{
   const d=Object.getOwnPropertyDescriptor(o,k);return d?.enumerable&&Object.hasOwn(d,'value');
  }));
}
function digest(v){check(typeof v==='string'&&HEX.test(v));return v;}
function sha(b){check(Buffer.isBuffer(b)&&b.length>0&&b.length<=1024*1024);return crypto.createHash('sha256').update(b).digest('hex');}
function preflight(r,post=false){
 exact(r,post?POST:PRE);
 for(const k of ['snapshot_sha256','production_raw_value_sha256','production_wrapped_value_sha256'])digest(r[k]);
 check(Number.isSafeInteger(r.production_row_id)&&r.production_row_id>0
  &&Number.isSafeInteger(r.environment_rows)&&r.environment_rows>=1
  &&typeof r.preview_present==='boolean'&&r.existing_runtime_only_literal===true&&typeof r.production_is_shown_once==='boolean');
 if(post)check(r.production_keyring_verified===true&&r.preview_rows_unchanged===true&&r.unrelated_environment_rows_unchanged===true
  &&r.runtime_restart_verified===false&&r.external_writer_fence_verified===false&&r.owner_authority_verified===false);
 return r;
}
// These are exact KEYRING assignment bytes digests, not entire environment
// digests. The future trusted age adapter must re-prove full-env equivalence,
// exact package/phase/receipt integrity and extract this one assignment in
// private memory. This function verifies only phase/CAS consistency.
function verifyTransitionMetadata({phase,ringDigests,before,expectedPackageSha256,actualPackageSha256,currentRingBytes,candidateRingBytes}={}){
 check(typeof phase==='string'&&Object.hasOwn(PHASES,phase));
 exact(ringDigests,['original','compatibility','active']);
 for(const v of Object.values(ringDigests))digest(v);
 check(new Set(Object.values(ringDigests)).size===3);
 check(digest(expectedPackageSha256)===digest(actualPackageSha256));
 const [from,to]=PHASES[phase];
 const r=preflight(before);
 const current=sha(currentRingBytes),candidate=sha(candidateRingBytes);
 check(current===ringDigests[from]&&candidate===ringDigests[to]&&r.production_wrapped_value_sha256===current);
 return Object.freeze({phase,expectedSnapshotSha256:r.snapshot_sha256,
  expectedProductionRowId:r.production_row_id,expectedRawValueSha256:r.production_raw_value_sha256,
  expectedWrappedValueSha256:current,expectedCandidateSha256:candidate,
  packageSha256:expectedPackageSha256,ownerAuthorityVerified:false,externalWriterFenceVerified:false,
  mutationAuthorized:false});
}
function verifyMutationReceipt({before,after,plan}={}){
 const pre=preflight(before),post=preflight(after,true);
 // Plans are metadata-only and cannot authorize anything, even if correct.
 exact(plan,['phase','expectedSnapshotSha256','expectedProductionRowId','expectedRawValueSha256',
  'expectedWrappedValueSha256','expectedCandidateSha256','packageSha256','ownerAuthorityVerified',
  'externalWriterFenceVerified','mutationAuthorized']);
 check(Object.hasOwn(PHASES,plan.phase)&&plan.ownerAuthorityVerified===false
  &&plan.externalWriterFenceVerified===false&&plan.mutationAuthorized===false);
 digest(plan.packageSha256);digest(plan.expectedCandidateSha256);
 check(plan.expectedSnapshotSha256===pre.snapshot_sha256&&plan.expectedProductionRowId===pre.production_row_id
  &&plan.expectedRawValueSha256===pre.production_raw_value_sha256&&plan.expectedWrappedValueSha256===pre.production_wrapped_value_sha256
  &&plan.expectedWrappedValueSha256!==plan.expectedCandidateSha256
  &&post.production_wrapped_value_sha256===plan.expectedCandidateSha256
  &&post.snapshot_sha256!==pre.snapshot_sha256&&post.production_raw_value_sha256!==pre.production_raw_value_sha256
  &&post.production_row_id===pre.production_row_id&&post.environment_rows===pre.environment_rows&&post.preview_present===pre.preview_present&&post.production_is_shown_once===pre.production_is_shown_once);
 return Object.freeze({phase:plan.phase,snapshotSha256:post.snapshot_sha256,
  rowId:post.production_row_id,configurationReceiptConsistent:true,
  ownerAuthorityVerified:false,externalWriterFenceVerified:false,runtimeRestartVerified:false});
}
// Never accept caller-supplied booleans, fixture evidence, or raw callback
// attestations as actual owner approval. No implementation of a live call.
function applyCoolifySelectiveDekRing(){throw fail();}
module.exports=Object.freeze({verifyTransitionMetadata,verifyMutationReceipt,applyCoolifySelectiveDekRing});
