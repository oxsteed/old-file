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
function atomicReplace({file,expected,replacement}){
 // Requires external maintenance/writer exclusion. Cooperative lock prevents
 // overlapping invocations of THIS tool, not arbitrary Docker or editor writes.
 if(typeof file!=='string'||!path.isAbsolute(file)||path.normalize(file)!==file)refuse('path');
 const dir=path.dirname(file);
 if(fs.realpathSync(dir)!==dir)refuse('path');
 const ds=fs.statSync(dir);
 if(ds.uid!==process.getuid()||(ds.mode&0o022)!==0)refuse('directory_permissions');
 const lock=file+'.owner-wrap-lock';
 let locked=false,temp,created=false,fd,renamed=false,complete=false,before,again,after;
 try{
  fs.mkdirSync(lock,{mode:0o700});locked=true;syncDir(dir);
  before=readPrivate(file);
  if(!same(before.bytes,expected))refuse('snapshot');
  temp=path.join(dir,'.owner-wrap-'+crypto.randomBytes(16).toString('hex'));
  fd=fs.openSync(temp,fs.constants.O_WRONLY|fs.constants.O_CREAT|fs.constants.O_EXCL|fs.constants.O_NOFOLLOW,0o600);created=true;
  fs.fchmodSync(fd,0o600);fs.writeFileSync(fd,replacement);fs.fsyncSync(fd);fs.closeSync(fd);fd=undefined;
  again=readPrivate(file);
  if(again.stat.dev!==before.stat.dev||again.stat.ino!==before.stat.ino||!same(again.bytes,expected))refuse('file_changed');
  fs.renameSync(temp,file);renamed=true;temp=undefined;syncDir(dir);
  after=readPrivate(file);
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
module.exports={prepareOwnerRecovery,applyOwnerRecovery,verifyOwnerRecovery};
