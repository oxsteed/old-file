'use strict';
const {test}=require('node:test');const assert=require('node:assert/strict');
const {CHECKS,checkDefault,exactServing,classifyDelta,observe}=require('./two-host-release-plan.cjs');
const {REQUIRED,BRANCH}=require('./verify-web-release.cjs');
const a='a'.repeat(40),b='b'.repeat(40),tree='c'.repeat(40),digest='sha256:'+'d'.repeat(64),hash='e'.repeat(64);
const base={sha:a,digest,schema:1619};
const ready=(mode,sha=a,d=digest)=>({status:'ready',releaseMetadata:{gitSha:sha,imageDigest:d},checks:{migrations:{ok:true,expected:1619,applied:1619,pendingCount:0,unexpectedCount:0},workers:{ok:true,mode}}});
const origins=()=>({website:ready('delegated'),api:ready('delegated'),cloud:ready('delegated'),mac:ready('delegated'),worker:ready('combined')});
function github({sha=b,mutate=()=>{},policyMutate=()=>{},headSequence=[]}={}){
 let headCalls=0;
 let policy={strict:true,contexts:[...REQUIRED],checks:REQUIRED.map(context=>({context,app_id:15368}))};
 policyMutate(policy);
 let data={check_runs:CHECKS.map((name,i)=>({name,id:i+1,status:'completed',conclusion:'success',head_sha:sha,app:{id:15368,slug:'github-actions'}}))};
 mutate(data.check_runs);data.total_count=data.check_runs.length;
 return args=>{
  const url=args[1];
  if(url.includes('/git/ref/heads/'))return {ref:'refs/heads/'+BRANCH,object:{sha:headSequence[headCalls++]||sha,type:'commit'}};
  if(url.includes('/protection/'))return policy;
  if(url.includes('/check-runs'))return data;
  throw Error('unexpected call');
 };
}
test('requires all 21 exact default checks, not a PR head or previous green release',()=>{
 assert.equal(CHECKS.length,21);assert.equal(checkDefault(b,github()).ok,true);
 const missing=checkDefault(b,github({mutate:r=>r.pop()}));assert.equal(missing.ok,false);assert.equal(missing.waiting.length,1);
 const failed=checkDefault(b,github({mutate:r=>r[0].conclusion='failure'}));assert.equal(failed.ok,false);
 assert.throws(()=>checkDefault(b,github({mutate:r=>r[0].head_sha=a})),{code:'check_identity'});
});
test('latest rerun dominates older success; protection changes and stale head fail closed',()=>{
 const rerun=checkDefault(b,github({mutate:r=>r.push({...r[0],id:100,status:'in_progress',conclusion:null})}));assert.equal(rerun.ok,false);
 assert.throws(()=>checkDefault(b,github({policyMutate:p=>p.strict=false})),{code:'branch_protection'});
 assert.throws(()=>checkDefault(b,github({headSequence:[b,a]})),{code:'default_changed'});
 const spoof=checkDefault(b,github({mutate:r=>r[0].app={id:2,slug:'other'}}));assert.equal(spoof.ok,false);
});
test('all five live readiness paths must agree on exact image, commit, schema and worker mode',()=>{
 assert.deepEqual(exactServing(origins()),base);
 for(const k of Object.keys(origins())){const o=origins();o[k].releaseMetadata.imageDigest='sha256:'+'f'.repeat(64);assert.throws(()=>exactServing(o),{code:'origin_release_mismatch'});}
 const o=origins();o.worker.checks.workers.mode='delegated';assert.throws(()=>exactServing(o),{code:'runtime_not_ready'});
 const x=origins();delete x.mac;assert.throws(()=>exactServing(x),{code:'origin_inventory'});
});
test('ordinary releases need no schema bridge; historical edits block and exact reviewed additions gate',()=>{
 const build=changes=>classifyDelta({base,sha:b,tree,changes,hash:()=>hash});
 assert.equal(build([]).kind,'zero_schema_change');
 assert.equal(build(['M\tserver/migrations/old.sql']).kind,'blocked_historical_schema_change');
 assert.equal(build(['D\tserver/migrations/old.sql']).kind,'blocked_historical_schema_change');
 const file='20261229010000_example.sql',changes=['A\tserver/migrations/'+file];
 assert.equal(build(changes).kind,'waiting_for_reviewed_schema_bridge');
 const reviewed={version:1,baseCommit:a,baseDigest:digest,baseSchema:1619,targetCommit:b,migrations:{[file]:hash}};
 assert.equal(classifyDelta({base,sha:b,tree,changes,hash:()=>hash,reviewed}).kind,'reviewed_additive_schema_bridge');
 assert.equal(classifyDelta({base,sha:b,tree,changes,hash:()=>hash,reviewed:{...reviewed,baseSchema:1618}}).kind,'waiting_for_reviewed_schema_bridge');
});
test('observer never calls source planning while checks are red',async()=>{
 let called=false;const read=url=>Promise.resolve(ready(url.includes('55204')?'combined':'delegated'));
 const r=await observe({macPort:55246,workerPort:55204,read,api:github({mutate:r=>r[0].conclusion='failure'}),source:()=>{called=true;}});
 assert.equal(r.kind,'default_ci_failed');assert.equal(called,false);
});
