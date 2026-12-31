'use strict';
// Staged private-host transport. No operational trust roots installed and no
// production entrypoint. The fixture path requires independently signed
// synthetic local approval-attestation/fence proofs and injected subprocess runner; never use it
// against a live Coolify target or real recovery package.
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),crypto=require('node:crypto');
const {buildPrivateNativeProgram}=require('./selectiveDekCoolifyPhaseCoordinator.cjs');
const {verifyMutationReceipt}=require('./selectiveDekCoolifyOwnerBridge.cjs');
const HEX=/^[a-f0-9]{64}$/,C=fs.constants,DOCKER='/usr/local/bin/docker',CTX='colima';
const DOMAIN=Buffer.from('OxSteed selective DEK private host receipt v1\0');
const PHP_SHA='1806075e3172373c193071ee4b2473768d16392ba9baac6d475fd9aff15b619b';
const PRE=['snapshot_sha256','production_row_id','production_raw_value_sha256','production_wrapped_value_sha256','environment_rows','preview_present','existing_runtime_only_masked'];
const BIND=['intentSha256','backupManifestSha256','packageSha256','originalSha256','compatibilitySha256','activeSha256','sourceSha256','fenceSha256'];
const TARGET=['containerId','imageId','applicationUuid','profileSha256','dbIdentitySha256','productionRowId','initialSnapshotSha256','initialRawValueSha256','mutationSourceSha256'];
const OWNER=['version','mode','purpose','operationNonce','binding','target','ringDigests','selectedPurposes','keyIdVersion','fenceId',
 'authenticatedOwnerReplyId','authenticatedOwnerReplySha256','approvalQuestionSha256','issuedAt','expiresAt'];
