'use strict';
// Private offline candidate preparation. Does not access a database, inspect
// live services, modify Coolify, or infer owner approval. Never invoke with
// real inputs before the separately approved production operation.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {TextDecoder}=require('node:util');
const {verifyInitialBlindIndexRootTransition}=require('./initialBlindIndexRootTransition.cjs');
const MAGIC=Buffer.from('OXSTEED-INITIAL-BI-RECOVERY-v1\0'), AGE=Buffer.from('age-encryption.org/v1\n');
const FIELD='OXSTEED_BLIND_INDEX_KEY', MAX=2*1024*1024, HASH=/^[a-f0-9]{64}$/;
const hash=b=>crypto.createHash('sha256').update(b).digest('hex');
function refuse(){return Object.assign(Error('Initial root recovery refused'),{code:'initial_root_recovery_refused'});}
function check(v){if(!v)throw refuse();}
function equal(a,b){return Buffer.isBuffer(a)&&Buffer.isBuffer(b)&&a.length===b.length&&crypto.timingSafeEqual(a,b);}
function wipe(o){if(o)for(const k of Object.keys(o))delete o[k];}
function parseFull(bytes){
 check(Buffer.isBuffer(bytes)&&bytes.length>0&&bytes.length<=MAX&&!bytes.includes(0)&&!bytes.includes(13));
 const env=Object.create(null),decoder=new TextDecoder('utf-8',{fatal:true,ignoreBOM:true});
 for(let i=0;i<bytes.length;){
  const j=bytes.indexOf(10,i),end=j<0?bytes.length:j;
  const line=bytes.subarray(i,end),eq=line.indexOf(61);
  check(eq>0);const name=decoder.decode(line.subarray(0,eq));
  check(/^[A-Za-z_][A-Za-z_0-9]*$/.test(name)&&!Object.hasOwn(env,name));
  env[name]=decoder.decode(line.subarray(eq+1));i=end+1;
 }
 return env;
}
function patch(old,root){
 const pieces=[];let found=false;
 for(let i=0;i<old.length;){
  const j=old.indexOf(10,i),end=j<0?old.length:j+1,line=old.subarray(i,end);
  if(line.subarray(0,FIELD.length+1).equals(Buffer.from(FIELD+'='))){
   check(!found);found=true;
   pieces.push(Buffer.from(FIELD+'='+root+(j<0?'':'\n')));
  }else pieces.push(line);
  i=end;
 }
 if(!found)pieces.push(Buffer.from((old.at(-1)===10?'':'\n')+FIELD+'='+root+'\n'));
 const result=Buffer.concat(pieces);
 for(const p of pieces)if(p.buffer!==old.buffer)p.fill(0);
 check(result.length<=MAX);return result;
}
function verifyPair(old,next){
 let a,b,rebuilt;
 try{
  a=parseFull(old);b=parseFull(next);
  const proof=verifyInitialBlindIndexRootTransition(a,b);
  rebuilt=patch(old,b[FIELD]);check(equal(rebuilt,next));
  return proof;
 }finally{wipe(a);wipe(b);rebuilt?.fill(0);}
}
function encode(old,next){
 const len=Buffer.alloc(8);len.writeUInt32BE(old.length,0);len.writeUInt32BE(next.length,4);
 return Buffer.concat([MAGIC,len,old,next]);
}
function decode(body){
 check(Buffer.isBuffer(body)&&body.length>MAGIC.length+8&&body.length<=2*MAX+MAGIC.length+8
  &&body.subarray(0,MAGIC.length).equals(MAGIC));
 const a=body.readUInt32BE(MAGIC.length),b=body.readUInt32BE(MAGIC.length+4),i=MAGIC.length+8;
 check(a>0&&b>0&&a<=MAX&&b<=MAX&&i+a+b===body.length);
 return {old:body.subarray(i,i+a),next:body.subarray(i+a)};
}
function envelope(buf){check(Buffer.isBuffer(buf)&&buf.length>AGE.length&&buf.length<2*MAX+65536&&buf.subarray(0,AGE.length).equals(AGE));}
function privateDir(file){
 check(typeof file==='string'&&path.isAbsolute(file)&&path.normalize(file)===file);
 const dir=path.dirname(file),s=fs.lstatSync(dir);
 check(dir===fs.realpathSync(dir)&&s.isDirectory()&&s.uid===process.getuid()&&(s.mode&0o777)===0o700);return {dir,s};
}
function sameDir(file,ref){const current=privateDir(file);check(current.s.dev===ref.s.dev&&current.s.ino===ref.s.ino);}
function durableWriteEncrypted(file,sealed){
 const ref=privateDir(file);let fd,dirFd,read;
 try{
  envelope(sealed);
  fd=fs.openSync(file,fs.constants.O_WRONLY|fs.constants.O_CREAT|fs.constants.O_EXCL|fs.constants.O_NOFOLLOW,0o600);
  fs.fchmodSync(fd,0o600);fs.writeFileSync(fd,sealed);fs.fsyncSync(fd);
  const written=fs.fstatSync(fd);fs.closeSync(fd);fd=undefined;
  sameDir(file,ref);
  dirFd=fs.openSync(ref.dir,fs.constants.O_RDONLY|fs.constants.O_DIRECTORY|fs.constants.O_NOFOLLOW);
  fs.fsyncSync(dirFd);
  fd=fs.openSync(file,fs.constants.O_RDONLY|fs.constants.O_NOFOLLOW|fs.constants.O_NONBLOCK);
  const after=fs.fstatSync(fd);
  check(after.isFile()&&after.uid===process.getuid()&&after.nlink===1&&(after.mode&0o777)===0o600
   &&after.ino===written.ino&&after.dev===written.dev&&after.size===sealed.length);
  read=fs.readFileSync(fd);check(equal(read,sealed));sameDir(file,ref);
  return read;
 }catch(_){read?.fill(0);throw refuse();}
 finally{if(fd!==undefined)fs.closeSync(fd);if(dirFd!==undefined)fs.closeSync(dirFd);}
}
// Adapter must encrypt and authentically decrypt to the owner's approved
// recovery recipient. An AGE header by itself conveys no authority. This
// helper creates only a private recovery artifact; deployment remains separate.
function prepareInitialRootRecovery({authenticatedCurrentBytes,expectedCurrentSha256,outputFile,ageAdapter}){
 let old,next,root,plain,sealed,readback,decodedBytes,env;
 try{
  check(Buffer.isBuffer(authenticatedCurrentBytes)&&HASH.test(expectedCurrentSha256||'')
   &&hash(authenticatedCurrentBytes)===expectedCurrentSha256&&ageAdapter&&typeof ageAdapter.encrypt==='function'&&typeof ageAdapter.decrypt==='function');
  old=Buffer.from(authenticatedCurrentBytes);env=parseFull(old);
  check(!env[FIELD]);root=crypto.randomBytes(32);next=patch(old,root.toString('hex'));
  const proof=verifyPair(old,next);plain=encode(old,next);sealed=ageAdapter.encrypt(plain);envelope(sealed);
  // Authenticate before persisting; a wrong recipient cannot leave an
  // apparently successful recovery bundle. Read back and decrypt again.
  decodedBytes=ageAdapter.decrypt(sealed);
  let decoded=decode(decodedBytes);check(equal(decoded.old,old)&&equal(decoded.next,next));decodedBytes.fill(0);decodedBytes=null;
  readback=durableWriteEncrypted(outputFile,sealed);
  decodedBytes=ageAdapter.decrypt(readback);decoded=decode(decodedBytes);
  check(equal(decoded.old,old)&&equal(decoded.next,next));verifyPair(decoded.old,decoded.next);
  return Object.freeze({version:1,packageSha256:hash(readback),currentSha256:hash(old),candidateSha256:hash(next),
    purposeKeysPreserved:proof.purposeKeysPreserved,encryptedPackageReadbackVerified:true,
    candidateGenerated:true,actualFenceVerified:false,actualEmptyInventoryVerified:false,
    productionAuthorized:false,productionChanged:false});
 }catch(_){throw refuse();}
 finally{wipe(env);for(const b of [old,next,root,plain,sealed,readback,decodedBytes])b?.fill?.(0);}
}
function verifyInitialRootRecovery({encryptedPackage,expectedPackageSha256,authenticatedCurrentBytes,expectedCurrentSha256,ageAdapter}){
 let plain;
 try{
  envelope(encryptedPackage);check(HASH.test(expectedPackageSha256||'')&&hash(encryptedPackage)===expectedPackageSha256
   &&Buffer.isBuffer(authenticatedCurrentBytes)&&HASH.test(expectedCurrentSha256||'')&&hash(authenticatedCurrentBytes)===expectedCurrentSha256);
  plain=ageAdapter.decrypt(encryptedPackage);const {old,next}=decode(plain);
  check(equal(old,authenticatedCurrentBytes));const proof=verifyPair(old,next);
  return Object.freeze({version:1,currentSha256:hash(old),candidateSha256:hash(next),packageSha256:hash(encryptedPackage),
    purposeKeysPreserved:proof.purposeKeysPreserved,authenticatedCandidateVerified:true,productionAuthorized:false,productionChanged:false});
 }catch(_){throw refuse();}
 finally{plain?.fill?.(0);}
}
// Private synchronous handoff into a separately authorized, local native
// configuration transaction. It never returns the root or accepts a callback
// via CLI, and is NOT permission to invoke any live writer. The coordinator
// must already hold the independent writer fence, one-use approval and exact
// configuration/target proofs. No retry after an ambiguous callback outcome.
function withVerifiedInitialRootCandidate({encryptedPackage,expectedPackageSha256,authenticatedCurrentBytes,expectedCurrentSha256,expectedCandidateSha256,ageAdapter},consume){
 let plain,env,key,entered=false;
 try{
  envelope(encryptedPackage);check(HASH.test(expectedPackageSha256||'')&&hash(encryptedPackage)===expectedPackageSha256
   &&Buffer.isBuffer(authenticatedCurrentBytes)&&HASH.test(expectedCurrentSha256||'')&&hash(authenticatedCurrentBytes)===expectedCurrentSha256
   &&HASH.test(expectedCandidateSha256||'')&&typeof consume==='function');
  plain=ageAdapter.decrypt(encryptedPackage);const {old,next}=decode(plain);
  check(equal(old,authenticatedCurrentBytes)&&hash(next)===expectedCandidateSha256);
  verifyPair(old,next);env=parseFull(next);key=Buffer.from(env[FIELD],'ascii');
  check(key.length===64);
  // Only the 64-byte hex key crosses this memory-only boundary. Caller
  // must finish synchronously, never retain the buffer or log it.
  entered=true;const result=consume(key);
  check(result===undefined);
  return Object.freeze({authenticatedCandidateVerified:true,privateHandoffReturned:true,
   packageSha256:expectedPackageSha256,candidateSha256:expectedCandidateSha256,
   productionAuthorized:false,actualInstallVerified:false});
 }catch(_){
  // After handoff a failed caller/readback may have already committed.
  const error=refuse();if(entered){error.code='initial_root_private_handoff_ambiguous';}throw error;
 }finally{wipe(env);key?.fill(0);plain?.fill(0);}
}
module.exports=Object.freeze({prepareInitialRootRecovery,verifyInitialRootRecovery,withVerifiedInitialRootCandidate});
