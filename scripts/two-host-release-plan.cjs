'use strict';
// Read-only first gate for the two-origin release controller. No deployment,
// credential writes, database operations, queue requests or provider changes.
const {execFileSync}=require('node:child_process');
const {createHash}=require('node:crypto');
const {REPOSITORY,BRANCH,ghJson,REQUIRED}=require('./verify-web-release.cjs');
const SHA=/^[a-f0-9]{40}$/;const DIGEST=/^sha256:[a-f0-9]{64}$/;
const CHECKS=Object.freeze([
 ...REQUIRED,'Server test results verification','Build and validate client',
 'Server unsharded PostgreSQL regression tests','Client browser and smoke tests',
 'PWA installed-mode recovery matrix','Authenticated admin browser matrix','Million-row statement export',
 'Analyze (actions)','Analyze (java-kotlin)',
 ...[1,2,3,4].map(n=>'Server regression and integration tests ('+n+')'),
 ...[1,2,3,4].map(n=>'Client browser regression (shard '+n+'/4)'),
]);
const PUBLIC={website:'https://oxsteed.com/ready',api:'https://api.oxsteed.com/ready',cloud:'https://cloud-origin.oxsteed.com/ready'};
function fail(code){throw Object.assign(new Error('Release gate refused: '+code),{code});}
function head(api=ghJson){
 const info=api(['api','repos/'+REPOSITORY+'/git/ref/heads/'+BRANCH]);
 if(info.ref!=='refs/heads/'+BRANCH||!SHA.test(info.object?.sha)||info.object?.type!=='commit')fail('default_head');
 return info.object.sha;
}
function checkDefault(sha,api=ghJson){
 if(!SHA.test(sha)||sha!==head(api))fail('stale_default');
 const policy=api(['api','repos/'+REPOSITORY+'/branches/'+BRANCH+'/protection/required_status_checks']);
 if(policy.strict!==true||!Array.isArray(policy.checks)||!Array.isArray(policy.contexts)||
    !REQUIRED.every(name=>policy.contexts.includes(name)&&policy.checks.some(x=>x.context===name&&x.app_id===15368)))fail('branch_protection');
 const data=api(['api','repos/'+REPOSITORY+'/commits/'+sha+'/check-runs?per_page=100']);
 if(!Number.isInteger(data.total_count)||data.total_count>100||!Array.isArray(data.check_runs)||data.check_runs.length!==data.total_count)fail('check_inventory');
 const latest=new Map();
 for(const run of data.check_runs){
   if(typeof run.name!=='string'||!Number.isSafeInteger(run.id)||run.head_sha!==sha)fail('check_identity');
   if(!latest.has(run.name)||latest.get(run.name).id<run.id)latest.set(run.name,run);
 }
 const required=new Set([...CHECKS,...policy.contexts,...policy.checks.map(r=>r.context)]);
 const waiting=[],failed=[];
 for(const name of required){
   const c=latest.get(name),p=policy.checks.find(x=>x.context===name);
   if(!c||c.status!=='completed'){waiting.push(name);continue;}
   if(c.conclusion!=='success'||c.app?.slug!=='github-actions'||(p?.app_id>0&&c.app?.id!==p.app_id))failed.push(name);
 }
 // Never ignore newly added nonrequired failed checks on the default commit.
 for(const [name,c] of latest)if(!required.has(name)&&c.status==='completed'&&!['success','neutral','skipped'].includes(c.conclusion))failed.push(name);
 if(sha!==head(api))fail('default_changed');
 return Object.freeze({sha,passed:required.size-waiting.length-failed.filter(x=>required.has(x)).length,required:required.size,waiting,failed,ok:!waiting.length&&!failed.length});
}
function releaseIdentity(value,mode){
 const m=value?.releaseMetadata,c=value?.checks?.migrations,w=value?.checks?.workers;
 if(value?.status!=='ready'||!SHA.test(m?.gitSha)||!DIGEST.test(m?.imageDigest)||
   c?.ok!==true||!Number.isSafeInteger(c.applied)||c.applied<=0||c.expected!==c.applied||c.pendingCount!==0||c.unexpectedCount!==0||
   w?.ok!==true||w.mode!==mode)fail('runtime_not_ready');
 return {sha:m.gitSha,digest:m.imageDigest,schema:c.applied};
}
function exactServing(readiness){
 const names=['website','api','cloud','mac','worker'];
 if(!readiness||Object.keys(readiness).sort().join()!==names.sort().join())fail('origin_inventory');
 const result=names.map(n=>releaseIdentity(readiness[n],n==='worker'?'combined':'delegated'));
 if(result.some(r=>JSON.stringify(r)!==JSON.stringify(result[0])))fail('origin_release_mismatch');
 return Object.freeze(result[0]);
}
function classifyDelta({base,sha,tree,changes,reviewed,hash}){
 if(!SHA.test(base?.sha)||!DIGEST.test(base?.digest)||!Number.isSafeInteger(base?.schema)||base.schema<=0||!SHA.test(sha)||!SHA.test(tree)||!Array.isArray(changes))fail('source_identity');
 const delta=changes.filter(Boolean);
 if(base.sha===sha){if(delta.length)fail('same_commit_delta');return {kind:'already_live',sha,tree,base};}
 if(!delta.length)return {kind:'zero_schema_change',sha,tree,base};
 const pending={};
 for(const line of delta){
  const m=/^A\tserver\/migrations\/(\d{14}_[a-z0-9_]+\.sql)$/.exec(line);
  if(!m||Object.hasOwn(pending,m[1]))return {kind:'blocked_historical_schema_change',sha,tree,base};
  const checksum=hash(m[1]);if(!/^[a-f0-9]{64}$/.test(checksum))fail('migration_checksum');pending[m[1]]=checksum;
 }
 const canonical=o=>JSON.stringify(Object.entries(o||{}).sort(([a],[b])=>a.localeCompare(b)));
 // This plan is a separate explicit review contract; a migration name alone
 // does not establish safety or permit destructive DDL.
 if(!reviewed||reviewed.version!==1||reviewed.baseCommit!==base.sha||reviewed.baseDigest!==base.digest||
    reviewed.baseSchema!==base.schema||reviewed.targetCommit!==sha||canonical(reviewed.migrations)!==canonical(pending))
   return {kind:'waiting_for_reviewed_schema_bridge',sha,tree,base,pending};
 return {kind:'reviewed_additive_schema_bridge',sha,tree,base,pending};
}
function git(args,{cwd=process.cwd(),raw=false}={}){
 try{return execFileSync('git',args,{cwd,encoding:raw?undefined:'utf8',stdio:['ignore','pipe','pipe'],timeout:20000});}
 catch{fail('git_source_unavailable');}
}
function inspectSource(base,sha,cwd){
 if(!SHA.test(sha)||!SHA.test(base.sha))fail('source_identity');
 const opts={cwd};git(['merge-base','--is-ancestor',base.sha,sha],opts);
 const tree=git(['rev-parse',sha+'^{tree}'],opts).trim();
 const changes=git(['diff','--name-status','--no-renames',base.sha,sha,'--','server/migrations'],opts).trim().split('\n').filter(Boolean);
 // Per-release reviewed schema plan is provided only by the deployment
 // coordinator, never inferred from a branch's old plan or SQL text.
 return classifyDelta({base,sha,tree,changes,reviewed:null,hash:name=>createHash('sha256').update(git(['show',sha+':server/migrations/'+name],{cwd,raw:true})).digest('hex')});
}
async function readJson(url,fetchImpl=fetch){
 const r=await fetchImpl(url,{redirect:'error',signal:AbortSignal.timeout(12000),headers:{'cache-control':'no-cache'}});
 if(!r.ok)fail('origin_http_error');return r.json();
}
async function observe({macPort,workerPort,cwd=process.cwd(),api=ghJson,read=readJson,source=inspectSource}={}){
 if(!Number.isInteger(macPort)||macPort<1024||macPort>65535||!Number.isInteger(workerPort)||workerPort<1024||workerPort>65535||macPort===workerPort)fail('private_endpoints');
 const endpoints={...PUBLIC,mac:'http://127.0.0.1:'+macPort+'/ready',worker:'http://127.0.0.1:'+workerPort+'/ready'};
 const evidence=Object.fromEntries(await Promise.all(Object.entries(endpoints).map(async([k,url])=>[k,await read(url)])));
 const base=exactServing(evidence),sha=head(api),checks=checkDefault(sha,api);
 if(!checks.ok)return {kind:checks.failed.length?'default_ci_failed':'waiting_for_default_ci',base,sha,checks};
 const plan=source(base,sha,cwd);
 if(sha!==head(api))fail('default_changed');
 return { ...plan,checks };
}
if(require.main===module){
 const args=process.argv.slice(2);
 if(args.length!==3||args[0]!=='--inspect'||!/^\d{4,5}$/.test(args[1])||!/^\d{4,5}$/.test(args[2])){
  console.error('Usage: node scripts/two-host-release-plan.cjs --inspect <Mac loopback port> <worker loopback port>');process.exitCode=1;
 }else observe({macPort:Number(args[1]),workerPort:Number(args[2])}).then(r=>console.log(JSON.stringify(r,null,2))).catch(e=>{console.error(e.code||'release_observation_failed');process.exitCode=1;});
}
module.exports={CHECKS,head,checkDefault,releaseIdentity,exactServing,classifyDelta,inspectSource,observe};
