'use strict';
// Private-host transport seam. Repository trust pins are null, so there is
// no operational authority or public live entry. A separately reviewed
// private installation must pin the exact actual trust policy. The fixture path requires independently signed
// synthetic local approval-attestation/fence proofs and injected subprocess runner; never use it
// against a live Coolify target or real recovery package.
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),crypto=require('node:crypto');
const {spawnSync}=require('node:child_process');
const {buildPrivateNativeProgram}=require('./selectiveDekCoolifyPhaseCoordinator.cjs');
const {verifyMutationReceipt}=require('./selectiveDekCoolifyOwnerBridge.cjs');
const HEX=/^[a-f0-9]{64}$/,C=fs.constants,DOCKER='/usr/local/bin/docker',CTX='colima';
const DOMAIN=Buffer.from('OxSteed selective DEK private host receipt v1\0');
// These two pins are intentionally null in repository/runtime source. Only a
// separately reviewed private installation may replace these literal pins
// after authentic owner approval and independent positive physical fencing.
const INSTALLED_POLICY_PATH = null;
const INSTALLED_POLICY_SHA256 = null;
const PHP_SHA='aaf1bf9412184177a328a7d650ee883b26957b41440703fb57cae29caf5dbfcb';
const PRE=['snapshot_sha256','production_row_id','production_raw_value_sha256','production_wrapped_value_sha256','environment_rows','preview_present','existing_runtime_only_literal','production_is_shown_once'];
const BIND=['intentSha256','backupManifestSha256','packageSha256','originalSha256','compatibilitySha256','activeSha256','sourceSha256','fenceSha256'];
const TARGET=['containerId','imageId','applicationUuid','profileSha256','dbIdentitySha256','productionRowId','initialSnapshotSha256','initialRawValueSha256','initialProductionIsShownOnce','mutationSourceSha256'];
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
function owner(envelope,key,mode){
 const p=signedPayload(envelope,key);exact(p,p.version===2?[...OWNER,'reconciliation']:OWNER);
 check([1,2].includes(p.version)&&p.mode===mode&&p.purpose==='local-attestation-of-authenticated-owner-keyring-config-approval');digest(p.operationNonce);
 exact(p.binding,BIND);for(const k of BIND)digest(p.binding[k]);
 exact(p.target,TARGET);const t=p.target;digest(t.containerId);check(/^sha256:[a-f0-9]{64}$/.test(t.imageId)&&/^[A-Za-z0-9-]{8,64}$/.test(t.applicationUuid));
 for(const k of ['profileSha256','dbIdentitySha256','initialSnapshotSha256','initialRawValueSha256','mutationSourceSha256'])digest(t[k]);
 check(t.mutationSourceSha256===PHP_SHA&&Number.isSafeInteger(t.productionRowId)&&t.productionRowId>0&&typeof t.initialProductionIsShownOnce==='boolean');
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
function readRecord(file,withDigest=false){
 const fd=fs.openSync(file,C.O_RDONLY|C.O_NOFOLLOW|C.O_NONBLOCK);let bytes;
 try{const stat=fs.fstatSync(fd);check(stat.isFile()&&stat.uid===process.getuid()&&stat.nlink===1&&(stat.mode&0o7777)===0o600&&stat.size>0&&stat.size<=64*1024&&sameStat(stat,fs.lstatSync(file)));
  bytes=fs.readFileSync(fd);check(bytes.length===stat.size&&sameStat(stat,fs.fstatSync(fd))&&sameStat(stat,fs.lstatSync(file)));
  const row=JSON.parse(bytes.toString('utf8'));return withDigest?{row,sha256:sha(bytes)}:row;
 }finally{zero(bytes);fs.closeSync(fd);}
}
function journalEntering(root,p,phase,proofDigest){
 const dir=path.join(root,p.operationNonce),rootFd=openDir(root);let fd;
 try{
  fd=openDir(dir);const states=p.version===2?['reconciliation-intent-recorded','active-entering']:phase==='compatibility'?['intent-recorded','compatibility-entering']:
   ['intent-recorded','compatibility-entering','compatibility-verified','active-entering'];
  const names=states.map((s,i)=>String(i+1).padStart(2,'0')+'-'+s+'.json');
  check(same(fs.readdirSync(dir).sort(),names));
  for(let i=0;i<names.length;i++){
   const row=readRecord(path.join(dir,names[i]));exact(row,['version','operationNonce','binding','sequence','previous','state','proofDigest','productionAuthorized']);
   check(row.version===1&&row.operationNonce===p.operationNonce&&same(row.binding,p.binding)&&row.sequence===i+1&&row.previous===(states[i-1]||'new')&&
    row.state===states[i]&&row.productionAuthorized===false);digest(row.proofDigest);
   if(i===0)check(row.proofDigest===(p.version===2?sha(canonical({intentSha256:p.binding.intentSha256,reconciliation:p.reconciliation})):p.binding.intentSha256));
   if(i===names.length-1)check(row.proofDigest===proofDigest);
  }
  privateDir(root,rootFd);privateDir(dir,fd);
 }finally{if(fd!==undefined)fs.closeSync(fd);fs.closeSync(rootFd);}
}
function priorReconciliation(p,key,journalRoot,attemptRoot,requireFresh){
 check(p.version===2);
 const q=signedPayload(p.reconciliation,key);
 exact(q,['version','mode','purpose','priorOperationNonce','newOperationNonce','priorJournalSha256s','priorAttemptSha256','compatibilityProofSha256','compatibilityReceipt','compatibilityConfigSha256','censusSha256','totalRows','shadowRows','oldFleetStopped','noActiveAttempt','noCiphertext','observedAt','expiresAt']);
 check(q.version===1&&q.mode===p.mode&&q.purpose==='selective-dek-active-only-reconciliation'&&q.newOperationNonce===p.operationNonce&&q.priorOperationNonce!==p.operationNonce);
 digest(q.priorOperationNonce);digest(q.priorAttemptSha256);digest(q.compatibilityProofSha256);digest(q.censusSha256);
 check(Array.isArray(q.priorJournalSha256s)&&q.priorJournalSha256s.length===4);q.priorJournalSha256s.forEach(digest);
 check(q.compatibilityConfigSha256===p.binding.compatibilitySha256&&q.totalRows===139&&q.shadowRows===0&&q.oldFleetStopped===true&&q.noActiveAttempt===true&&q.noCiphertext===true);
 if(requireFresh)fresh(q.observedAt,q.expiresAt,30000);
 exact(q.compatibilityReceipt,PRE);check(q.compatibilityReceipt.snapshot_sha256===p.target.initialSnapshotSha256&&q.compatibilityReceipt.production_raw_value_sha256===p.target.initialRawValueSha256&&q.compatibilityReceipt.production_wrapped_value_sha256===p.ringDigests.compatibility&&q.compatibilityReceipt.production_row_id===p.target.productionRowId&&q.compatibilityReceipt.production_is_shown_once===p.target.initialProductionIsShownOnce&&q.compatibilityReceipt.existing_runtime_only_literal===true);
 const old=path.join(journalRoot,q.priorOperationNonce),oldAttempts=path.join(attemptRoot,q.priorOperationNonce);
 const rootFd=openDir(journalRoot),attemptRootFd=openDir(attemptRoot);let jfd,afd;
 try{
  jfd=openDir(old);afd=openDir(oldAttempts);
  const states=['intent-recorded','compatibility-entering','compatibility-verified','reconciliation-required'];
  const names=states.map((state,i)=>String(i+1).padStart(2,'0')+'-'+state+'.json');
  check(same(fs.readdirSync(old).sort(),names)&&same(fs.readdirSync(oldAttempts).sort(),['compatibility-attempt.json']));
  let binding,entering;
  for(let i=0;i<names.length;i++){
   const {row,sha256}=readRecord(path.join(old,names[i]),true);check(sha256===q.priorJournalSha256s[i]);
   exact(row,['version','operationNonce','binding','sequence','previous','state','proofDigest','productionAuthorized']);
   check(row.version===1&&row.operationNonce===q.priorOperationNonce&&row.sequence===i+1&&row.previous===(states[i-1]||'new')&&row.state===states[i]&&row.productionAuthorized===false);digest(row.proofDigest);
   if(i===0){binding=row.binding;exact(binding,BIND);for(const k of BIND)digest(binding[k]);check(row.proofDigest===binding.intentSha256&&binding.intentSha256!==p.binding.intentSha256&&['backupManifestSha256','packageSha256','originalSha256','compatibilitySha256','activeSha256'].every(k=>binding[k]===p.binding[k]));}
   else check(same(row.binding,binding));
   if(i===1)entering=row.proofDigest;if(i===2)check(row.proofDigest===q.compatibilityProofSha256);
  }
  const a=readRecord(path.join(oldAttempts,'compatibility-attempt.json'),true);check(a.sha256===q.priorAttemptSha256);exact(a.row,['version','operationNonce','phase','proofDigest','productionAuthorized']);check(a.row.version===1&&a.row.operationNonce===q.priorOperationNonce&&a.row.phase==='compatibility'&&a.row.proofDigest===entering&&a.row.productionAuthorized===false);
  privateDir(journalRoot,rootFd);privateDir(attemptRoot,attemptRootFd);privateDir(old,jfd);privateDir(oldAttempts,afd);
  return q;
 }finally{if(jfd!==undefined)fs.closeSync(jfd);if(afd!==undefined)fs.closeSync(afd);fs.closeSync(rootFd);fs.closeSync(attemptRootFd);}
}
function reservePriorReconciliation(root,p,prior){
 const fd=openDir(root);let claim;
 try{
  const file=path.join(root,'reconciliation-'+prior.priorOperationNonce+'.json');
  claim=fs.openSync(file,C.O_CREAT|C.O_EXCL|C.O_WRONLY|C.O_NOFOLLOW,0o600);
  fs.writeFileSync(claim,JSON.stringify({version:1,priorOperationNonce:prior.priorOperationNonce,newOperationNonce:p.operationNonce,proofSha256:sha(canonical(p.reconciliation)),productionAuthorized:false})+'\n');fs.fsyncSync(claim);fs.fsyncSync(fd);privateDir(root,fd);
 }finally{if(claim!==undefined)fs.closeSync(claim);fs.closeSync(fd);}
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
  version:1,mode:p.mode,purpose:'selective-dek-host-fence',challenge,operationNonce:p.operationNonce,phase,step,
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
 check(q.production_row_id===p.target.productionRowId&&q.existing_runtime_only_literal===true&&q.production_is_shown_once===p.target.initialProductionIsShownOnce&&
  typeof q.preview_present==='boolean'&&Number.isSafeInteger(q.environment_rows)&&q.environment_rows>0&&
  q.production_wrapped_value_sha256===p.ringDigests[phase==='compatibility'?'original':'compatibility']);
 if(phase==='compatibility'||p.version===2)check(q.snapshot_sha256===p.target.initialSnapshotSha256&&q.production_raw_value_sha256===p.target.initialRawValueSha256);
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
// A pinned private file may contain public trust metadata, never private
// signing keys or raw runtime config. The parent directory and file must
// remain exact owner-controlled identities across access.
function openBoundPrivate(file,max){
 check(typeof file==='string'&&path.isAbsolute(file)&&path.normalize(file)===file);
 const parent=path.dirname(file),parentFd=openDir(parent);let fd;
 try{
  fd=fs.openSync(file,C.O_RDONLY|C.O_NOFOLLOW|C.O_NONBLOCK);
  const stat=fs.fstatSync(fd);check(stat.isFile()&&stat.uid===process.getuid()&&stat.nlink===1&&
   [0o400,0o600].includes(stat.mode&0o7777)&&stat.size>0&&stat.size<=max&&sameStat(stat,fs.lstatSync(file)));
  return {file,parent,parentFd,fd,stat};
 }catch(e){if(fd!==undefined)fs.closeSync(fd);fs.closeSync(parentFd);throw e;}
}
function checkBoundPrivate(v){
 privateDir(v.parent,v.parentFd);check(sameStat(v.stat,fs.fstatSync(v.fd))&&sameStat(v.stat,fs.lstatSync(v.file)));
}
function readBoundPrivate(v){
 checkBoundPrivate(v);const data=Buffer.alloc(v.stat.size);let good=false;
 try{for(let offset=0;offset<data.length;){const n=fs.readSync(v.fd,data,offset,data.length-offset,offset);check(n>0);offset+=n;}
  checkBoundPrivate(v);good=true;return data;
 }finally{if(!good)zero(data);}
}
function closeBoundPrivate(v){fs.closeSync(v.fd);fs.closeSync(v.parentFd);}
function publicKey(encoded){
 check(typeof encoded==='string'&&/^[A-Za-z0-9+/]{59}=$/.test(encoded));
 const der=Buffer.from(encoded,'base64');
 try{check(der.length===44&&der.toString('base64')===encoded);const k=crypto.createPublicKey({key:der,format:'der',type:'spki'});
  check(k.type==='public'&&k.asymmetricKeyType==='ed25519');return k;
 }finally{zero(der);}
}
const POLICY=['version','mode','ownerExpectation','localApprovalAttestationPublicKeyDer','fenceAttestationPublicKeyDer',
 'journalRoot','attemptRoot','observerPath','observerSourceSha256','nodeExecutablePath','nodeExecutableSha256','dockerExecutableSha256'];
const OWNER_EXPECTATION=OWNER.filter(k=>!['issuedAt','expiresAt'].includes(k));
function loadPinnedPolicy(file,expectedDigest,mode){
 digest(expectedDigest);check(['actual','fixture'].includes(mode));let v,bytes;
 try{
  v=openBoundPrivate(file,128*1024);bytes=readBoundPrivate(v);check(sha(bytes)===expectedDigest);
  const policy=JSON.parse(bytes.toString('utf8'));
  // Exact compact JSON bytes prevent ambiguous duplicate members.
  check(bytes.equals(Buffer.from(JSON.stringify(policy)))||bytes.equals(Buffer.from(JSON.stringify(policy)+'\n')));
  exact(policy,POLICY);check(policy.version===1&&policy.mode===mode);
  exact(policy.ownerExpectation,policy.ownerExpectation.version===2?[...OWNER_EXPECTATION,'reconciliation']:OWNER_EXPECTATION);check(policy.ownerExpectation.mode===mode);
  const approvalKey=publicKey(policy.localApprovalAttestationPublicKeyDer),fenceKey=publicKey(policy.fenceAttestationPublicKeyDer);
  check(sha(approvalKey.export({type:'spki',format:'der'}))!==sha(fenceKey.export({type:'spki',format:'der'})));
  for(const key of ['observerSourceSha256','nodeExecutableSha256','dockerExecutableSha256'])digest(policy[key]);
  check(typeof policy.observerPath==='string'&&path.dirname(policy.observerPath)===path.dirname(file)&&policy.observerPath!==file);
  check(typeof policy.nodeExecutablePath==='string'&&path.isAbsolute(policy.nodeExecutablePath));
  privateDir(policy.journalRoot);privateDir(policy.attemptRoot);check(policy.journalRoot!==policy.attemptRoot);
  // Validate the exact observer file independently at policy load. The
  // invocation pins/rehashes its descriptor again; no path TOCTOU.
  let observer,source;
  try{observer=openBoundPrivate(policy.observerPath,1024*1024);source=readBoundPrivate(observer);check(sha(source)===policy.observerSourceSha256);}
  finally{zero(source);if(observer)closeBoundPrivate(observer);}
  checkBoundPrivate(v);return {policy,approvalKey,fenceKey};
 }finally{zero(bytes);if(v)closeBoundPrivate(v);}
}
function executableDigest(file){
 check(typeof file==='string'&&path.isAbsolute(file)&&fs.realpathSync(file)===file);
 const fd=fs.openSync(file,C.O_RDONLY|C.O_NOFOLLOW);const data=Buffer.alloc(128*1024);
 try{const st=fs.fstatSync(fd);check(st.isFile()&&(st.mode&0o111)!==0&&(st.mode&0o022)===0&&st.size>0&&st.size<=256*1024*1024&&sameStat(st,fs.lstatSync(file)));
  const h=crypto.createHash('sha256');let offset=0;while(offset<st.size){const n=fs.readSync(fd,data,0,Math.min(data.length,st.size-offset),offset);check(n>0);h.update(data.subarray(0,n));offset+=n;}
  check(sameStat(st,fs.fstatSync(fd))&&sameStat(st,fs.lstatSync(file)));return h.digest('hex');
 }finally{zero(data);fs.closeSync(fd);}
}
function pinnedObserver(policy,run,checkExecutable){
 return request=>{
  let v,source,input,r;
  try{
   if(checkExecutable)check(executableDigest(policy.nodeExecutablePath)===policy.nodeExecutableSha256);
   v=openBoundPrivate(policy.observerPath,1024*1024);source=readBoundPrivate(v);check(sha(source)===policy.observerSourceSha256);
   input=Buffer.from(JSON.stringify(request));
   // Verify descriptor bytes again inside the child BEFORE compiling them;
   // the fixed loader receives only public source hash/path, the exact
   // observer source is on fd3 and challenge metadata is on stdin.
   const loader="'use strict';const fs=require('node:fs'),crypto=require('node:crypto'),Module=require('node:module'),path=require('node:path');"+
    "const b=fs.readFileSync(3);if(crypto.createHash('sha256').update(b).digest('hex')!=="+JSON.stringify(policy.observerSourceSha256)+
    ")process.exit(1);const file="+JSON.stringify(policy.observerPath)+";const m=new Module(file,module);m.filename=file;m.paths=Module._nodeModulePaths(path.dirname(file));m._compile(b.toString('utf8'),file);";
   r=run(policy.nodeExecutablePath,['-e',loader],{input,stdio:['pipe','pipe','pipe',v.fd],
    env:{PATH:'/usr/local/bin:/opt/homebrew/bin:/usr/bin:/bin',HOME:os.homedir(),LANG:'C',LC_ALL:'C'},
    cwd:path.dirname(policy.observerPath),timeout:25000,killSignal:'SIGKILL',maxBuffer:65536});
   check(r&&r.status===0&&!r.error&&!r.signal&&Buffer.isBuffer(r.stdout)&&Buffer.isBuffer(r.stderr)&&r.stderr.length===0);
   checkBoundPrivate(v);const result=JSON.parse(r.stdout.toString('utf8'));return result;
  }finally{zero(source);zero(input);zero(r?.stdout);zero(r?.stderr);if(v)closeBoundPrivate(v);}
 };
}
function installedFactory({file,expectedDigest,mode,ownerApprovalAttestation,observeSpawn,nativeSpawn,checkExecutable,activeOnly=false}){
 const {policy,approvalKey,fenceKey}=loadPinnedPolicy(file,expectedDigest,mode);
 const p=owner(ownerApprovalAttestation,approvalKey,mode);check((p.version===2)===activeOnly);
 const expectation=Object.fromEntries((p.version===2?[...OWNER_EXPECTATION,'reconciliation']:OWNER_EXPECTATION).map(k=>[k,p[k]]));
 check(same(expectation,policy.ownerExpectation));
 if(checkExecutable){
  check(mode==='actual'&&policy.nodeExecutablePath===fs.realpathSync(process.execPath)&&executableDigest(policy.nodeExecutablePath)===policy.nodeExecutableSha256);
  const dockerPath=fs.realpathSync(DOCKER);check(executableDigest(dockerPath)===policy.dockerExecutableSha256);
 }
 const observer=pinnedObserver(policy,observeSpawn,checkExecutable);
 const observeFence=request=>{
  const current=loadPinnedPolicy(file,expectedDigest,mode);check(same(current.policy,policy));
  return observer(request);
 };
 const spawn=checkExecutable?((bin,args,options)=>{check(bin===DOCKER&&executableDigest(fs.realpathSync(DOCKER))===policy.dockerExecutableSha256);return nativeSpawn(bin,args,options);}):nativeSpawn;
 return transportCore({p,ownerApprovalAttestation,fencePublicKey:fenceKey,observeFence,journalRoot:policy.journalRoot,attemptRoot:policy.attemptRoot,spawn});
}
// Repository source refuses before touching any input, path or process.
// Actual invocation exists only in an explicitly pinned, privately installed
// copy. It accepts only the signed local attestation; paths, public keys,
// observer, roots and native runner are fixed by the private policy/source.
function createPrivateHostTransport(input,activeOnly){
 try{
  check(typeof INSTALLED_POLICY_PATH==='string'&&typeof INSTALLED_POLICY_SHA256==='string');digest(INSTALLED_POLICY_SHA256);
  exact(input,['ownerApprovalAttestation']);
  return installedFactory({file:INSTALLED_POLICY_PATH,expectedDigest:INSTALLED_POLICY_SHA256,mode:'actual',
   ownerApprovalAttestation:input.ownerApprovalAttestation,observeSpawn:spawnSync,nativeSpawn:spawnSync,checkExecutable:true,activeOnly});
 }catch(_){throw fail();}
}
function createPrivateCoolifyHostTransport(input){return createPrivateHostTransport(input,false);}
function createPrivateActiveOnlyHostTransport(input){return createPrivateHostTransport(input,true);}
function createSyntheticHostTransportInternal(input,activeOnly=false){
 check(process.env.NODE_ENV==='test');
 exact(input,['syntheticOnly','ownerApprovalAttestation','localApprovalAttestationPublicKey','fencePublicKey','observeFence','journalRoot','attemptRoot','spawn']);
 const {syntheticOnly,ownerApprovalAttestation,localApprovalAttestationPublicKey,fencePublicKey,observeFence,journalRoot,attemptRoot,spawn}=input;
 check(syntheticOnly===true&&typeof observeFence==='function'&&typeof spawn==='function'&&journalRoot!==attemptRoot);
 const p=owner(ownerApprovalAttestation,localApprovalAttestationPublicKey,'fixture');check((p.version===2)===activeOnly);
 check(fencePublicKey.type==='public'&&fencePublicKey.asymmetricKeyType==='ed25519'&&
  sha(localApprovalAttestationPublicKey.export({type:'spki',format:'der'}))!==sha(fencePublicKey.export({type:'spki',format:'der'})));
 return transportCore({p,ownerApprovalAttestation,fencePublicKey,observeFence,journalRoot,attemptRoot,spawn});
}
function createInstalledFixtureHostTransport(input,activeOnly=false){
 try{
  check(process.env.NODE_ENV==='test');exact(input,['syntheticOnly','policyPath','policySha256','ownerApprovalAttestation','observeSpawn','nativeSpawn']);
  check(input.syntheticOnly===true&&typeof input.observeSpawn==='function'&&typeof input.nativeSpawn==='function');
  return installedFactory({file:input.policyPath,expectedDigest:input.policySha256,mode:'fixture',ownerApprovalAttestation:input.ownerApprovalAttestation,
   observeSpawn:input.observeSpawn,nativeSpawn:input.nativeSpawn,checkExecutable:false,activeOnly});
 }catch(_){throw fail();}
}
function transportCore({p,ownerApprovalAttestation,fencePublicKey,observeFence,journalRoot,attemptRoot,spawn}){
 const ownerProofSha256=sha(canonical(ownerApprovalAttestation));
 const fence=(phase,step,planSha256=null,journalProofDigest=null)=>fenceFor({p,ownerProofSha256,fenceKey:fencePublicKey,observeFence,phase,step,planSha256,journalProofDigest});
 const prior=p.version===2?priorReconciliation(p,fencePublicKey,journalRoot,attemptRoot,true):null;
 fence(prior?'active':'compatibility','open');
 if(prior)reservePriorReconciliation(attemptRoot,p,prior);
 const attempts=claims(attemptRoot,p);let phase=prior?'active':'compatibility',state='new',before,write,pending,lastReadbackPhase=null,finalSnapshotVerified=false;
 function inspect(expectedPhase){
  check(expectedPhase===phase&&state==='new');
  try{
   fence(phase,'before-inspect');const r=native(spawn,p.target,'inspect',null,undefined);readReceipt(r,p,phase);
   // Both phases keep the old fleet stopped. No unrelated row/app/cache
   // mutation is allowed between the compatibility readback and active CAS.
   if(phase==='active'){if(prior){priorReconciliation(p,fencePublicKey,journalRoot,attemptRoot,false);check(PRE.every(k=>r.receipt[k]===prior.compatibilityReceipt[k]));}else check(lastReadbackPhase==='compatibility'&&finalSnapshotVerified&&write&&PRE.every(k=>r.receipt[k]===write.receipt[k]));}
   fence(phase,'after-inspect');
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
   journalEntering(journalRoot,p,phase,entry);if(prior)priorReconciliation(p,fencePublicKey,journalRoot,attemptRoot,false);fence(phase,'immediate-replace',planSha256,entry);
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
   lastReadbackPhase=phase;finalSnapshotVerified=false;state=phase==='compatibility'?'new':'complete-config-only';if(phase==='compatibility')phase='active';
   return JSON.parse(JSON.stringify(r));
  }catch(_){state='ambiguous';throw fail('ambiguous');}
 }
 // Final independent raw snapshot after isolated probe and full-config
 // read. A later unrelated Coolify config edit is not silently accepted.
 function verifyPersistedSnapshot(expectedPhase){
  check(lastReadbackPhase===expectedPhase&&['new','complete-config-only'].includes(state)&&pending&&write);
  try{
   fence(expectedPhase,'before-final-snapshot',pending.planSha256,pending.entry);
   const r=native(spawn,p.target,'inspect',null,undefined);exact(r.receipt,PRE);
   check(r.backendPid!==write.backendPid&&PRE.every(k=>r.receipt[k]===write.receipt[k]));
   fence(expectedPhase,'after-final-snapshot',pending.planSha256,pending.entry);
   finalSnapshotVerified=true;return JSON.parse(JSON.stringify(r));
  }catch(_){state='ambiguous';throw fail('ambiguous');}
 }
 // Metadata only. Does not confer authority or expose recovery/row bytes.
 function operationMetadata(){return JSON.parse(JSON.stringify({mode:p.mode,operationNonce:p.operationNonce,binding:p.binding,target:p.target,
  ringDigests:p.ringDigests,selectedPurposes:p.selectedPurposes,keyIdVersion:p.keyIdVersion,fenceId:p.fenceId,journalRoot,ownerProofSha256,...(prior?{reconciliation:p.reconciliation}: {})}));}
 // Private coordinator can bind the actual challenged physical observer to
 // the age handoff and post-readback isolated probe, no caller success flag.
 function assertPhaseFence(scope,step){
  check(!['refused','ambiguous','closed'].includes(state));
  exact(scope,[...PHASE_BIND,'operationNonce','intentSha256','backupManifestSha256','sourceSha256','fenceSha256']);
  const after=['after-native-readback','after-native-write','after-isolated-candidate-proof','after-isolated-candidate-proof-readback'];
  check(['issue','consume','before-native-inspect','before-native-mutation',...after].includes(step));
  const selected=scope.phase,post=after.includes(step);
  check(['compatibility','active'].includes(selected)&&(post?lastReadbackPhase===selected:selected===phase));
  const from=selected==='compatibility'?'original':'compatibility',to=selected==='compatibility'?'compatibility':'active';
  check(scope.fenceId===p.fenceId&&scope.packageSha256===p.binding.packageSha256&&scope.operationNonce===p.operationNonce&&
   ['originalSha256','compatibilitySha256','activeSha256','intentSha256','backupManifestSha256','sourceSha256','fenceSha256'].every(k=>scope[k]===p.binding[k])&&
   scope.candidateSha256===p.binding[to+'Sha256']&&scope.currentSha256===p.binding[(post&&step!=='after-native-readback'&&step!=='after-isolated-candidate-proof'?to:from)+'Sha256']&&
   same(scope.ringDigests,p.ringDigests)&&same(scope.selectedPurposes,p.selectedPurposes)&&scope.keyIdVersion===p.keyIdVersion);
  try{fence(selected,'handoff-'+step,post?pending.planSha256:null,post?pending.entry:null);return true;}
  catch(_){state=post?'ambiguous':'refused';throw fail(post?'ambiguous':'refused');}
 }
 function close(){state='closed';attempts.close();}
 return Object.freeze({inspect,replace,readback,verifyPersistedSnapshot,operationMetadata,assertPhaseFence,close});
}
function createSyntheticHostTransport(input){try{return createSyntheticHostTransportInternal(input);}catch(_){throw fail();}}
function createSyntheticActiveOnlyHostTransport(input){try{return createSyntheticHostTransportInternal(input,true);}catch(_){throw fail();}}
module.exports=Object.freeze({createPrivateCoolifyHostTransport,createPrivateActiveOnlyHostTransport,
 ...(process.env.NODE_ENV==='test'?{testOnly:Object.freeze({createSyntheticHostTransport,createSyntheticActiveOnlyHostTransport,createInstalledFixtureHostTransport,createInstalledActiveOnlyFixtureHostTransport:input=>createInstalledFixtureHostTransport(input,true)})}:{})});
