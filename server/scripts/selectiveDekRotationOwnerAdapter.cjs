'use strict';
// Offline owner machine. Read only an independently pinned encrypted
// config snapshot and explicit private recovery identity. This CLI only
// prepares/verifies; it has no command that installs, mutates, or activates.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),os=require('node:os');
const {spawnSync}=require('node:child_process');
const {prepareSelectiveDekRecovery,verifySelectiveDekRecovery,createSelectiveDekPrivateHandoff}=require('./selectiveDekRotationRecovery.cjs');
const MAX=3*2*1024*1024+65536,HASH=/^[a-f0-9]{64}$/,RECIPIENT=/^age1[0-9a-z]{58}$/;
const AGE=process.platform==='darwin'?'/opt/homebrew/bin/age':'/usr/bin/age';
const KEYGEN=process.platform==='darwin'?'/opt/homebrew/bin/age-keygen':'/usr/bin/age-keygen';
const sha=b=>crypto.createHash('sha256').update(b).digest('hex');
function refuse(){return Object.assign(Error('Selective DEK owner adapter refused'),{code:'selective_dek_owner_adapter_refused'});}
function check(v){if(!v)throw refuse();}
function zero(b){if(Buffer.isBuffer(b))b.fill(0);}
function sameStat(a,b){return ['ino','dev','uid','nlink','size','mtimeMs','ctimeMs','mode'].every(k=>a[k]===b[k]);}
function openBound(file,max){
 check(typeof file==='string'&&path.isAbsolute(file)&&path.normalize(file)===file&&path.dirname(file)===fs.realpathSync(path.dirname(file)));
 const dir=fs.lstatSync(path.dirname(file));check(dir.isDirectory()&&dir.uid===process.getuid()&&(dir.mode&0o7777)===0o700);
 const fd=fs.openSync(file,fs.constants.O_RDONLY|fs.constants.O_NOFOLLOW|fs.constants.O_NONBLOCK);
 try{
  const s=fs.fstatSync(fd);
  check(s.isFile()&&s.uid===process.getuid()&&s.nlink===1&&[0o400,0o600].includes(s.mode&0o7777)&&s.size>0&&s.size<=max&&sameStat(s,fs.lstatSync(file)));
  return {fd,s,dir};
 }catch(e){fs.closeSync(fd);throw e;}
}
function stillBound(file,opened){
 const d=fs.lstatSync(path.dirname(file));
 check(d.ino===opened.dir.ino&&d.dev===opened.dir.dev&&path.dirname(file)===fs.realpathSync(path.dirname(file))&&
  sameStat(opened.s,fs.fstatSync(opened.fd))&&sameStat(opened.s,fs.lstatSync(file)));
}
function readBound(file,digest){
 check(HASH.test(digest||''));const v=openBound(file,MAX);let bytes,ok=false;
 try{bytes=fs.readFileSync(v.fd);stillBound(file,v);check(bytes.length===v.s.size&&sha(bytes)===digest);ok=true;return bytes;}
 finally{if(!ok)zero(bytes);fs.closeSync(v.fd);}
}
function privateRun(binary,args,input,identityFd){
 let result,ok=false;
 try{
  result=spawnSync(binary,args,{input,stdio:identityFd===undefined?['pipe','pipe','pipe']:['pipe','pipe','pipe',identityFd],
   env:{PATH:'/usr/bin:/bin:/opt/homebrew/bin',HOME:os.homedir(),LANG:'C',LC_ALL:'C'},timeout:30000,killSignal:'SIGKILL',maxBuffer:MAX});
  check(result.status===0&&!result.error&&!result.signal&&Buffer.isBuffer(result.stdout)&&Buffer.isBuffer(result.stderr)&&result.stderr.length===0);
  ok=true;return result.stdout;
 }finally{zero(result?.stderr);if(!ok)zero(result?.stdout);}
}
function identityAdapter(file,expectedRecipient){
 check(RECIPIENT.test(expectedRecipient||''));
 const opened=openBound(file,64*1024),pin=opened.s,dirPin=opened.dir;fs.closeSync(opened.fd);
 function withIdentity(fn){
  const v=openBound(file,64*1024);let result,ok=false;
  try{
   check(sameStat(v.s,pin)&&v.dir.ino===dirPin.ino&&v.dir.dev===dirPin.dev);
   result=fn(v.fd);stillBound(file,v);ok=true;return result;
  }finally{if(!ok)zero(result);fs.closeSync(v.fd);}
 }
 const pub=withIdentity(fd=>privateRun(KEYGEN,['-y','/dev/fd/3'],undefined,fd));
 try{
  // Independently supplied owner recipient must equal the one and only
  // public recipient derived from the pinned private identity file.
  const actual=pub.toString('ascii');
  check(actual===expectedRecipient+'\n'||actual===expectedRecipient);
 }finally{zero(pub);}
 return Object.freeze({encrypt:b=>privateRun(AGE,['-r',expectedRecipient],b),
  decrypt:b=>withIdentity(fd=>privateRun(AGE,['-d','-i','/dev/fd/3'],b,fd))});
}
function parse(args){
 check(Array.isArray(args)&&['prepare','verify'].includes(args[0]));
 const action=args[0],keys=['current','current-cipher-sha','current-plain-sha','identity','recipient','purposes','version',
  action==='prepare'?'output':'package',...(action==='verify'?['package-sha','compatibility-sha','active-sha']:[])];
 check(args.length===1+2*keys.length);
 const v=Object.create(null);
 for(let i=1;i<args.length;i+=2){
  const k=args[i].slice(2),value=args[i+1];check(args[i].startsWith('--')&&keys.includes(k)&&!Object.hasOwn(v,k)&&typeof value==='string'&&value);v[k]=value;
 }
 check(keys.filter(k=>k.endsWith('-sha')).every(k=>HASH.test(v[k]))&&RECIPIENT.test(v.recipient));
 return {action,values:v};
}
function executeOwnerAdapter(args){
 let ciphertext,plaintext,pkg;
 try{
  const {action,values:v}=parse(args),adapter=identityAdapter(v.identity,v.recipient);
  ciphertext=readBound(v.current,v['current-cipher-sha']);plaintext=adapter.decrypt(ciphertext);
  check(sha(plaintext)===v['current-plain-sha']);
  const base={authenticatedCurrentBytes:plaintext,expectedCurrentSha256:v['current-plain-sha'],purposes:v.purposes.split(','),
   version:v.version,recipient:v.recipient,ageAdapter:adapter};
  if(action==='prepare')return prepareSelectiveDekRecovery({...base,outputFile:v.output});
  pkg=readBound(v.package,v['package-sha']);
  return verifySelectiveDekRecovery({...base,encryptedPackage:pkg,expectedPackageSha256:v['package-sha'],
   expectedCompatibilitySha256:v['compatibility-sha'],expectedActiveSha256:v['active-sha']});
 }catch(_){throw refuse();}
 finally{[ciphertext,plaintext,pkg].forEach(zero);}
}
// This is a trusted local coordinator factory, NOT a CLI action.
// Reads/authenticates original and package again for each phase capability.
function createSelectiveDekOwnerHandoff(deps){
 const gate=createSelectiveDekPrivateHandoff(deps);
 function withVerifiedInput(args,fn){
  let ciphertext,plaintext,pkg;
  try{
   const {action,values:v}=parse(args);check(action==='verify');
   const adapter=identityAdapter(v.identity,v.recipient);
   ciphertext=readBound(v.current,v['current-cipher-sha']);plaintext=adapter.decrypt(ciphertext);
   check(sha(plaintext)===v['current-plain-sha']);
   pkg=readBound(v.package,v['package-sha']);
   return fn({authenticatedCurrentBytes:plaintext,expectedCurrentSha256:v['current-plain-sha'],purposes:v.purposes.split(','),
    version:v.version,recipient:v.recipient,ageAdapter:adapter,encryptedPackage:pkg,expectedPackageSha256:v['package-sha'],
    expectedCompatibilitySha256:v['compatibility-sha'],expectedActiveSha256:v['active-sha']});
  }catch(e){
   if(e?.code==='selective_dek_private_handoff_ambiguous')throw Object.assign(refuse(),{code:'selective_dek_private_handoff_ambiguous'});
   throw refuse();
  }finally{[ciphertext,plaintext,pkg].forEach(zero);}
 }
 return Object.freeze({
  issue:(args,options)=>withVerifiedInput(args,input=>gate.issue(input,options)),
  consume:(args,receipt,callback)=>withVerifiedInput(args,input=>gate.consume(input,receipt,callback)),
 });
}
if(require.main===module){
 let result;try{result={ok:true,...executeOwnerAdapter(process.argv.slice(2))};}
 catch(_){result={ok:false,productionChanged:false,reason:'selective_dek_owner_adapter_refused'};process.exitCode=1;}
 process.stdout.write(JSON.stringify(result)+'\n');
}
module.exports=Object.freeze({executeOwnerAdapter,createSelectiveDekOwnerHandoff});
