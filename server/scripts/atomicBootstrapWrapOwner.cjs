'use strict';
// Owner-only source primitive. No CLI/default env, network, process invocation,
// production adapter, automatic activation, or secret output.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {parseAppEnv}=require('./offlineSnapshotKeyContinuity.cjs');
const {prepareBootstrapWrappingPatch,verifyBootstrapWrappingTransition}=require('./bootstrapKeyringContinuity');
const NAMES=['OXSTEED_KEK','OXSTEED_DEK_KEYRING','OXSTEED_TIN_HMAC_KEY'];
const MAGIC=Buffer.from('OXSTEED-WRAP-OWNER-v1\0');
const AGE_HEADER=Buffer.from('age-encryption.org/v1\n');
const MAX=2*1024*1024,MAX_PACKAGE=MAX*12+4096,ID=/^[a-z][a-z0-9_-]{0,31}$/;
function refuse(code){const e=Error('Owner bootstrap wrap refused');e.code='owner_wrap_'+code;throw e;}
function safe(fn){try{return fn();}catch(e){if(typeof e?.code==='string'&&/^owner_wrap_[a-z_]+$/.test(e.code))throw e;refuse('failed');}}
const hash=b=>crypto.createHash('sha256').update(b).digest('hex');
function same(a,b){return a.length===b.length&&crypto.timingSafeEqual(a,b);}
function clean(e){if(e)for(const k of Object.keys(e))delete e[k];}
function parse(b){try{return parseAppEnv(b);}catch{refuse('env');}}
function exact(b,digest){if(!Buffer.isBuffer(b)||b.length>MAX||typeof digest!=='string'||! /^[0-9a-f]{64}$/.test(digest)||hash(b)!==digest)refuse('snapshot');}
function patchBytes(input,patch){
 const found=new Set(),pieces=[];
 // Parse validated first; replacement preserves all unrelated bytes, position
 // and newline status. Only missing patch lines append (separator as needed).
 for(let i=0;i<input.length;){
  const lf=input.indexOf(10,i),end=lf<0?input.length:lf+1;
  const eq=input.indexOf(61,i),name=input.subarray(i,eq).toString('ascii');
  if(NAMES.includes(name)){pieces.push(Buffer.from(name+'='+patch[name]+(lf<0?'':'\n')));found.add(name);}
  else pieces.push(input.subarray(i,end));
  i=end;
 }
 for(const name of NAMES)if(!found.has(name)){
  const last=pieces.at(-1);if(last.at(-1)!==10)pieces.push(Buffer.from('\n'));
  pieces.push(Buffer.from(name+'='+patch[name]+'\n'));
 }
 const out=Buffer.concat(pieces);for(const p of pieces)if(p.buffer!==input.buffer)p.fill(0);
 if(out.length>MAX){out.fill(0);refuse('env');}
 return out;
}
function equivalentUnrelated(old,next,patch){
 const o=parse(old),n=parse(next);let rebuilt;
 try{
  if(Object.keys(n).some(k=>!NAMES.includes(k)&&!Object.hasOwn(o,k)))refuse('unrelated');
  for(const k of Object.keys(o))if(!NAMES.includes(k)&&o[k]!==n[k])refuse('unrelated');
  // Full byte identity, not just selected parse outputs.
  rebuilt=patchBytes(old,patch);if(!same(rebuilt,next))refuse('unrelated');
  verifyBootstrapWrappingTransition(o,n);
 }finally{clean(o);clean(n);rebuilt?.fill(0);}
}
function encode(items){
 const pieces=[Buffer.from([items.length])];
 for(const item of items){
  const id=Buffer.from(item.id,'ascii'),header=Buffer.alloc(9);header[0]=id.length;
  header.writeUInt32BE(item.old.length,1);header.writeUInt32BE(item.next.length,5);
  pieces.push(header,id,item.old,item.next);
 }
 return Buffer.concat(pieces);
}
function decode(buf){
 let offset=1;const n=buf[0],items=[];
 if(!n||n>4)refuse('package');
 for(let i=0;i<n;i++){
  if(offset+9>buf.length)refuse('package');
  const idLen=buf[offset],a=buf.readUInt32BE(offset+1),b=buf.readUInt32BE(offset+5);offset+=9;
  if(!idLen||!a||!b||a>MAX||b>MAX||offset+idLen+a+b>buf.length)refuse('package');
  const id=buf.subarray(offset,offset+idLen).toString('ascii');offset+=idLen;
  if(!ID.test(id)||items.some(x=>x.id===id))refuse('package');
  const old=buf.subarray(offset,offset+a);offset+=a;const next=buf.subarray(offset,offset+b);offset+=b;
  items.push({id,old,next});
 }
 if(offset!==buf.length)refuse('package');
 return items;
}
function checkAdapter(adapter){
 if(!adapter||typeof adapter.encrypt!=='function'||typeof adapter.decrypt!=='function')refuse('input');
}
function checkEnvelope(bytes){
 // Trusted owner adapter must produce and authenticate an actual binary age
 // envelope. Header check is format screening, not a cryptographic proof.
 if(!Buffer.isBuffer(bytes)||bytes.length>MAX_PACKAGE||bytes.length<=AGE_HEADER.length||
  !same(bytes.subarray(0,AGE_HEADER.length),AGE_HEADER))refuse('package');
}
function withPackage(packageBytes,adapter,fn){
 checkAdapter(adapter);checkEnvelope(packageBytes);
 let body;
 try{
  body=adapter.decrypt(packageBytes);
  if(!Buffer.isBuffer(body)||body.length>MAX_PACKAGE||body.length<=MAGIC.length||
    !same(body.subarray(0,MAGIC.length),MAGIC))refuse('package_authentication');
  return fn(decode(body.subarray(MAGIC.length)));
 }catch(e){if(typeof e?.code==='string'&&/^owner_wrap_[a-z_]+$/.test(e.code))throw e;refuse('package_authentication');}
 finally{if(Buffer.isBuffer(body))body.fill(0);}
}
function verifyItems(items){
 let shared;
 try{
  for(const {old,next} of items){
   const n=parse(next);
   try{
    const patch=Object.fromEntries(NAMES.map(k=>[k,n[k]]));
    if(shared&&NAMES.some(k=>shared[k]!==patch[k]))refuse('host_key_mismatch');
    if(!shared)shared=patch;
    equivalentUnrelated(old,next,patch);
   }finally{clean(n);}
  }
 }finally{clean(shared);}
}
function prepareOwnerRecovery({snapshots,adapter,writeEncryptedPackage}){
 return safe(()=>{
  checkAdapter(adapter);
  if(!Array.isArray(snapshots)||!snapshots.length||snapshots.length>4||typeof writeEncryptedPackage!=='function')refuse('input');
  let env,k,prepared,body,encoded,sealed,readback;const items=[];
  try{
   for(const s of snapshots){
    if(!s||!ID.test(s.id)||items.some(x=>x.id===s.id))refuse('input');
    exact(s.envBytes,s.expectedSha256);
    // Copy source before callback: never allow a mutable caller buffer to
    // alter the exact rollback or candidate proven in this operation.
    const old=Buffer.from(s.envBytes);items.push({id:s.id,old});
    exact(old,s.expectedSha256);
   }
   env=parse(items[0].old);k=crypto.randomBytes(32);
   prepared=prepareBootstrapWrappingPatch({currentEnv:env,newKekHex:k.toString('hex')});
   for(const item of items)item.next=patchBytes(item.old,prepared.patch);
   verifyItems(items);
   encoded=encode(items);body=Buffer.concat([MAGIC,encoded]);sealed=adapter.encrypt(body);checkEnvelope(sealed);
   // The sink receives authenticated ciphertext ONLY. It must durably store
   // it, independently read it back, and return those bytes synchronously.
   // No target mutation here, and no raw candidate/rollback output.
   readback=writeEncryptedPackage(Buffer.from(sealed));
   if(!Buffer.isBuffer(readback)||!same(sealed,readback))refuse('custody_readback');
   withPackage(readback,adapter,decoded=>{
    verifyItems(decoded);
    if(decoded.length!==items.length||decoded.some((x,i)=>x.id!==items[i].id||!same(x.old,items[i].old)||!same(x.next,items[i].next)))refuse('custody_readback');
   });
   return Object.freeze({ok:true,hosts:items.length,purposes:prepared.proof.purposeCount,activeIdsPreserved:true,tinEquivalent:true,blindIndexEquivalent:true,packageReadbackVerified:true,activationChanged:false});
  }finally{clean(env);k?.fill(0);body?.fill(0);encoded?.fill(0);sealed?.fill(0);for(const x of items){x.old.fill(0);x.next?.fill(0);}}
 });
}
function readPrivate(file){
 let fd;
 try{
  fd=fs.openSync(file,fs.constants.O_RDONLY|fs.constants.O_NOFOLLOW|fs.constants.O_NONBLOCK);
  const stat=fs.fstatSync(fd);
  if(!stat.isFile()||stat.nlink!==1||stat.uid!==process.getuid()||(stat.mode&0o777)!==0o600||stat.size<1||stat.size>MAX)refuse('file_permissions');
  const bytes=Buffer.alloc(stat.size),extra=Buffer.alloc(1);let keep=false;
  try{
   let off=0;
   while(off<bytes.length){const count=fs.readSync(fd,bytes,off,bytes.length-off,null);if(!count)refuse('file_changed');off+=count;}
   if(fs.readSync(fd,extra,0,1,null)!==0)refuse('file_changed');
   const second=fs.fstatSync(fd);
   if(second.size!==stat.size||second.mtimeMs!==stat.mtimeMs||second.ctimeMs!==stat.ctimeMs)refuse('file_changed');
   keep=true;return {bytes,stat};
  }finally{extra.fill(0);if(!keep)bytes.fill(0);}
 }finally{if(fd!==undefined)fs.closeSync(fd);}
}
function syncDir(dir){const fd=fs.openSync(dir,fs.constants.O_RDONLY|fs.constants.O_DIRECTORY);try{fs.fsyncSync(fd);}finally{fs.closeSync(fd);}}
function directoryIdentity(file){
 if(typeof file!=='string'||!path.isAbsolute(file)||path.normalize(file)!==file)refuse('path');
 const dir=path.dirname(file);
 if(fs.realpathSync(dir)!==dir)refuse('path');
 const stat=fs.statSync(dir);
 if(!stat.isDirectory()||stat.uid!==process.getuid()||(stat.mode&0o022)!==0)refuse('directory_permissions');
 return {dir,stat};
}
function sameDirectory(file,identity){
 const actual=directoryIdentity(file);
 if(actual.stat.dev!==identity.stat.dev||actual.stat.ino!==identity.stat.ino)refuse('directory_changed');
}
function atomicReplace({file,expected,replacement}){
 // Requires external maintenance/writer exclusion. Cooperative lock prevents
 // overlapping invocations of THIS tool, not arbitrary Docker or editor writes.
 const identity=directoryIdentity(file),{dir}=identity;
 const lock=file+'.owner-wrap-lock';
 let locked=false,temp,created=false,fd,renamed=false,complete=false,before,again,after;
 try{
  fs.mkdirSync(lock,{mode:0o700});locked=true;syncDir(dir);
  sameDirectory(file,identity);before=readPrivate(file);
  if(!same(before.bytes,expected))refuse('snapshot');
  temp=path.join(dir,'.owner-wrap-'+crypto.randomBytes(16).toString('hex'));
  fd=fs.openSync(temp,fs.constants.O_WRONLY|fs.constants.O_CREAT|fs.constants.O_EXCL|fs.constants.O_NOFOLLOW,0o600);created=true;
  fs.fchmodSync(fd,0o600);fs.writeFileSync(fd,replacement);fs.fsyncSync(fd);fs.closeSync(fd);fd=undefined;
  again=readPrivate(file);
  if(again.stat.dev!==before.stat.dev||again.stat.ino!==before.stat.ino||!same(again.bytes,expected))refuse('file_changed');
  sameDirectory(file,identity);fs.renameSync(temp,file);renamed=true;temp=undefined;sameDirectory(file,identity);syncDir(dir);
  after=readPrivate(file);sameDirectory(file,identity);
  if(!same(after.bytes,replacement))refuse('post_write_uncertain');
  complete=true;
 }catch(e){
  if(renamed)refuse('post_write_uncertain');
  if(!locked)refuse('lock_unavailable');
  throw e;
 }finally{
  before?.bytes.fill(0);again?.bytes.fill(0);after?.bytes.fill(0);
  if(fd!==undefined)fs.closeSync(fd);
  if(temp&&created)fs.unlinkSync(temp);
  // Retain durable lock for manual review if post-rename state uncertain.
  if(locked&&(!renamed||complete)){fs.rmdirSync(lock);syncDir(dir);}
 }
}
function applyOwnerRecovery({packageBytes,adapter,id,file,direction}){
 return safe(()=>withPackage(packageBytes,adapter,items=>{
  verifyItems(items);
  if(direction!=='install'&&direction!=='rollback')refuse('direction');
  const x=items.find(x=>x.id===id);if(!x)refuse('input');
  atomicReplace({file,expected:direction==='install'?x.old:x.next,replacement:direction==='install'?x.next:x.old});
  return Object.freeze({ok:true,direction,atomicFileVerified:true,activationChanged:false});
 }));
}
function verifyOwnerRecovery({packageBytes,adapter,id,file}){
 return safe(()=>withPackage(packageBytes,adapter,items=>{
  verifyItems(items);
  const item=items.find(x=>x.id===id);if(!item)refuse('input');
  let current;
  try{
   current=readPrivate(file);
   const state=same(current.bytes,item.old)?'source':same(current.bytes,item.next)?'candidate':'divergent';
   return Object.freeze({ok:state!=='divergent',state,cooperativeLockPresent:fs.existsSync(file+'.owner-wrap-lock'),activationChanged:false});
  }finally{current?.bytes.fill(0);}
 }));
}
// The owner-side package remains local. Remote transport sees only a
// transient bounded frame, never the owner identity or encrypted package.
const FRAME_MAGIC=Buffer.from('OXSTEED-WRAP-PRIVATE-CAS-v1\0');
const HEADER=FRAME_MAGIC.length+1+32+8;
const OPERATIONS={install:1,rollback:2,verify:3};
const OP_BY_CODE={1:'install',2:'rollback',3:'verify'};
const REMOTE_FRAME_MAX=HEADER+2*MAX;
function buildFrame(operation,nonce,old,next){
 const header=Buffer.alloc(HEADER);
 FRAME_MAGIC.copy(header);header[FRAME_MAGIC.length]=OPERATIONS[operation];nonce.copy(header,FRAME_MAGIC.length+1);
 header.writeUInt32BE(old.length,HEADER-8);header.writeUInt32BE(next.length,HEADER-4);
 return Buffer.concat([header,old,next]);
}
function decodeFrame(frame){
 if(!Buffer.isBuffer(frame)||frame.length<HEADER||frame.length>REMOTE_FRAME_MAX||!same(frame.subarray(0,FRAME_MAGIC.length),FRAME_MAGIC))refuse('remote_frame');
 const operation=OP_BY_CODE[frame[FRAME_MAGIC.length]],a=frame.readUInt32BE(HEADER-8),b=frame.readUInt32BE(HEADER-4);
 if(!operation||!a||!b||a>MAX||b>MAX||frame.length!==HEADER+a+b)refuse('remote_frame');
 const challenge=frame.subarray(FRAME_MAGIC.length+1,FRAME_MAGIC.length+33).toString('hex');
 return {operation,challenge,old:frame.subarray(HEADER,HEADER+a),next:frame.subarray(HEADER+a)};
}
function lockPresent(file){
 try{fs.lstatSync(file+'.owner-wrap-lock');return true;}catch(e){if(e?.code==='ENOENT')return false;refuse('lock_unavailable');}
}
function remoteClassification(file,old,next){
 const identity=directoryIdentity(file);let current;
 try{
  current=readPrivate(file);sameDirectory(file,identity);
  const state=same(current.bytes,old)?'source':same(current.bytes,next)?'candidate':'divergent';
  return {state,cooperativeLockPresent:lockPresent(file)};
 }finally{current?.bytes.fill(0);}
}
// Private remote primitive is root-owned code, exposed only to the trusted
// fixed-path CLI, plus synthetic tests. It independently validates the pair;
// caller authentication/external maintenance cannot be inferred from bytes.
function runRemoteFrame({frame,file}){
 return safe(()=>{
  const {operation,challenge,old,next}=decodeFrame(frame);
  verifyItems([{old,next}]);
  if(operation!=='verify')atomicReplace({file,expected:operation==='install'?old:next,replacement:operation==='install'?next:old});
  const observed=remoteClassification(file,old,next);
  if(operation!=='verify'&&(observed.cooperativeLockPresent||observed.state!==(operation==='install'?'candidate':'source')))refuse('post_write_uncertain');
  return Object.freeze({version:1,operation,challenge,...observed});
 });
}
function ownerInvoke(operation,item,callback){
 if(typeof callback!=='function')refuse('input');
 let frame;
 const nonce=crypto.randomBytes(32),challenge=nonce.toString('hex');
 try{
  frame=buildFrame(operation,nonce,item.old,item.next);
  // Callback is explicitly trusted, synchronous, privately transports frame
  // on stdin, returns only parsed metadata from its authenticated channel.
  let result;try{result=callback(frame);}catch{refuse('remote_uncertain');}
  if(!result||typeof result!=='object'||Array.isArray(result)||
   Object.keys(result).sort().join(',')!=='challenge,cooperativeLockPresent,operation,state,version'||
   result.version!==1||result.operation!==operation||result.challenge!==challenge||
   !['source','candidate','divergent'].includes(result.state)||typeof result.cooperativeLockPresent!=='boolean')refuse('remote_uncertain');
  return {state:result.state,cooperativeLockPresent:result.cooperativeLockPresent};
 }finally{nonce.fill(0);frame?.fill(0);}
}
function verifyOwnerRemoteRecovery({packageBytes,adapter,id,invokeVerify}){
 return safe(()=>withPackage(packageBytes,adapter,items=>{
  verifyItems(items);const item=items.find(x=>x.id===id);if(!item)refuse('input');
  const observed=ownerInvoke('verify',item,invokeVerify);
  return Object.freeze({ok:observed.state!=='divergent'&&!observed.cooperativeLockPresent,...observed,activationChanged:false});
 }));
}
function applyOwnerRemoteRecovery({packageBytes,adapter,id,direction,invokeApply,invokeVerify}){
 return safe(()=>withPackage(packageBytes,adapter,items=>{
  verifyItems(items);if(!['install','rollback'].includes(direction))refuse('direction');
  const item=items.find(x=>x.id===id);if(!item||typeof invokeApply!=='function'||typeof invokeVerify!=='function'||invokeApply===invokeVerify)refuse('input');
  const target=direction==='install'?'candidate':'source';
  const receipt=ownerInvoke(direction,item,invokeApply);
  if(receipt.state!==target||receipt.cooperativeLockPresent)refuse('remote_uncertain');
  // Independently issued compare command with a fresh challenge. If receipt
  // is lost or either comparison fails, never retry/reopen/auto-rollback.
  const readback=ownerInvoke('verify',item,invokeVerify);
  if(readback.state!==target||readback.cooperativeLockPresent)refuse('remote_uncertain');
  return Object.freeze({ok:true,direction,state:target,remoteFileVerified:true,activationChanged:false});
 }));
}
// Owner-local private attestation only; package and identity never leave the
// owner process. Trusted callback must compare privately and return boolean.
function attestOwnerRecovery({packageBytes,adapter,id,attest}){
 return safe(()=>withPackage(packageBytes,adapter,items=>{
  verifyItems(items);
  const item=items.find(x=>x.id===id);if(!item||typeof attest!=='function')refuse('input');
  const old=Buffer.from(item.old),candidate=Buffer.from(item.next);
  try{
   let result;
   try{result=attest(Object.freeze({source:old,candidate}));}
   catch{refuse('attestation_failed');}
   if(typeof result!=='boolean'||!same(old,item.old)||!same(candidate,item.next))refuse('attestation_failed');
   return Object.freeze({ok:result,attestationVerified:result,activationChanged:false});
  }finally{old.fill(0);candidate.fill(0);}
 }));
}
function classifyOwnerSnapshot({packageBytes,adapter,id,envBytes}){
 return safe(()=>withPackage(packageBytes,adapter,items=>{
  verifyItems(items);
  const item=items.find(x=>x.id===id);
  if(!item||!Buffer.isBuffer(envBytes)||!envBytes.length||envBytes.length>MAX)refuse('input');
  const state=same(envBytes,item.old)?'source':same(envBytes,item.next)?'candidate':'divergent';
  return Object.freeze({ok:state!=='divergent',state,activationChanged:false});
 }));
}
module.exports={prepareOwnerRecovery,applyOwnerRecovery,verifyOwnerRecovery,applyOwnerRemoteRecovery,verifyOwnerRemoteRecovery,
 attestOwnerRecovery,classifyOwnerSnapshot,runRemoteFrame,REMOTE_FRAME_MAX};
