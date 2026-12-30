'use strict';
// Uninstalled controller preflight. Fixed, read-only GitHub and registry
// commands, no deploy, pull, remote Coolify management, Docker mutation, or
// production authorization. A local candidate must already be pulled under a
// separately reviewed release plan.
const fs=require('node:fs'), os=require('node:os'), path=require('node:path');
const {createHash}=require('node:crypto');
const {execFileSync}=require('node:child_process');
const {REPOSITORY,BRANCH,ghJson}=require('./verify-web-release.cjs');
const {verifyHostedSource}=require('./verify-hosted-web-source.cjs');
const {verifyHostedReceipt}=require('./verify-hosted-web-receipt.cjs');
const IMAGE='ghcr.io/oxsteed/old-file-web-private';
const DIGEST=/^sha256:[a-f0-9]{64}$/;
const SHA=/^[a-f0-9]{40}$/;
const RUN=/^[1-9]\d{0,19}$/;
const MAX_ZIP=1024*1024;
const hash=b=>'sha256:'+createHash('sha256').update(b).digest('hex');
function requireThat(v,message){if(!v)throw Error(message);}
function command(program,args,maxBuffer=MAX_ZIP,timeout=30000){
  try{return execFileSync(program,args,{stdio:['ignore','pipe','pipe'],maxBuffer,timeout});}
  catch{throw Error(program+' read-only verification failed (details omitted)');}
}
function ghZip(id){
  requireThat(RUN.test(String(id)),'Invalid artifact id');
  return command('gh',['api','repos/'+REPOSITORY+'/actions/artifacts/'+id+'/zip']);
}
function decodeZip(bytes,attest){
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'ox-pull-receipt-'));
  try{
    const file=path.join(dir,'artifact.zip');fs.writeFileSync(file,bytes,{flag:'wx',mode:0o600});
    const members=command('unzip',['-Z1',file],4096).toString();
    requireThat(members==='web-image-receipt.json\n','Unexpected artifact members');
    const data=command('unzip',['-p',file,'web-image-receipt.json'],4096);
    const extracted=path.join(dir,'web-image-receipt.json');
    fs.writeFileSync(extracted,data,{flag:'wx',mode:0o600});
    attest(extracted);
    return JSON.parse(data);
  }finally{fs.rmSync(dir,{recursive:true,force:true});}
}
function verifyRun(run,id){
  requireThat(run && String(run.id)===id && run.path==='.github/workflows/web-image-private.yml'
    &&run.status==='completed'&&run.conclusion==='success'&&['workflow_dispatch','workflow_run'].includes(run.event)
    &&run.head_branch===BRANCH&&SHA.test(run.head_sha)&&run.repository?.full_name===REPOSITORY
    &&run.head_repository?.full_name===REPOSITORY&&Number.isSafeInteger(run.run_attempt)&&run.run_attempt>0,
    'Artifact run is not a trusted successful default publication');
}
function verifyAttestation(subject,sha){
  requireThat(SHA.test(sha),'Invalid attestation source');
  command('gh',['attestation','verify',subject,'--repo',REPOSITORY,
    '--signer-workflow',REPOSITORY+'/.github/workflows/web-image-private.yml',
    '--source-ref','refs/heads/'+BRANCH,'--source-digest',sha,
    '--deny-self-hosted-runners','--predicate-type','https://slsa.dev/provenance/v1'],4*MAX_ZIP,60000);
  return true;
}
function loadReceipt(id,{api=ghJson,zip=ghZip,decode=decodeZip,attest=verifyAttestation}={}){
  requireThat(RUN.test(id),'Numeric workflow run ID required');
  const get=route=>api(['api','repos/'+REPOSITORY+'/'+route]);
  const run=get('actions/runs/'+id);verifyRun(run,id);
  const sourceProof=verifyHostedSource(run.head_sha,api);
  const listing=get('actions/runs/'+id+'/artifacts?per_page=100');
  requireThat(Array.isArray(listing.artifacts)&&listing.total_count===listing.artifacts.length&&listing.total_count<=100,'Incomplete artifact inventory');
  const hits=listing.artifacts.filter(a=>a.name==='web-image-receipt');
  requireThat(hits.length===1,'Expected exactly one authenticated release artifact');
  const item=hits[0];
  requireThat(RUN.test(String(item.id))&&item.expired===false&&DIGEST.test(item.digest)
    &&Number.isSafeInteger(item.size_in_bytes)&&item.size_in_bytes>0&&item.size_in_bytes<=MAX_ZIP
    &&String(item.workflow_run?.id)===id&&item.workflow_run.head_sha===run.head_sha
    &&item.workflow_run.head_branch===BRANCH&&Date.parse(item.created_at)>=Date.parse(run.run_started_at)
    &&Date.parse(item.created_at)<=Date.parse(run.updated_at),'Artifact metadata is stale or unrelated');
  const bytes=zip(String(item.id));
  requireThat(Buffer.isBuffer(bytes)&&bytes.length<=MAX_ZIP&&bytes.length===item.size_in_bytes&&hash(bytes)===item.digest,'Artifact ZIP size or SHA256 mismatch');
  const receipt=decode(bytes,file=>{requireThat(attest(file,run.head_sha)===true,'Receipt signature verification refused')});
  requireThat(receipt&&receipt.kind===undefined&&receipt.gitSha===run.head_sha&&receipt.runId===id
    &&receipt.runAttempt===String(run.run_attempt)&&receipt.image===IMAGE&&receipt.architecture==='arm64'
    &&receipt.ciRunId===sourceProof.ciRunId&&receipt.packageVisibility==='private'&&receipt.buildProfile==='source-only-no-provider-config'&&receipt.nativeAppReady===true
    &&DIGEST.test(receipt.digest)&&DIGEST.test(receipt.configId),'Malformed or non-deployable publication receipt');
  return {receipt,run,sourceProof,artifact:{id:String(item.id),digest:item.digest}};
}
function registryRaw(wanted){
  requireThat(DIGEST.test(wanted),'Invalid registry manifest identity');
  // buildx uses locally configured registry credentials; no token is read,
  // echoed, supplied in argv, or returned. transport is authenticated HTTPS.
  return command('docker',['buildx','imagetools','inspect','--raw',IMAGE+'@'+wanted],2*MAX_ZIP);
}
function parseManifest(bytes,wanted){
  requireThat(Buffer.isBuffer(bytes)&&bytes.length<=2*MAX_ZIP,'Registry manifest exceeds bounds');
  // CLI may append a newline. Accept only exact bytes or a single terminal
  // newline removal when the independently known digest matches.
  if(hash(bytes)!==wanted&&bytes.at(-1)===10)bytes=bytes.subarray(0,-1);
  requireThat(hash(bytes)===wanted,'Registry manifest bytes differ from immutable digest');
  return JSON.parse(bytes);
}
function verifyRegistry(wanted,raw=registryRaw){
  requireThat(DIGEST.test(wanted),'Invalid registry digest');
  let m=parseManifest(raw(wanted),wanted),platformDigest=wanted;
  if(Array.isArray(m.manifests)){
    const hits=m.manifests.filter(x=>x.platform?.os==='linux'&&x.platform?.architecture==='arm64');
    requireThat(hits.length===1&&DIGEST.test(hits[0].digest),'Ambiguous ARM64 registry platform');
    platformDigest=hits[0].digest;m=parseManifest(raw(platformDigest),platformDigest);
  }
  requireThat(DIGEST.test(m.config?.digest)&&Array.isArray(m.layers)&&m.layers.length>0
    &&m.layers.every(l=>DIGEST.test(l.digest)&&Number.isSafeInteger(l.size)&&l.size>=0),'Unexpected registry manifest shape');
  return {indexDigest:wanted,platformDigest,configDigest:m.config.digest,compressedLayerBytes:m.layers.reduce((n,l)=>n+l.size,0)};
}
function localImage(reference){
  requireThat(reference.startsWith(IMAGE+'@')&&DIGEST.test(reference.slice(IMAGE.length+1)),'Invalid immutable local reference');
  const format='{"id":{{json .Id}},"os":{{json .Os}},"architecture":{{json .Architecture}},"revision":{{json (index .Config.Labels "org.opencontainers.image.revision")}},"repoDigests":{{json .RepoDigests}}}';
  return JSON.parse(command('docker',['--context','colima','image','inspect',reference,'--format',format],16384));
}
function inspectPullOnly(id,{api=ghJson,zip=ghZip,decode=decodeZip,raw=registryRaw,readImage=localImage,attest=verifyAttestation}={}){
  const evidence=loadReceipt(id,{api,zip,decode,attest});
  const {receipt}=evidence;
  const packageInfo=api(['api','users/oxsteed/packages/container/old-file-web-private']);
  requireThat(packageInfo.name==='old-file-web-private'&&packageInfo.visibility==='private'
    &&packageInfo.repository?.full_name===REPOSITORY,'Registry publication is not the approved private package');
  requireThat(attest('oci://'+IMAGE+'@'+receipt.digest,receipt.gitSha)===true,'Manifest signature verification refused');
  const manifest=verifyRegistry(receipt.digest,raw);
  requireThat(manifest.configDigest===receipt.configId,'Registry config differs from tested image');
  const info=readImage(IMAGE+'@'+receipt.digest);
  // Fresh current default proof again after all remote and local measurements.
  const sourceProof=verifyHostedSource(receipt.gitSha,api);
  const verified=verifyHostedReceipt({...evidence,sourceProof,manifest,info});
  return {...verified,artifact:evidence.artifact,compressedLayerBytes:manifest.compressedLayerBytes,
    liveInvocation:false,readOnly:true,releaseMutexAcquired:false,promotionPerformed:false,attestationsVerified:true,privatePackageVerified:true,buildProfile:receipt.buildProfile};
}
function currentPublication({api=ghJson}={}){
  const branch=api(['api','repos/'+REPOSITORY+'/branches/'+BRANCH]);
  const proof=verifyHostedSource(branch.commit?.sha,api);
  const runs=api(['api','repos/'+REPOSITORY+'/actions/workflows/web-image-private.yml/runs?branch='+BRANCH+'&per_page=30']);
  requireThat(Array.isArray(runs.workflow_runs),'Publication runs unavailable');
  const run=runs.workflow_runs.filter(r=>r.head_sha===proof.gitSha&&['workflow_dispatch','workflow_run'].includes(r.event))
    .sort((a,b)=>Number(b.id)-Number(a.id))[0];
  if(!run||run.status!=='completed'||run.conclusion!=='success')return {status:'waiting_for_current_verified_publication',gitSha:proof.gitSha};
  verifyRun(run,String(run.id));
  return {status:'publication_requires_receipt_and_attestation',runId:String(run.id),gitSha:proof.gitSha,productionAuthorized:false};
}
module.exports={inspectPullOnly,loadReceipt,verifyRegistry,parseManifest,hash,currentPublication,verifyAttestation};
