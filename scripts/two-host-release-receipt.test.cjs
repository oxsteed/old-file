'use strict';
const {test}=require('node:test');const assert=require('node:assert/strict');
const {verifiedReceipt,validateReceipt}=require('./two-host-release-receipt.cjs');
const sha='a'.repeat(40),tree='b'.repeat(40),digest='sha256:'+'d'.repeat(64);
const ready=mode=>({status:'ready',releaseMetadata:{gitSha:sha,imageDigest:digest},checks:{workers:{ok:true,mode},migrations:{ok:true,applied:1619,expected:1619,pendingCount:0,unexpectedCount:0}}});
const fixture=()=>({build:{sha,tree,digest,architecture:'arm64'},checks:{ok:true,sha,passed:21,required:21,waiting:[],failed:[]},readiness:{website:ready('delegated'),api:ready('delegated'),cloud:ready('delegated'),mac:ready('delegated'),worker:ready('combined')},backup:{snapshot:'encrypted-cloud-20261229T053006Z-73148efe-c981-4146-82fc-893e13e1a9b8',releaseSha:sha,manifestSha256:'c'.repeat(64),cloudVerified:true,macVerified:true,offsiteVerified:true,verifiedAt:'2026-12-29T05:30:00.000Z'},finishedAt:'2026-12-29T05:31:00.000Z'});
test('history receipt is bound to actual same digest on both origins, worker and encrypted backup',()=>{
 const r=verifiedReceipt(fixture());assert.equal(validateReceipt(r),r);assert.equal(r.kind,'verified_two_origin_release');
 assert.equal(verifiedReceipt({...fixture(),baseline:true}).kind,'adopted_verified_baseline');
 assert.equal(r.encryptedBackup.offsite,true);assert.equal(r.imageDigest,digest);
});
test('mismatched release, unverified backup, failed CI, future backup, or duplicate worker cannot produce green history',()=>{
 for(const mutate of [
  f=>f.build.digest='sha256:'+'e'.repeat(64),
  f=>f.readiness.mac.releaseMetadata.gitSha='e'.repeat(40),
  f=>f.readiness.worker.checks.workers.mode='delegated',
  f=>f.backup.offsiteVerified=false,
  f=>f.backup.releaseSha='e'.repeat(40),
  f=>f.checks.passed=20,
  f=>f.backup.verifiedAt='2026-12-29T05:32:00.000Z'
 ]){const f=fixture();mutate(f);assert.throws(()=>verifiedReceipt(f));}
});
