'use strict';
const test=require('node:test'), assert=require('node:assert/strict');
const {verifyHostedSource}=require('./verify-hosted-web-source.cjs');
const {REQUIRED,REPOSITORY,BRANCH}=require('./verify-web-release.cjs');
const sha='a'.repeat(40);
function mock(change={}) {
 const checks=REQUIRED.map((name,id)=>({name,id,status:'completed',conclusion:'success',head_sha:sha,app:{id:15368},details_url:`https://github.com/${REPOSITORY}/actions/runs/123/job/${id}`}));
 const run={id:123,path:'.github/workflows/ci.yml',head_sha:sha,head_branch:BRANCH,event:'push',status:'completed',conclusion:'success',repository:{full_name:REPOSITORY},head_repository:{full_name:REPOSITORY}};
 return ([_api,route]) => route.includes('/check-runs')?{total_count:change.total??checks.length,check_runs:change.checks??checks.map((c,i)=>i===0?{...c,...change.check}:c)}:route.includes('/actions/runs/')?{...run,...change.run}:{name:BRANCH,protected:true,commit:{sha},protection:{required_status_checks:{checks:change.policy??REQUIRED.map(context=>({context,app_id:15368}))}},...change.branch};
}
test('only exact current protected default and actual named Actions checks',()=>{assert.equal(verifyHostedSource(sha,mock()).ciRunId,'123')});
test('reject older, unprotected, changed policy and missing or incomplete checks',()=>{
 for(const change of [{branch:{commit:{sha:'b'.repeat(40)}}},{branch:{protected:false}},{policy:[]},{total:99},{checks:[]},{check:{head_sha:'b'.repeat(40)}},{check:{conclusion:'failure'}},{check:{app:{id:1}}}])assert.throws(()=>verifyHostedSource(sha,mock(change)));
});
test('reject cross-run, PR, fork or workflow spoof and incomplete current CI',()=>{
 for(const change of [{check:{details_url:'https://github.com/oxsteed/old-file/actions/runs/999/job/1'}},{run:{event:'pull_request'}},{run:{head_repository:{full_name:'fork/old-file'}}},{run:{path:'.github/workflows/other.yml'}},{run:{conclusion:null}}])assert.throws(()=>verifyHostedSource(sha,mock(change)));
});
