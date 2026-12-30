'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {inspectPullOnly,loadReceipt,verifyRegistry,hash}=require('./inspect-hosted-pull-only.cjs');
const {REPOSITORY,BRANCH,REQUIRED}=require('./verify-web-release.cjs');
const sha='a'.repeat(40), configId='sha256:'+'b'.repeat(64), layer='sha256:'+'c'.repeat(64);
const manifest=Buffer.from(JSON.stringify({config:{digest:configId},layers:[{digest:layer,size:40}]}));
const digest=hash(manifest), image='ghcr.io/oxsteed/old-file-web-private';
function fixture(change={}){
 const receipt={gitSha:sha,configId,digest,image,architecture:'arm64',runId:'123',runAttempt:'1',ciRunId:'321',packageVisibility:'private',buildProfile:'source-only-no-provider-config',nativeAppReady:true,...change.receipt};
 const bytes=Buffer.from(JSON.stringify(receipt));
 const sourceRun={id:321,path:'.github/workflows/ci.yml',head_sha:sha,head_branch:BRANCH,event:'push',status:'completed',conclusion:'success',repository:{full_name:REPOSITORY},head_repository:{full_name:REPOSITORY}};
 const run={...sourceRun,id:123,path:'.github/workflows/web-image-private.yml',event:'workflow_dispatch',run_attempt:1,run_started_at:'2026-12-30T12:00:00Z',updated_at:'2026-12-30T12:10:00Z',...change.run};
 const checks=REQUIRED.map((name,id)=>({name,id,status:'completed',conclusion:'success',head_sha:sha,app:{id:15368},details_url:`https://github.com/${REPOSITORY}/actions/runs/321/job/${id}`}));
 const artifact={id:456,name:'web-image-receipt',size_in_bytes:bytes.length,digest:hash(bytes),expired:false,workflow_run:{id:123,head_sha:sha,head_branch:BRANCH},created_at:'2026-12-30T12:05:00Z',...change.artifact};
 let reads=0;
 return {api:([,route])=>route.startsWith('users/')?{name:'old-file-web-private',visibility:'private',repository:{full_name:REPOSITORY},...change.package}:route.includes('/artifacts?')?{artifacts:[artifact],total_count:1}:route.endsWith('/runs/123')?run:route.endsWith('/runs/321')?sourceRun:route.includes('/check-runs?')?{check_runs:checks,total_count:checks.length}:{name:BRANCH,protected:true,commit:{sha:++reads>2&&change.advance?'f'.repeat(40):sha},protection:{required_status_checks:{checks:REQUIRED.map(context=>({context,app_id:15368}))}}},
 zip:id=>{assert.equal(id,'456');return change.bytes??bytes},decode:(data,attest)=>{attest('fixture');return JSON.parse(data)},attest:()=>change.signature!==false,raw:()=>change.raw??manifest,
 readImage:ref=>({id:configId,architecture:'arm64',os:'linux',revision:sha,repoDigests:[ref],...change.info})};
}
test('authenticated artifact transport, registry bytes, local config, fresh source; no deploy authority',()=>{
const proof=inspectPullOnly('123',fixture());assert.equal(proof.productionAuthorized,false);assert.equal(proof.promotionPerformed,false);assert.equal(proof.compressedLayerBytes,40);assert.equal(proof.artifact.id,'456');});
test('refuses stale/foreign/PR attempts, expired or corrupt artifact, wrong digest or local image',()=>{
for(const change of [{run:{event:'pull_request'}},{run:{run_attempt:2}},{artifact:{expired:true}},{artifact:{created_at:'2026-12-29T12:00:00Z'}},{bytes:Buffer.from('tampered')},{raw:Buffer.from('{}')},{receipt:{kind:'non-deployable-native-rehearsal'}},{info:{id:layer}},{advance:true},{signature:false},{package:{visibility:'public'}},{receipt:{ciRunId:'999'}},{receipt:{nativeAppReady:false}}])assert.throws(()=>inspectPullOnly('123',fixture(change)));});
test('validates index manifest bytes, exact linux arm64 child, refuses ambiguous platform',()=>{
const index=Buffer.from(JSON.stringify({manifests:[{platform:{os:'linux',architecture:'arm64'},digest}]}));
assert.equal(verifyRegistry(hash(index),d=>d===digest?manifest:index).configDigest,configId);
const dup=Buffer.from(JSON.stringify({manifests:[{platform:{os:'linux',architecture:'arm64'},digest},{platform:{os:'linux',architecture:'arm64'},digest}]}));
assert.throws(()=>verifyRegistry(hash(dup),()=>dup));});
test('real bounded disposable ZIP extraction enforces one exact receipt member',()=>{
 const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),{execFileSync}=require('node:child_process');
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'ox-synthetic-receipt-'));
 try {
   const data={gitSha:sha,configId,digest,image,architecture:'arm64',runId:'123',runAttempt:'1',ciRunId:'321',packageVisibility:'private',buildProfile:'source-only-no-provider-config',nativeAppReady:true};
   fs.writeFileSync(path.join(dir,'web-image-receipt.json'),JSON.stringify(data));
   fs.writeFileSync(path.join(dir,'unrelated.txt'),'fixture');
   for(const members of [['web-image-receipt.json'],['web-image-receipt.json','unrelated.txt']]){
     const file=path.join(dir,'artifact.zip'); if(fs.existsSync(file))fs.unlinkSync(file);
     execFileSync('zip',['-q','-X',file,...members],{cwd:dir});
     const bytes=fs.readFileSync(file),f=fixture({artifact:{size_in_bytes:bytes.length,digest:hash(bytes)},bytes});
     delete f.decode;
     if(members.length===1)assert.deepEqual(loadReceipt('123',f).receipt,data);
     else assert.throws(()=>loadReceipt('123',f),/Unexpected artifact members/);
   }
 }finally{fs.rmSync(dir,{recursive:true,force:true})}
});
test('automatic observer selects only newest exact current private publisher, never stale or PR',()=>{
 const {currentPublication}=require('./inspect-hosted-pull-only.cjs');
 const f=fixture();
 const good={id:123,path:'.github/workflows/web-image-private.yml',event:'workflow_run',head_sha:sha,head_branch:BRANCH,
  status:'completed',conclusion:'success',run_attempt:1,repository:{full_name:REPOSITORY},head_repository:{full_name:REPOSITORY}};
 const check=runs=>currentPublication({api:args=>args[1].includes('/workflows/web-image-private.yml/runs')?{workflow_runs:runs}:f.api(args)});
 assert.equal(check([good,{...good,id:124,head_sha:'f'.repeat(40)}]).runId,'123');
 assert.equal(check([good,{...good,id:124,conclusion:'failure'}]).status,'waiting_for_current_verified_publication');
 assert.equal(check([{...good,event:'pull_request'}]).status,'waiting_for_current_verified_publication');
 assert.throws(()=>check([{...good,head_repository:{full_name:'fork/repo'}}]));
});