const PLAN=['phase','expectedSnapshotSha256','expectedProductionRowId','expectedRawValueSha256','expectedWrappedValueSha256','expectedCandidateSha256','packageSha256','ownerAuthorityVerified','externalWriterFenceVerified','mutationAuthorized'];
const PHASE_BIND=['phase','fenceId','packageSha256','originalSha256','compatibilitySha256','activeSha256','currentSha256','candidateSha256','ringDigests','selectedPurposes','keyIdVersion'];
const sha=v=>crypto.createHash('sha256').update(v).digest('hex');
const zero=b=>{if(Buffer.isBuffer(b))b.fill(0);};
function fail(code='refused'){return Object.assign(Error('Private selective DEK host transport refused'),{code:'selective_dek_host_'+code});}
function check(v){if(!v)throw fail();}
function exact(o,keys){check(o&&[Object.prototype,null].includes(Object.getPrototypeOf(o))&&Reflect.ownKeys(o).length===keys.length&&keys.every(k=>{
 const d=Object.getOwnPropertyDescriptor(o,k);return d?.enumerable&&Object.hasOwn(d,'value');
}));}
function digest(v){check(typeof v==='string'&&HEX.test(v));return v;}
function canonical(v){
 if(v===null||typeof v==='boolean'||typeof v==='string'||(typeof v==='number'&&Number.isSafeInteger(v)))return JSON.stringify(v);
 if(Array.isArray(v)){check(Object.getPrototypeOf(v)===Array.prototype&&Reflect.ownKeys(v).length===v.length+1&&
  Array.from({length:v.length},(_,i)=>Object.getOwnPropertyDescriptor(v,String(i))).every(d=>d?.enumerable&&Object.hasOwn(d,'value')));
  return '['+v.map(canonical).join(',')+']';}
 check(v&&[Object.prototype,null].includes(Object.getPrototypeOf(v)));
 const keys=Object.keys(v).sort();exact(v,keys);
 return '{'+keys.map(k=>JSON.stringify(k)+':'+canonical(v[k])).join(',')+'}';
}
function same(a,b){return canonical(a)===canonical(b);}
function signedPayload(envelope,trustedKey){
 exact(envelope,['keyId','payload','signature']);
 check(trustedKey.type==='public'&&trustedKey.asymmetricKeyType==='ed25519');
 const fingerprint=sha(trustedKey.export({type:'spki',format:'der'}));check(envelope.keyId===fingerprint);
 check(typeof envelope.signature==='string'&&/^[A-Za-z0-9+/]{86}==$/.test(envelope.signature));
 const sig=Buffer.from(envelope.signature,'base64');check(sig.length===64&&sig.toString('base64')===envelope.signature);
 const payload=Buffer.concat([DOMAIN,Buffer.from(canonical(envelope.payload))]);
 try{check(crypto.verify(null,payload,trustedKey,sig));return JSON.parse(canonical(envelope.payload));}
 finally{zero(sig);zero(payload);}
}
function fresh(issued,expires,maxAge){
 const now=Date.now();check(Number.isSafeInteger(issued)&&Number.isSafeInteger(expires)&&issued<=now&&expires>=now&&expires>issued&&expires-issued<=maxAge&&now-issued<=maxAge);
}
function owner(envelope,key){
 const p=signedPayload(envelope,key);exact(p,OWNER);
 check(p.version===1&&p.mode==='fixture'&&p.purpose==='local-attestation-of-authenticated-owner-keyring-config-approval');digest(p.operationNonce);
 exact(p.binding,BIND);for(const k of BIND)digest(p.binding[k]);
 exact(p.target,TARGET);const t=p.target;digest(t.containerId);check(/^sha256:[a-f0-9]{64}$/.test(t.imageId)&&/^[A-Za-z0-9-]{8,64}$/.test(t.applicationUuid));
 for(const k of ['profileSha256','dbIdentitySha256','initialSnapshotSha256','initialRawValueSha256','mutationSourceSha256'])digest(t[k]);
 check(t.mutationSourceSha256===PHP_SHA&&Number.isSafeInteger(t.productionRowId)&&t.productionRowId>0);
 exact(p.ringDigests,['original','compatibility','active']);for(const v of Object.values(p.ringDigests))digest(v);
 check(new Set(Object.values(p.ringDigests)).size===3&&new Set([p.binding.originalSha256,p.binding.compatibilitySha256,p.binding.activeSha256]).size===3);
 check(Array.isArray(p.selectedPurposes)&&p.selectedPurposes.length>0&&new Set(p.selectedPurposes).size===p.selectedPurposes.length&&p.selectedPurposes.every(x=>['messaging','jsonb'].includes(x)));
 check(typeof p.keyIdVersion==='string'&&/^[a-z0-9]{2,16}$/.test(p.keyIdVersion)&&typeof p.fenceId==='string'&&/^[A-Za-z0-9_-]{16,128}$/.test(p.fenceId));
 check(typeof p.authenticatedOwnerReplyId==='string'&&/^[A-Za-z0-9_~:-]{8,256}$/.test(p.authenticatedOwnerReplyId));
 digest(p.authenticatedOwnerReplySha256);digest(p.approvalQuestionSha256);
 fresh(p.issuedAt,p.expiresAt,45*60*1000);return p;
}
function privateDir(dir,fd){
 check(typeof dir==='string'&&path.isAbsolute(dir)&&path.normalize(dir)===dir&&fs.realpathSync(dir)===dir);
 const stat=fs.lstatSync(dir),opened=fd===undefined?stat:fs.fstatSync(fd);
 check(stat.isDirectory()&&opened.isDirectory()&&stat.uid===process.getuid()&&opened.uid===stat.uid&&
  (stat.mode&0o7777)===0o700&&(opened.mode&0o7777)===0o700&&opened.ino===stat.ino&&opened.dev===stat.dev);
}
function openDir(dir){privateDir(dir);const fd=fs.openSync(dir,C.O_RDONLY|C.O_DIRECTORY|C.O_NOFOLLOW);try{privateDir(dir,fd);return fd;}catch(e){fs.closeSync(fd);throw e;}}
function sameStat(a,b){return ['ino','dev','uid','nlink','size','mtimeMs','ctimeMs','mode'].every(k=>a[k]===b[k]);}
function readRecord(file){
 const fd=fs.openSync(file,C.O_RDONLY|C.O_NOFOLLOW|C.O_NONBLOCK);let bytes;
 try{const stat=fs.fstatSync(fd);check(stat.isFile()&&stat.uid===process.getuid()&&stat.nlink===1&&(stat.mode&0o7777)===0o600&&stat.size>0&&stat.size<=64*1024&&sameStat(stat,fs.lstatSync(file)));
  bytes=fs.readFileSync(fd);check(bytes.length===stat.size&&sameStat(stat,fs.fstatSync(fd))&&sameStat(stat,fs.lstatSync(file)));
  return JSON.parse(bytes.toString('utf8'));
 }finally{zero(bytes);fs.closeSync(fd);}
}
function journalEntering(root,p,phase,proofDigest){
 const dir=path.join(root,p.operationNonce),rootFd=openDir(root);let fd;
 try{
  fd=openDir(dir);const states=phase==='compatibility'?['intent-recorded','compatibility-entering']:
   ['intent-recorded','compatibility-entering','compatibility-verified','active-entering'];
  const names=states.map((s,i)=>String(i+1).padStart(2,'0')+'-'+s+'.json');
  check(same(fs.readdirSync(dir).sort(),names));
  for(let i=0;i<names.length;i++){
   const row=readRecord(path.join(dir,names[i]));exact(row,['version','operationNonce','binding','sequence','previous','state','proofDigest','productionAuthorized']);
   check(row.version===1&&row.operationNonce===p.operationNonce&&same(row.binding,p.binding)&&row.sequence===i+1&&row.previous===(states[i-1]||'new')&&
    row.state===states[i]&&row.productionAuthorized===false);digest(row.proofDigest);
   if(i===0)check(row.proofDigest===p.binding.intentSha256);
   if(i===names.length-1)check(row.proofDigest===proofDigest);
  }
  privateDir(root,rootFd);privateDir(dir,fd);
 }finally{if(fd!==undefined)fs.closeSync(fd);fs.closeSync(rootFd);}
}
function claims(root,p){
 const rootFd=openDir(root);let fd,closed=false;
 try{
  // Restart/reopening a nonce is intentionally forbidden even if no attempt
  // file was ever acknowledged. The owner uses separate reconciliation.
  const dir=path.join(root,p.operationNonce);fs.mkdirSync(dir,{mode:0o700});fs.fsyncSync(rootFd);fd=openDir(dir);
  return Object.freeze({enter(phase,proofDigest){
   check(!closed&&['compatibility','active'].includes(phase));digest(proofDigest);privateDir(root,rootFd);privateDir(dir,fd);
   const f=fs.openSync(path.join(dir,phase+'-attempt.json'),C.O_CREAT|C.O_EXCL|C.O_WRONLY|C.O_NOFOLLOW,0o600);
   try{fs.writeFileSync(f,JSON.stringify({version:1,operationNonce:p.operationNonce,phase,proofDigest,productionAuthorized:false})+'\n');fs.fsyncSync(f);}
   finally{fs.closeSync(f);}
   fs.fsyncSync(fd);privateDir(root,rootFd);privateDir(dir,fd);
  },close(){if(!closed){closed=true;fs.closeSync(fd);fs.closeSync(rootFd);}}});
 }catch(e){if(fd!==undefined)fs.closeSync(fd);fs.closeSync(rootFd);throw e;}
}
function fenceFor({p,ownerProofSha256,fenceKey,observeFence,phase,step,planSha256=null,journalProofDigest=null}){
 fresh(p.issuedAt,p.expiresAt,45*60*1000);
 const challenge=crypto.randomBytes(32).toString('hex'),request=Object.freeze({
  version:1,mode:'fixture',purpose:'selective-dek-host-fence',challenge,operationNonce:p.operationNonce,phase,step,
  ownerProofSha256,packageSha256:p.binding.packageSha256,fenceSha256:p.binding.fenceSha256,targetProfileSha256:p.target.profileSha256,
  planSha256,journalProofDigest
 });
 const started=Date.now();
 const proof=signedPayload(observeFence(request),fenceKey);
 exact(proof,['request','observedAt','expiresAt','oldFleetStopped','noWorkerStarted','noCompetingDeployment','externalWriterFenceVerified',
  'noOldWriters','routeClosureSha256','stoppedFleetSha256','backupLeaseSha256','releaseLeaseSha256','writerCensusSha256']);
 for(const k of ['routeClosureSha256','stoppedFleetSha256','backupLeaseSha256','releaseLeaseSha256','writerCensusSha256'])digest(proof[k]);
 check(same(proof.request,request)&&proof.observedAt>=started&&proof.oldFleetStopped===true&&proof.noWorkerStarted===true&&
  proof.noCompetingDeployment===true&&proof.externalWriterFenceVerified===true&&proof.noOldWriters===true);
 fresh(proof.observedAt,proof.expiresAt,30000);
}
function childRunner(spawn,args,input){
 let r,ok=false;
 try{
  r=spawn(DOCKER,['--context',CTX,...args],{input,stdio:['pipe','pipe','pipe'],env:{PATH:'/usr/local/bin:/opt/homebrew/bin:/usr/bin:/bin',HOME:os.homedir(),LANG:'C',LC_ALL:'C'},timeout:25000,killSignal:'SIGKILL',maxBuffer:65536});
  check(r&&r.status===0&&!r.error&&!r.signal&&Buffer.isBuffer(r.stdout)&&Buffer.isBuffer(r.stderr)&&r.stderr.length===0);
  ok=true;return r.stdout;
 }finally{zero(r?.stderr);if(!ok)zero(r?.stdout);}
}
function pin(spawn,t){
 let out;try{out=childRunner(spawn,['inspect','--format','{{.Id}} {{.Image}} {{.State.Running}}',t.containerId]);
  check(out.toString('ascii').trim()===t.containerId+' '+t.imageId+' true');
 }finally{zero(out);}
}
function native(spawn,t,mode,plan,input){
 const program=buildPrivateNativeProgram({applicationUuid:t.applicationUuid,mode,plan});
 let out;try{pin(spawn,t);out=childRunner(spawn,['exec','-i',t.containerId,'php','-r',program],input);
  const r=JSON.parse(out.toString('utf8'));exact(r,['operation','backendPid','dbIdentitySha256','receipt']);
  check(r.operation===mode&&Number.isSafeInteger(r.backendPid)&&r.backendPid>0&&r.dbIdentitySha256===t.dbIdentitySha256);return r;
 }finally{zero(out);}
}
function readReceipt(r,p,phase){
 exact(r.receipt,PRE);const q=r.receipt;
 for(const k of ['snapshot_sha256','production_raw_value_sha256','production_wrapped_value_sha256'])digest(q[k]);
 check(q.production_row_id===p.target.productionRowId&&q.existing_runtime_only_masked===true&&
  typeof q.preview_present==='boolean'&&Number.isSafeInteger(q.environment_rows)&&q.environment_rows>0&&
  q.production_wrapped_value_sha256===p.ringDigests[phase==='compatibility'?'original':'compatibility']);
 if(phase==='compatibility')check(q.snapshot_sha256===p.target.initialSnapshotSha256&&q.production_raw_value_sha256===p.target.initialRawValueSha256);
}
function checkPlan(p,phase,phaseBinding,plan,before,raw){
 exact(phaseBinding,PHASE_BIND);exact(plan,PLAN);
 const from=phase==='compatibility'?'original':'compatibility',to=phase==='compatibility'?'compatibility':'active';
 check(phaseBinding.phase===phase&&phaseBinding.fenceId===p.fenceId&&phaseBinding.packageSha256===p.binding.packageSha256&&
  ['originalSha256','compatibilitySha256','activeSha256'].every(k=>phaseBinding[k]===p.binding[k])&&
  phaseBinding.currentSha256===p.binding[from+'Sha256']&&phaseBinding.candidateSha256===p.binding[to+'Sha256']&&
  same(phaseBinding.ringDigests,p.ringDigests)&&same(phaseBinding.selectedPurposes,p.selectedPurposes)&&phaseBinding.keyIdVersion===p.keyIdVersion);
 const r=before.receipt;
 check(plan.phase===phase&&plan.expectedSnapshotSha256===r.snapshot_sha256&&plan.expectedProductionRowId===r.production_row_id&&
  plan.expectedRawValueSha256===r.production_raw_value_sha256&&plan.expectedWrappedValueSha256===p.ringDigests[from]&&
  plan.expectedCandidateSha256===p.ringDigests[to]&&plan.packageSha256===p.binding.packageSha256&&plan.ownerAuthorityVerified===false&&
  plan.externalWriterFenceVerified===false&&plan.mutationAuthorized===false&&Buffer.isBuffer(raw)&&raw.length>0&&raw.length<=1024*1024&&sha(raw)===plan.expectedCandidateSha256);
 return sha(JSON.stringify({binding:phaseBinding,plan,db:before.dbIdentitySha256,backendPid:before.backendPid}));
}
// No installed actual trust roots, no operational caller. A separately reviewed
// private installation would have to pin genuine trust policy, owner proof,
// host target and fence observer; do not replace this refusal with env flags.
function createPrivateCoolifyHostTransport(){throw fail();}
function createSyntheticHostTransportInternal(input){
 check(process.env.NODE_ENV==='test');
 exact(input,['syntheticOnly','ownerApprovalAttestation','localApprovalAttestationPublicKey','fencePublicKey','observeFence','journalRoot','attemptRoot','spawn']);
 const {syntheticOnly,ownerApprovalAttestation,localApprovalAttestationPublicKey,fencePublicKey,observeFence,journalRoot,attemptRoot,spawn}=input;
 check(syntheticOnly===true&&typeof observeFence==='function'&&typeof spawn==='function'&&journalRoot!==attemptRoot);
 const p=owner(ownerApprovalAttestation,localApprovalAttestationPublicKey);
 check(fencePublicKey.type==='public'&&fencePublicKey.asymmetricKeyType==='ed25519'&&
  sha(localApprovalAttestationPublicKey.export({type:'spki',format:'der'}))!==sha(fencePublicKey.export({type:'spki',format:'der'})));
 const ownerProofSha256=sha(canonical(ownerApprovalAttestation));
 const fence=(phase,step,planSha256=null,journalProofDigest=null)=>fenceFor({p,ownerProofSha256,fenceKey:fencePublicKey,observeFence,phase,step,planSha256,journalProofDigest});
 fence('compatibility','open');
 const attempts=claims(attemptRoot,p);let phase='compatibility',state='new',before,write,pending;
 function inspect(expectedPhase){
  check(expectedPhase===phase&&state==='new');
  try{
   fence(phase,'before-inspect');const r=native(spawn,p.target,'inspect',null,undefined);readReceipt(r,p,phase);fence(phase,'after-inspect');
   before=JSON.parse(JSON.stringify(r));state='inspected';return JSON.parse(JSON.stringify(r));
  }catch(_){state='refused';throw fail();}
 }
 function replace(request,raw){
  check(state==='inspected');let copy,entered=false;
  try{
   exact(request,['phaseBinding','plan']);const {phaseBinding,plan}=request;
   const entry=checkPlan(p,phase,phaseBinding,plan,before,raw),planSha256=sha(canonical(plan));
   journalEntering(journalRoot,p,phase,entry);fence(phase,'before-replace',planSha256,entry);
   // One durable exact attempt marker, even if subsequent execution times out.
   attempts.enter(phase,entry);entered=true;state='entering';
   journalEntering(journalRoot,p,phase,entry);fence(phase,'immediate-replace',planSha256,entry);
   copy=Buffer.from(raw);const r=native(spawn,p.target,'replace',plan,copy);
   verifyMutationReceipt({before:before.receipt,after:r.receipt,plan});
   fence(phase,'after-replace',planSha256,entry);
   write=JSON.parse(JSON.stringify(r));pending={planSha256,entry};state='written';return JSON.parse(JSON.stringify(r));
  }catch(_){state=entered?'ambiguous':'refused';throw fail(entered?'ambiguous':'refused');}
  finally{zero(copy);}
 }
 function readback(expectedPhase){
  check(state==='written'&&expectedPhase===phase);
  try{
   fence(phase,'before-readback',pending.planSha256,pending.entry);
   const r=native(spawn,p.target,'inspect',null,undefined);exact(r.receipt,PRE);
   check(r.backendPid!==write.backendPid&&PRE.every(k=>r.receipt[k]===write.receipt[k]));
   fence(phase,'after-readback',pending.planSha256,pending.entry);
   state=phase==='compatibility'?'new':'complete-config-only';if(phase==='compatibility')phase='active';
   return JSON.parse(JSON.stringify(r));
  }catch(_){state='ambiguous';throw fail('ambiguous');}
 }
 function close(){state='closed';attempts.close();}
 return Object.freeze({inspect,replace,readback,close});
}
function createSyntheticHostTransport(input){try{return createSyntheticHostTransportInternal(input);}catch(_){throw fail();}}
module.exports=Object.freeze({createPrivateCoolifyHostTransport,
 ...(process.env.NODE_ENV==='test'?{testOnly:Object.freeze({createSyntheticHostTransport})}:{})});
