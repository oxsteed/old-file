'use strict';
// Executed from a locally installed, verified pinned bundle. New Git commits
// are only data inputs for the cloud build; no candidate control-plane script
// is executed on either production host.
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {execFileSync}=require('node:child_process');
const {head,checkDefault,observe,releaseIdentity}=require('./two-host-release-plan.cjs');
const {journal,runRelease,resumeReceipt}=require('./two-host-release-coordinator.cjs');
const {recordHistory}=require('./coolify-two-host-history.cjs');
const {REPOSITORY,BRANCH}=require('./verify-web-release.cjs');
const ROOT=__dirname,HOME=os.homedir(),HISTORY='wiaoqajkqbl0zngbb0vxu3eb';
const ENDPOINTS={website:'https://oxsteed.com/ready',api:'https://api.oxsteed.com/ready',cloud:'https://cloud-origin.oxsteed.com/ready',mac:'http://127.0.0.1:55247/ready',worker:'http://127.0.0.1:55206/ready'};
const SHA=/^[a-f0-9]{40}$/;const DIGEST=/^sha256:[a-f0-9]{64}$/;
const SSH=['-F',path.join(HOME,'.ssh','oxsteed_gcp_build_config'),'-T','-o','ServerAliveInterval=15','-o','ServerAliveCountMax=2','oxsteed-gcp-build-arm-01'];
function refuse(code){throw Object.assign(Error('Automatic release refused: '+code),{code});}
function run(cmd,args,{timeout=30000,input,cwd}={}){
 try{return execFileSync(cmd,args,{timeout,input,cwd,encoding:'utf8',stdio:[input===undefined?'ignore':'pipe','pipe','pipe'],maxBuffer:2*1024*1024}).trim();}
 catch{refuse('trusted_operation_failed');}
}
// Only exact machine-generated, allowlisted failure categories may enter
// durable release history. Never journal raw stderr, subprocess commands,
// paths, credentials or arbitrary child output.
const BUILD_STAGES=new Set(['adapter','github_gate','archive_stage','archive_git_start','archive_ssh_start','archive_transfer','archive_receive','archive_checksum','cloud_build','github_publish_gate','registry_publish','mac_pull']);
const BUILD_REASONS=new Set(['timeout','startup_or_io','operation_or_validation','ssh_transport','ssh_exit','git_exit','git_signal','git_repository','git_ownership','git_permission','git_object','git_resource','git_io','git_pipe','broken_pipe','empty_archive','interrupted','invalid_source','unsafe_parent','stage_exists','unsafe_stage','partial_stream','protocol_error','hash_mismatch','final_exists','remote_io','receipt_invalid','receipt_mismatch']);
function buildFailureCode(raw){
 if(typeof raw!=='string'||raw.length>512)return null;
 try{
  const v=JSON.parse(raw);
  if(!v||Object.keys(v).sort().join(',')!=='reason,stage,status'||v.status!=='build_refused'||!BUILD_STAGES.has(v.stage)||!BUILD_REASONS.has(v.reason))return null;
  return 'build_'+v.stage+'_'+v.reason;
 }catch{return null;}
}
function runBuildAdapter(p,repo,execute=execFileSync){
 try{
  return result(execute('python3',[path.join(ROOT,'two-host-build-adapter.py'),p.sha,p.tree,repo],{timeout:3000000,encoding:'utf8',stdio:['ignore','pipe','pipe'],maxBuffer:2*1024*1024}));
 }catch(e){
  const failure=buildFailureCode(e.stdout);
  if(failure)refuse(failure);
  if(e.code==='ETIMEDOUT')refuse('build_adapter_timeout');
  refuse('build_adapter_unclassified');
 }
}
function result(s){try{return JSON.parse(s);}catch{refuse('operation_response_invalid');}}
function curlRead(url){return result(run('/usr/bin/curl',['-fsS','--max-time','10','--header','Cache-Control: no-cache',url],{timeout:12000}));}
function liveReadiness(read=curlRead){return Object.fromEntries(Object.entries(ENDPOINTS).map(([k,url])=>[k,read(url)]));}
function isExact(value,release,mode){
 try{const r=releaseIdentity(value,mode);return r.sha===release.sha&&r.digest===release.digest&&r.schema===release.schema;}catch{return false;}
}
function wait(ms){return new Promise(r=>setTimeout(r,ms));}
async function retry(fn,count=15){
 for(let i=0;i<count;i++){
  try{if(await fn())return true;}catch{}
  await wait(2000);
 }
 return false;
}
// Only narrowly identified non-server-runtime changes qualify automatically.
// Everything else needs a separate trusted local compatibility proof for the
// exact base/digest, source tree and target; no candidate can bless itself.
function automaticPaths(paths){
 return paths.length>0&&paths.every(p=>typeof p==='string'&&!p.includes('..')&&!p.includes('\\')&&(
  p.startsWith('client/src/')||p.startsWith('client/public/')||p.startsWith('docs/')||
  /^scripts\/(?:two-host-[a-z0-9.-]+|stage-two-host-[a-z0-9.-]+|test-two-host-[a-z0-9.-]+|build-two-host-history-image\.cjs|coolify-two-host-history\.cjs)$/.test(p)
 ));
}
function approvedCompatibility(plan,changes,approvalFile){
 if(automaticPaths(changes))return true;
 try{
  const stat=fs.lstatSync(approvalFile);
  if(!stat.isFile()||(stat.mode&0o077)!==0||stat.uid!==process.getuid()||stat.size>65536)return false;
  const r=JSON.parse(fs.readFileSync(approvalFile,'utf8'));
  return r.version===1&&r.reviewed===true&&r.baseSha===plan.base.sha&&r.baseDigest===plan.base.digest&&
   r.baseSchema===plan.base.schema&&r.targetSha===plan.sha&&r.targetTree===plan.tree&&
   Array.isArray(r.paths)&&JSON.stringify([...r.paths].sort())===JSON.stringify([...changes].sort())&&
   typeof r.evidence==='string'&&r.evidence.length>=16&&r.evidence.length<=2048;
 }catch{return false;}
}
function cloudRuntime(op,base,b){
 if(!/^[a-z-]+$/.test(op)||![base,b].every(r=>SHA.test(r.sha)&&DIGEST.test(r.digest)&&Number.isSafeInteger(r.schema)))refuse('runtime_identity');
 const encode=r=>{
  const fields={sha:r.sha,digest:r.digest,schema:r.schema};
  for(const k of ['registryRef','imageId'])if(r[k]!==undefined)fields[k]=r[k];
  const val=JSON.stringify(fields);
  if(val.includes("'")||val.includes('\n'))refuse('runtime_argument');
  return "'"+val+"'";
 };
 const command='sudo -n python3 - '+op+' '+encode(base)+' '+encode(b);
 return result(run('/usr/bin/ssh',[...SSH,command],{input:fs.readFileSync(path.join(ROOT,'two-host-cloud-runtime.py')),timeout:720000}));
}
function macRuntime(op,base,b){return result(run('python3',[path.join(ROOT,'two-host-mac-runtime.py'),op,JSON.stringify(base),JSON.stringify(b)],{timeout:450000}));}
function requireOk(r){if(r?.ok!==true)refuse('runtime_operation_unverified');}
function buildRelease(b,base){return {...b,schema:base.schema};}
function opsFor({repo,approvalFile}){
 const read=()=>liveReadiness();
 return {
  defaultHead:()=>{const sha=head(),checks=checkDefault(sha);if(!checks.ok)refuse('default_ci_not_green');return sha;},
  liveReadiness:read,
  rollingCompatibility:p=>{
   const raw=run('git',['-C',repo,'diff','--name-only','--no-renames','-z',p.base.sha,p.sha]);
   return approvedCompatibility(p,raw.split('\0').filter(Boolean),approvalFile)&&cloudRuntime('policy',p.base,p.base).ok===true;
  },
  buildVerifiedImage:p=>runBuildAdapter(p,repo),
  schemaPreflight:(b,base)=>{const r=result(run('python3',[path.join(ROOT,'two-host-schema-preflight.py'),b.sha,b.imageId,String(base.schema)],{timeout:120000}));return r.ok===true&&r.appliedMigrations===base.schema;},
  encryptedBackup:sha=>result(run('python3',[path.join(ROOT,'two-host-backup-adapter.py'),sha],{timeout:1500000})),
  stageStandbys:(b,base)=>{const next=buildRelease(b,base);requireOk(cloudRuntime('stage',base,next));requireOk(macRuntime('stage',base,next));},
  verifyStandbys:(b,base)=>{const next=buildRelease(b,base);return cloudRuntime('standby',base,next).ok===true&&macRuntime('standby',base,next).ok===true;},
  switchOrigin:(origin,base,b)=>{const next=buildRelease(b,base);requireOk(origin==='cloud'?cloudRuntime('switch',base,next):macRuntime('switch',base,next));},
  verifyOrigin:(origin,b,base)=>retry(()=>isExact(curlRead(ENDPOINTS[origin]),buildRelease(b,base),'delegated')),
  drainPreviousWeb:(origin,base,b)=>{const next=buildRelease(b,base);requireOk(origin==='cloud'?cloudRuntime('drain',base,next):macRuntime('drain',base,next));},
  verifyNewWebs:async(b,base)=>{
   const next=buildRelease(b,base);
   if(cloudRuntime('web-ready',base,next).ok!==true||macRuntime('web-ready',base,next).ok!==true)return false;
   return retry(()=>['website','api','cloud','mac'].every(x=>isExact(curlRead(ENDPOINTS[x]),next,'delegated'))&&isExact(curlRead(ENDPOINTS.worker),base,'combined'));
  },
  handoffWorker:(base,b)=>requireOk(cloudRuntime('handoff',base,buildRelease(b,base))),
  verifyPromoted:next=>retry(()=>Object.entries(liveReadiness()).every(([n,d])=>isExact(d,next,n==='worker'?'combined':'delegated')),25),
  verifySingleWorker:b=>{
   const schema=b.schema??curlRead(ENDPOINTS.worker).checks.migrations.applied;
   const r={...b,schema};
   return cloudRuntime('sole',r,r).ok===true;
  },
  restoreWorker:(base,b)=>requireOk(cloudRuntime('restore-worker',base,buildRelease(b,base))),
  restoreOrigin:(origin,base,b)=>requireOk(origin==='cloud'?cloudRuntime('restore-origin',base,buildRelease(b,base)):macRuntime('restore',base,buildRelease(b,base))),
  recordHistory:receipt=>recordHistory(receipt,{uuid:HISTORY,readLive:read}),
 };
}
async function main(){
 const [mode,repo,stateDir]=process.argv.slice(2);
 if(!['--inspect','--once'].includes(mode)||!path.isAbsolute(repo||'')||!path.isAbsolute(stateDir||''))refuse('usage');
 const remote=run('git',['-C',repo,'remote','get-url','origin']);
 if(!['https://github.com/'+REPOSITORY+'.git','https://github.com/'+REPOSITORY,'git@github.com:'+REPOSITORY+'.git'].includes(remote))refuse('repository_scope');
 // Never checkout or run untrusted candidate code on the host.
 run('git',['-C',repo,'fetch','--no-tags','origin',BRANCH],{timeout:120000});
 const ops=opsFor({repo,approvalFile:path.join(stateDir,'compatibility.json')});
 const state=journal(stateDir);
 if(mode==='--once'){
  const recovered=await resumeReceipt({state,ops});
  if(recovered){console.log(JSON.stringify(recovered));return;}
 }
 const p=await observe({macPort:55247,workerPort:55206,cwd:repo,read:curlRead});
 if(mode==='--inspect'||!['zero_schema_change','already_live'].includes(p.kind)){
  console.log(JSON.stringify(p));return;
 }
 if(p.kind==='zero_schema_change'&&!ops.rollingCompatibility(p)){
  console.log(JSON.stringify({status:'waiting_for_rolling_compatibility_review',sha:p.sha}));return;
 }
 console.log(JSON.stringify(await runRelease(p,{state,ops})));
}
if(require.main===module)main().catch(e=>{console.error(e.code||'automatic_release_failed');process.exitCode=1;});
module.exports={automaticPaths,approvedCompatibility,isExact,opsFor,liveReadiness,buildFailureCode,runBuildAdapter};
