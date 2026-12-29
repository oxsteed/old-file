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

test('history image receipt is readable by non-root even with controller umask 077',()=>{
 const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
 const {createHistoryImage,BASE,HISTORY_REPO}=require('./build-two-host-history-image.cjs');
 const receipt=verifiedReceipt(fixture()),id='sha256:'+'e'.repeat(64);let fileHash;
 const old=process.umask(0o077);
 try{
  const built=createHistoryImage(receipt,{run(args){
   if(args[0]==='image'&&args[1]==='inspect'&&args[2]==='busybox:musl')return BASE+' arm64';
   if(args[0]==='image'&&args[1]==='ls')return '';
   if(args[0]==='build'){
    const dir=args.at(-1),f=path.join(dir,'receipt.json');
    assert.equal(fs.statSync(dir).mode&0o777,0o700);
    assert.equal(fs.statSync(f).mode&0o777,0o644);
    fileHash=crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');return '';
   }
   if(args[0]==='image'&&args[1]==='inspect')return id;
   if(args[0]==='run'){assert.ok(args.includes('65534:65534'));return fileHash+'  /www/ready';}
   assert.fail('unexpected docker operation');
  }});
  assert.equal(built.image,HISTORY_REPO+':sha-'+sha);assert.equal(built.receiptSha256,fileHash);
 }finally{process.umask(old);}
});
