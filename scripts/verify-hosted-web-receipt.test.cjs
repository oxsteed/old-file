'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {verifyHostedReceipt}=require('./verify-hosted-web-receipt.cjs');
const {REPOSITORY,BRANCH}=require('./verify-web-release.cjs');
const gitSha='a'.repeat(40),digest='sha256:'+'b'.repeat(64),id='sha256:'+'c'.repeat(64),image='ghcr.io/oxsteed/old-file-web-private';
function fixture(){return {receipt:{gitSha,digest,configId:id,image,architecture:'arm64',runId:'123',runAttempt:'1',ciRunId:'321',packageVisibility:'private',buildProfile:'source-only-no-provider-config',nativeAppReady:true},
run:{id:123,run_attempt:1,path:'.github/workflows/web-image-private.yml',event:'workflow_dispatch',status:'completed',conclusion:'success',head_branch:BRANCH,head_sha:gitSha,repository:{full_name:REPOSITORY},head_repository:{full_name:REPOSITORY}},
sourceProof:{gitSha,repository:REPOSITORY,branch:BRANCH,ciRunId:'321'},
manifest:{indexDigest:digest,platformDigest:digest,configDigest:id},
info:{id,os:'linux',architecture:'arm64',revision:gitSha,repoDigests:[image+'@'+digest]}}}
test('exact immutable pull evidence never grants production authority',()=>assert.deepEqual(verifyHostedReceipt(fixture()),{gitSha,digest,configId:id,reference:image+'@'+digest,runId:'123',runAttempt:'1',ciRunId:'321',pullVerified:true,productionAuthorized:false}));
test('reject rehearsal, stale/mismatched source/run/attempt/registry/config/platform',()=>{
for(const [key,patch] of [
['receipt',{kind:'non-deployable-native-rehearsal'}],['receipt',{runAttempt:'2'}],['receipt',{configId:digest}],['run',{event:'pull_request'}],['run',{head_sha:'f'.repeat(40)}],['run',{head_repository:{full_name:'fork/other'}}],['sourceProof',{gitSha:'f'.repeat(40)}],['manifest',{configDigest:digest}],['info',{repoDigests:[]}],['info',{architecture:'amd64'}],['info',{id:digest}]]){
const f=fixture();Object.assign(f[key],patch);assert.throws(()=>verifyHostedReceipt(f));}});
