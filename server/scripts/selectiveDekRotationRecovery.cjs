'use strict';
// Offline owner recovery, no runtime import, DB, config mutation, install,
// provider, sweep or authentication of real authorization. Age callbacks
// are trusted private adapters, not proof flags or public/request inputs.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {TextDecoder,types}=require('node:util');
const {prepareSelectiveDekRotation,verifySelectiveDekRotation,REVIEWED_PURPOSES}=require('./selectiveDekRotationContinuity.cjs');
const MAGIC=Buffer.from('OXSTEED-SELECTIVE-DEK-RECOVERY-v1\0'),AGE=Buffer.from('age-encryption.org/v1\n');
const FIELD='OXSTEED_DEK_KEYRING',MAX=2*1024*1024,MAX_META=1024,MAX_PACKAGE=3*MAX+65536;
const HASH=/^[a-f0-9]{64}$/,RECIPIENT=/^age1[0-9a-z]{58}$/;
const hash=b=>crypto.createHash('sha256').update(b).digest('hex');
function refuse(){return Object.assign(Error('Selective DEK owner recovery refused'),{code:'selective_dek_recovery_refused'});}
function check(v){if(!v)throw refuse();}
function equal(a,b){return Buffer.isBuffer(a)&&Buffer.isBuffer(b)&&a.length===b.length&&crypto.timingSafeEqual(a,b);}
function zero(b){if(Buffer.isBuffer(b))b.fill(0);}
function wipe(o){if(o)for(const k of Object.keys(o))delete o[k];}
function inputShape(input,fields){
 check(input&&typeof input==='object'&&[Object.prototype,null].includes(Object.getPrototypeOf(input))&&Reflect.ownKeys(input).length===fields.length&&
  fields.every(k=>{const d=Object.getOwnPropertyDescriptor(input,k);return d?.enumerable&&Object.hasOwn(d,'value');}));
 return input;
}
function parseFull(bytes){
 check(Buffer.isBuffer(bytes)&&bytes.length>0&&bytes.length<=MAX&&!bytes.includes(0)&&!bytes.includes(13));
 const env=Object.create(null),decoder=new TextDecoder('utf-8',{fatal:true,ignoreBOM:true});
 for(let i=0;i<bytes.length;){
  const j=bytes.indexOf(10,i),end=j<0?bytes.length:j,line=bytes.subarray(i,end),eq=line.indexOf(61);
  check(eq>0);const name=decoder.decode(line.subarray(0,eq));
  check(/^[A-Za-z_][A-Za-z_0-9]*$/.test(name)&&!Object.hasOwn(env,name));
  env[name]=decoder.decode(line.subarray(eq+1));i=end+1;
 }
 check(typeof env[FIELD]==='string'&&env[FIELD].length>0);
 return env;
}
function patchOnly(old,ringValue){
 check(typeof ringValue==='string'&&ringValue.length>0&&!/[\r\n\0]/.test(ringValue));
 let found=false,replacement,output;
 try{
  const parts=[],prefix=Buffer.from(FIELD+'=');
  for(let i=0;i<old.length;){
   const j=old.indexOf(10,i),end=j<0?old.length:j+1,line=old.subarray(i,end);
   if(line.subarray(0,prefix.length).equals(prefix)){
    check(!found);found=true;replacement=Buffer.from(FIELD+'='+ringValue+(j<0?'':'\n'));parts.push(replacement);
   }else parts.push(line);
   i=end;
  }
  check(found);output=Buffer.concat(parts);check(output.length<=MAX);return output;
 }catch(_){zero(output);throw refuse();}
 finally{zero(replacement);}
}
function metadata(purposes,version,recipient){
 check(Array.isArray(purposes)&&Object.getPrototypeOf(purposes)===Array.prototype&&purposes.length>0&&purposes.length<=REVIEWED_PURPOSES.length&&
  new Set(purposes).size===purposes.length&&purposes.every(p=>REVIEWED_PURPOSES.includes(p))&&
  typeof version==='string'&&/^[a-z0-9]{2,16}$/.test(version)&&!version.includes('bootstrap')&&typeof recipient==='string'&&RECIPIENT.test(recipient));
 return {purposes:REVIEWED_PURPOSES.filter(p=>purposes.includes(p)),version,recipient};
}
function verifyTriple(old,compat,active,meta){
 let a,b,c,r1,r2;
 try{
  a=parseFull(old);b=parseFull(compat);c=parseFull(active);
  // Independently authenticated raw old digest is checked outside.
  const proof=verifySelectiveDekRotation({currentEnv:a,expectedCurrentEnv:{...a},compatibilityEnv:b,activeEnv:c,purposes:meta.purposes,version:meta.version});
  r1=patchOnly(old,b[FIELD]);r2=patchOnly(old,c[FIELD]);
  check(equal(r1,compat)&&equal(r2,active));return proof;
 }finally{wipe(a);wipe(b);wipe(c);zero(r1);zero(r2);}
}
function encode(old,compat,active,meta){
 const metaBytes=Buffer.from(JSON.stringify(meta)),lengths=Buffer.alloc(16);
 try{
  check(metaBytes.length>0&&metaBytes.length<=MAX_META);
  [metaBytes.length,old.length,compat.length,active.length].forEach((n,i)=>lengths.writeUInt32BE(n,i*4));
  return Buffer.concat([MAGIC,lengths,metaBytes,old,compat,active]);
 }finally{zero(metaBytes);zero(lengths);}
}
function decode(body,meta){
 check(Buffer.isBuffer(body)&&body.length>MAGIC.length+16&&body.length<=3*MAX+MAX_META+MAGIC.length+16&&body.subarray(0,MAGIC.length).equals(MAGIC));
 const sizes=Array.from({length:4},(_,i)=>body.readUInt32BE(MAGIC.length+i*4));
 check(sizes.every((n,i)=>n>0&&n<=(i===0?MAX_META:MAX))&&MAGIC.length+16+sizes.reduce((a,b)=>a+b,0)===body.length);
 let i=MAGIC.length+16;const records=sizes.map(n=>{const result=body.subarray(i,i+n);i+=n;return result;});
 const expected=Buffer.from(JSON.stringify(meta));try{check(equal(records[0],expected));}finally{zero(expected);}
 return {old:records[1],compat:records[2],active:records[3]};
}
// Require a single X25519 recipient stanza in the package header, not just
// a recognizable age magic prefix. Actual authenticity comes from age
// decrypt and exact readback. No extra recipient may be quietly added.
function envelope(buf){
 check(Buffer.isBuffer(buf)&&buf.length>AGE.length&&buf.length<=MAX_PACKAGE&&buf.subarray(0,AGE.length).equals(AGE));
 const end=buf.indexOf(Buffer.from('\n--- '),AGE.length-1);
 check(end>AGE.length&&end<4096);
 const header=buf.subarray(AGE.length,end).toString('ascii');
 check(header.split('\n').filter(s=>s.startsWith('-> ')).length===1&&header.startsWith('-> X25519 '));
}
function privateDir(file){
 check(typeof file==='string'&&path.isAbsolute(file)&&path.normalize(file)===file);
 const dir=path.dirname(file),s=fs.lstatSync(dir);
 check(dir===fs.realpathSync(dir)&&s.isDirectory()&&s.uid===process.getuid()&&(s.mode&0o7777)===0o700);
 return {dir,s};
}
function sameDir(file,ref){const cur=privateDir(file);check(cur.s.dev===ref.s.dev&&cur.s.ino===ref.s.ino);}
function sameStat(a,b){return ['ino','dev','uid','nlink','size','mtimeMs','ctimeMs','mode'].every(k=>a[k]===b[k]);}
function durableWrite(file,sealed){
 const ref=privateDir(file);let fd,dirFd,read;
 try{
  envelope(sealed);
  // Pin the directory before exclusive creation; no overwrite on repeat.
  dirFd=fs.openSync(ref.dir,fs.constants.O_RDONLY|fs.constants.O_DIRECTORY|fs.constants.O_NOFOLLOW);
  const ds=fs.fstatSync(dirFd);check(ds.ino===ref.s.ino&&ds.dev===ref.s.dev);
  sameDir(file,ref);
  fd=fs.openSync(file,fs.constants.O_WRONLY|fs.constants.O_CREAT|fs.constants.O_EXCL|fs.constants.O_NOFOLLOW,0o600);
  fs.fchmodSync(fd,0o600);fs.writeFileSync(fd,sealed);fs.fsyncSync(fd);
  const written=fs.fstatSync(fd);fs.closeSync(fd);fd=undefined;
  sameDir(file,ref);fs.fsyncSync(dirFd);
  fd=fs.openSync(file,fs.constants.O_RDONLY|fs.constants.O_NOFOLLOW|fs.constants.O_NONBLOCK);
  const after=fs.fstatSync(fd);
  check(after.isFile()&&after.uid===process.getuid()&&(after.mode&0o7777)===0o600&&after.nlink===1&&
   written.ino===after.ino&&written.dev===after.dev&&after.size===sealed.length);
  read=fs.readFileSync(fd);check(equal(read,sealed)&&sameStat(after,fs.fstatSync(fd)));
  const atPath=fs.lstatSync(file);check(sameStat(after,atPath));sameDir(file,ref);return read;
 }catch(_){zero(read);throw refuse();}
 finally{if(fd!==undefined)fs.closeSync(fd);if(dirFd!==undefined)fs.closeSync(dirFd);}
}
function adapterValid(adapter){check(adapter&&typeof adapter.encrypt==='function'&&typeof adapter.decrypt==='function');}
function expected(old,digest){check(Buffer.isBuffer(old)&&HASH.test(digest||'')&&hash(old)===digest);}
function assignmentDigest(bytes){
 let env,value;
 try{env=parseFull(bytes);value=Buffer.from(env[FIELD],'utf8');return hash(value);}
 finally{wipe(env);zero(value);}
}
function report({old,compat,active},sealed,meta,proof,prepared){
 const ringDigests=Object.freeze({original:assignmentDigest(old),compatibility:assignmentDigest(compat),active:assignmentDigest(active)});
 return Object.freeze({version:1,ringDigests,packageSha256:hash(sealed),currentSha256:hash(old),compatibilitySha256:hash(compat),activeSha256:hash(active),
  selectedPurposes:Object.freeze([...meta.purposes]),keyIdVersion:meta.version,oldEntriesPreserved:proof.oldEntriesPreserved,
  compatibilityReadsBothGenerations:true,authenticatedPackageVerified:true,encryptedPackageReadbackVerified:prepared,
  actualOwnerEvidenceVerified:false,productionAuthorized:false,productionChanged:false});
}
function prepareSelectiveDekRecovery(input){
 let old,compat,active,env,body,sealed,plain,readback;
 try{
  const {authenticatedCurrentBytes,expectedCurrentSha256,purposes,version,recipient,outputFile,ageAdapter}=inputShape(input,
   ['authenticatedCurrentBytes','expectedCurrentSha256','purposes','version','recipient','outputFile','ageAdapter']);
  const meta=metadata(purposes,version,recipient);expected(authenticatedCurrentBytes,expectedCurrentSha256);adapterValid(ageAdapter);
  old=Buffer.from(authenticatedCurrentBytes);env=parseFull(old);
  const prepared=prepareSelectiveDekRotation({currentEnv:env,expectedCurrentEnv:{...env},purposes:meta.purposes,version});
  compat=patchOnly(old,prepared.compatibilityPatch[FIELD]);active=patchOnly(old,prepared.activePatch[FIELD]);
  const proof=verifyTriple(old,compat,active,meta);body=encode(old,compat,active,meta);
  sealed=ageAdapter.encrypt(body);envelope(sealed);
  plain=ageAdapter.decrypt(sealed);let recovered=decode(plain,meta);
  check(equal(recovered.old,old)&&equal(recovered.compat,compat)&&equal(recovered.active,active));zero(plain);plain=null;
  readback=durableWrite(outputFile,sealed);plain=ageAdapter.decrypt(readback);recovered=decode(plain,meta);
  check(equal(recovered.old,old)&&equal(recovered.compat,compat)&&equal(recovered.active,active));verifyTriple(recovered.old,recovered.compat,recovered.active,meta);
  return report({old,compat,active},readback,meta,proof,true);
 }catch(_){throw refuse();}
 finally{wipe(env);[old,compat,active,body,sealed,plain,readback].forEach(zero);}
}
const VERIFY_FIELDS=['authenticatedCurrentBytes','expectedCurrentSha256','purposes','version','recipient','encryptedPackage','expectedPackageSha256','expectedCompatibilitySha256','expectedActiveSha256','ageAdapter'];
function withDecodedRecovery(input,fn){
 let plain;
 try{
  const {authenticatedCurrentBytes,expectedCurrentSha256,purposes,version,recipient,encryptedPackage,expectedPackageSha256,
   expectedCompatibilitySha256,expectedActiveSha256,ageAdapter}=inputShape(input,VERIFY_FIELDS);
  const meta=metadata(purposes,version,recipient);expected(authenticatedCurrentBytes,expectedCurrentSha256);adapterValid(ageAdapter);
  envelope(encryptedPackage);check(HASH.test(expectedPackageSha256||'')&&hash(encryptedPackage)===expectedPackageSha256&&HASH.test(expectedCompatibilitySha256||'')&&HASH.test(expectedActiveSha256||''));
  plain=ageAdapter.decrypt(encryptedPackage);const decoded=decode(plain,meta);
  check(equal(decoded.old,authenticatedCurrentBytes)&&hash(decoded.compat)===expectedCompatibilitySha256&&hash(decoded.active)===expectedActiveSha256);
  const proof=verifyTriple(decoded.old,decoded.compat,decoded.active,meta);
  return fn(decoded,report(decoded,encryptedPackage,meta,proof,false));
 }finally{zero(plain);}
}
function verifySelectiveDekRecovery(input){
 try{return withDecodedRecovery(input,(_decoded,receipt)=>receipt);}
 catch(_){throw refuse();}
}
// The factory is a trusted installed coordinator dependency, never a
// request/CLI seam. verifyFence must authenticate an independent, live,
// exclusive owner fence/journal for EXACT binding; a caller-supplied
// boolean or fake evidence is not authority. readFencedCurrent must return
// a fresh copy of the actual raw config *while that fence is held*.
// Issuance/consumption are in-process one-use only. Persistent/restart replay
// fencing and one-use owner approval are the coordinator's durable duty.
function createSelectiveDekPrivateHandoff(input){
 const {verifyFence,readFencedCurrent}=inputShape(input,['verifyFence','readFencedCurrent']);
 check(typeof verifyFence==='function'&&typeof readFencedCurrent==='function');
 const issued=new WeakMap(),reserved=new Set(),spent=new Set();
 function phasePair(decoded,phase){
  if(phase==='compatibility')return [decoded.old,decoded.compat];
  if(phase==='active')return [decoded.compat,decoded.active];
  if(phase==='rollback-compatibility')return [decoded.active,decoded.compat];
  throw refuse();
 }
 function bindingFor(decoded,report,options){
  const {phase,expectedObservedCurrentSha256,fenceId}=inputShape(options,['phase','expectedObservedCurrentSha256','fenceId']);
  const [current,candidate]=phasePair(decoded,phase);
  check(HASH.test(expectedObservedCurrentSha256||'')&&hash(current)===expectedObservedCurrentSha256&&
   typeof fenceId==='string'&&/^[A-Za-z0-9_-]{16,128}$/.test(fenceId));
  return {current,candidate,binding:Object.freeze({phase,fenceId,packageSha256:report.packageSha256,
   originalSha256:report.currentSha256,compatibilitySha256:report.compatibilitySha256,activeSha256:report.activeSha256,
   currentSha256:hash(current),candidateSha256:hash(candidate),ringDigests:report.ringDigests,selectedPurposes:report.selectedPurposes,keyIdVersion:report.keyIdVersion})};
 }
 function proveCurrent(binding,current,step){
  let observed;
  try{
   check(verifyFence(binding,step)===true);
   observed=readFencedCurrent(binding,step);
   check(Buffer.isBuffer(observed)&&hash(observed)===binding.currentSha256&&equal(observed,current));
   check(verifyFence(binding,step)===true);
  }finally{zero(observed);}
 }
 function issue(recoveryInput,options){
  try{return withDecodedRecovery(recoveryInput,(decoded,r)=>{
   const {current,binding}=bindingFor(decoded,r,options),intent=binding.packageSha256+':'+binding.phase;
   check(!reserved.has(intent)&&!spent.has(intent));
   reserved.add(intent);
   try{
    proveCurrent(binding,current,'issue');
    const receipt=Object.freeze({phase:binding.phase,packageSha256:binding.packageSha256,currentSha256:binding.currentSha256,
     candidateSha256:binding.candidateSha256});
    issued.set(receipt,{binding,intent});return receipt;
   }catch(_){reserved.delete(intent);throw refuse();}
  });}catch(_){throw refuse();}
 }
 function consume(recoveryInput,receipt,callback){
  let entered=false,a,b;
  try{
   const authority=issued.get(receipt);check(authority&&typeof callback==='function'&&!types.isAsyncFunction(callback)&&!types.isGeneratorFunction(callback)&&!spent.has(authority.intent));
   // Any attempt consumes this capability; never retry once there may
   // have been a config write. External reconciliation remains mandatory.
   issued.delete(receipt);reserved.delete(authority.intent);spent.add(authority.intent);
   return withDecodedRecovery(recoveryInput,(decoded,r)=>{
    const previous=authority.binding,options={phase:previous.phase,expectedObservedCurrentSha256:previous.currentSha256,fenceId:previous.fenceId};
    const {current,candidate,binding}=bindingFor(decoded,r,options);
    check(JSON.stringify(binding)===JSON.stringify(previous));
    proveCurrent(binding,current,'consume');
    a=Buffer.from(current);b=Buffer.from(candidate);entered=true;
    check(callback(Object.freeze({...binding,currentBytes:a,candidateBytes:b}))===undefined);
    return Object.freeze({authenticatedCandidateVerified:true,privateHandoffReturned:true,oneUseReceiptConsumed:true,
     phase:binding.phase,packageSha256:binding.packageSha256,currentSha256:binding.currentSha256,candidateSha256:binding.candidateSha256,
     productionAuthorized:false,actualInstallVerified:false});
   });
  }catch(_){const e=refuse();if(entered)e.code='selective_dek_private_handoff_ambiguous';throw e;}
  finally{zero(a);zero(b);}
 }
 return Object.freeze({issue,consume});
}
module.exports=Object.freeze({prepareSelectiveDekRecovery,verifySelectiveDekRecovery,createSelectiveDekPrivateHandoff});
