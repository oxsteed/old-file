'use strict';
// Detached fixture only. Existing shared uploadFile/getObjectStream and cloud
// provider behavior are unchanged. Never initialize a remote provider.
const fs=require('node:fs/promises'),{constants:C}=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {classifyCiphertext}=require('../../utils/encryptionKeyring');
const gates=Object.freeze({localConditionalCreate:false,remoteConditionalCreate:false,readback:false,delete:false});
const unavailable=()=>Object.assign(Error('Work agreement conditional storage unavailable'),{code:'work_agreement_conditional_storage_unavailable'});
const refuse=()=>{throw unavailable();},need=x=>{if(!x)throw unavailable();};
const KEY=/^private\/encrypted-work-agreement-documents\/[a-f0-9]{64}\.enc$/;
const MAX=4*Math.ceil(4*Math.ceil(10*1024*1024/3)/3)+4096;
const hash=x=>crypto.createHash('sha256').update(x).digest('hex');
const remoteEnv=()=>Object.keys(process.env).some(x=>/^(AWS_|S3_)/.test(x)&&String(process.env[x]||'').trim()!=='')||String(process.env.OXSTEED_APP_MODE||'standard').trim().toLowerCase()!=='standard';
async function privateDir(p,uid){
 const s=await fs.lstat(p);need(s.isDirectory()&&!s.isSymbolicLink()&&s.uid===uid&&(s.mode&0o077)===0&&await fs.realpath(p)===p);
}
function envelope(bytes){
 need(Buffer.isBuffer(bytes)&&bytes.length>0&&bytes.length<=MAX);
 const value=bytes.toString('ascii');need(Buffer.from(value,'ascii').equals(bytes));
 const f=classifyCiphertext(value);need(f.format==='v2'&&f.wellFormed===true&&typeof f.keyId==='string'&&!f.keyId.includes('bootstrap'));
 // Format only here; AEAD/purpose authorization belongs to the existing
 // byte-proof verifier, not a storage client's envelope syntax check.
}
// The synthetic root is created by the native test and never a user's
// storage directory. No actual remote client or provider capability accepted.
async function createFixture({root,storage,afterDurableLink}={}){
 try{
  need(!remoteEnv()&&typeof process.getuid==='function'&&typeof root==='string'&&path.isAbsolute(root)&&typeof storage?.resolveLocalStoragePath==='function'&&storage.LOCAL_STORAGE_ROOT===root);
  const actual=await fs.realpath(root);need(actual===root&&/^\/(?:private\/)?(?:tmp|var\/folders\/[^/]+\/[^/]+\/T)\/ox-wa-shadow-local-[A-Za-z0-9]+$/.test(root));
  const uid=process.getuid();await privateDir(root,uid);
  const parent=path.join(root,'private'),dir=path.join(parent,'encrypted-work-agreement-documents');
  for(const p of [parent,dir]){
   try{await fs.mkdir(p,{mode:0o700});}catch(e){if(e.code!=='EEXIST')throw e;}
   await privateDir(p,uid);
  }
  need(afterDurableLink===undefined||typeof afterDurableLink==='function');
  const resolve=async key=>{
   need(!remoteEnv()&&typeof key==='string'&&KEY.test(key));await privateDir(root,uid);await privateDir(parent,uid);await privateDir(dir,uid);
   const file=storage.resolveLocalStoragePath(key);need(file===path.join(dir,path.basename(key))&&path.dirname(file)===dir);return file;
  };
  async function putObjectIfAbsent(key,bytes,{signal,contentType}={}){
   let temp,fd,created=false,owned;
   async function unlinkOwnedScratch(){
    await privateDir(root,uid);await privateDir(parent,uid);await privateDir(dir,uid);
    const q=await fs.lstat(temp);need(owned&&q.isFile()&&!q.isSymbolicLink()&&q.ino===owned.ino&&q.dev===owned.dev&&q.uid===uid);
    await fs.unlink(temp);created=false;
   }
   try{
    need(contentType==='application/octet-stream');envelope(bytes);need(!signal?.aborted);
    // Snapshot before await, so caller-owned mutable Buffer cannot change
    // the bytes after validation or while the filesystem write is pending.
    const object=Buffer.from(bytes),target=await resolve(key);need(!signal?.aborted);
    temp=path.join(dir,'.conditional-'+crypto.randomUUID()+'.tmp');
    fd=await fs.open(temp,C.O_WRONLY|C.O_CREAT|C.O_EXCL|C.O_NOFOLLOW,0o600);created=true;owned=await fd.stat();
    await fd.writeFile(object);await fd.sync();await fd.close();fd=null;
    need(!signal?.aborted);
    // Same directory/filesystem: link publishes an already complete inode
    // atomically, with EEXIST instead of overwriting any existing target.
    try{await fs.link(temp,target);}catch(e){if(e.code==='EEXIST')return {stored:false};throw e;}
    const directory=await fs.open(dir,C.O_RDONLY|C.O_DIRECTORY|C.O_NOFOLLOW);
    try{await directory.sync();}finally{await directory.close();}
    // Failure/abort after publication is explicitly uncertain. Never
    // remove the target and never claim a collision is a successful retry.
    if(afterDurableLink)await afterDurableLink(key);
    need(!signal?.aborted);
    await unlinkOwnedScratch();
    const confirmedDir=await fs.open(dir,C.O_RDONLY|C.O_DIRECTORY|C.O_NOFOLLOW);
    try{await confirmedDir.sync();}finally{await confirmedDir.close();}
    return {stored:true};
   }catch{throw unavailable();}
   finally{
    if(fd)await fd.close().catch(()=>{});
    // Only this invocation's exclusive scratch link, not canonical object.
    // A cleanup failure is retained evidence; never remove another target.
    if(created)await unlinkOwnedScratch().catch(()=>{});
   }
  }
  async function readExact(key,{size,sha256,signal}={}){
   let fd;
   try{
    need(Number.isSafeInteger(size)&&size>0&&size<=MAX&&typeof sha256==='string'&&/^[a-f0-9]{64}$/.test(sha256)&&!signal?.aborted);
    const file=await resolve(key);
    fd=await fs.open(file,C.O_RDONLY|C.O_NOFOLLOW);
    const before=await fd.stat();need(before.isFile()&&before.uid===uid&&(before.mode&0o077)===0&&before.nlink===1&&before.size===size);
    const h=crypto.createHash('sha256'),buf=Buffer.allocUnsafe(65536),object=Buffer.alloc(size);let count=0;
    for(;;){need(!signal?.aborted);const {bytesRead}=await fd.read(buf,0,Math.min(buf.length,size-count+1),null);if(!bytesRead)break;need(count+bytesRead<=size);buf.copy(object,count,0,bytesRead);count+=bytesRead;h.update(buf.subarray(0,bytesRead));}
    const after=await fd.stat(),named=await fs.lstat(file);
    need(count===size&&h.digest('hex')===sha256&&after.ino===before.ino&&after.dev===before.dev&&after.size===before.size&&after.mtimeMs===before.mtimeMs&&after.ctimeMs===before.ctimeMs&&after.nlink===1&&named.isFile()&&!named.isSymbolicLink()&&named.ino===after.ino&&named.dev===after.dev&&named.size===after.size);
    need(!signal?.aborted);return object;
   }catch{throw unavailable();}finally{if(fd)await fd.close().catch(()=>{});}
  }
  async function verifyExact(key,{size,sha256,signal}={}){
   await readExact(key,{size,sha256,signal});return Object.freeze({syntheticOnly:true,exact:true,size,sha256,activationReady:false});
  }
  return Object.freeze({putObjectIfAbsent,verifyExact,readExact});
 }catch{throw unavailable();}
}
module.exports=Object.freeze({gates,putObjectIfAbsent:refuse,verifyExact:refuse,readExact:refuse,deleteProviderObject:refuse,
 ...(process.env.NODE_ENV==='test'?{testOnly:Object.freeze({createFixture,MAX,hash})}:{})});
