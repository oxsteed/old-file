'use strict';
// Offline owner-machine CLI. Reads only an already authenticated encrypted
// raw KEY=value snapshot. Does not inspect live configuration, acquire
// production authority, connect to DB, or apply the resulting candidate.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),os=require('node:os');
const {spawnSync}=require('node:child_process');
const {prepareInitialRootRecovery,verifyInitialRootRecovery,withVerifiedInitialRootCandidate}=require('./initialBlindIndexRootRecovery.cjs');
const MAX=5*1024*1024,HASH=/^[a-f0-9]{64}$/;
const AGE=process.platform==='darwin'?'/opt/homebrew/bin/age':'/usr/bin/age';
const KEYGEN=process.platform==='darwin'?'/opt/homebrew/bin/age-keygen':'/usr/bin/age-keygen';
const sha=b=>crypto.createHash('sha256').update(b).digest('hex');
function refuse(){return Object.assign(Error('Initial root owner adapter refused'),{code:'initial_root_owner_adapter_refused'});}
function check(v){if(!v)throw refuse();}
function openBound(file,max){
 check(typeof file==='string'&&path.isAbsolute(file)&&path.normalize(file)===file
  &&path.dirname(file)===fs.realpathSync(path.dirname(file)));
 const dir=fs.statSync(path.dirname(file));check(dir.isDirectory()&&dir.uid===process.getuid()&&(dir.mode&0o022)===0);
 const fd=fs.openSync(file,fs.constants.O_RDONLY|fs.constants.O_NOFOLLOW|fs.constants.O_NONBLOCK);
 try{const s=fs.fstatSync(fd);check(s.isFile()&&s.uid===process.getuid()&&s.nlink===1&&[0o400,0o600].includes(s.mode&0o777)&&s.size>0&&s.size<=max);return {fd,s};}
 catch(e){fs.closeSync(fd);throw e;}
}
function sameStat(a,b){return ['ino','dev','uid','size','mtimeMs','ctimeMs','mode'].every(k=>a[k]===b[k]);}
function readBound(file,digest){
 check(HASH.test(digest||''));const v=openBound(file,MAX);let bytes,ok=false;
 try{bytes=fs.readFileSync(v.fd);check(bytes.length===v.s.size&&sameStat(v.s,fs.fstatSync(v.fd))&&sha(bytes)===digest);ok=true;return bytes;}
 finally{if(!ok)bytes?.fill(0);fs.closeSync(v.fd);}
}
function privateRun(binary,args,input,identityFd){
 let result,ok=false;
 try{
  result=spawnSync(binary,args,{input,stdio:identityFd===undefined?['pipe','pipe','pipe']:['pipe','pipe','pipe',identityFd],
   env:{PATH:'/usr/bin:/bin:/opt/homebrew/bin',HOME:os.homedir(),LANG:'C',LC_ALL:'C'},
   timeout:30000,killSignal:'SIGKILL',maxBuffer:MAX});
  check(result.status===0&&!result.error&&!result.signal&&Buffer.isBuffer(result.stdout)&&Buffer.isBuffer(result.stderr)&&result.stderr.length===0);
  ok=true;return result.stdout;
 }finally{result?.stderr?.fill(0);if(!ok)result?.stdout?.fill(0);}
}
function identityAdapter(file){
 const opened=openBound(file,64*1024),pin=opened.s;fs.closeSync(opened.fd);
 function withIdentity(fn){const v=openBound(file,64*1024);try{check(sameStat(v.s,pin));return fn(v.fd);}finally{fs.closeSync(v.fd);}}
 const pub=withIdentity(fd=>privateRun(KEYGEN,['-y','/dev/fd/3'],undefined,fd));let recipient;
 try{recipient=pub.toString('ascii').trim();check(/^age1[0-9a-z]{58}$/.test(recipient));}finally{pub.fill(0);}
 return {encrypt:b=>privateRun(AGE,['-r',recipient],b),decrypt:b=>withIdentity(fd=>privateRun(AGE,['-d','-i','/dev/fd/3'],b,fd))};
}
function parse(args){
 check(Array.isArray(args)&&['prepare','verify'].includes(args[0]));
 const action=args[0],keys=['current','current-cipher-sha','current-plain-sha','identity',action==='prepare'?'output':'package',...(action==='verify'?['package-sha']:[])];
 check(args.length===1+2*keys.length);
 const values=Object.create(null);for(let i=1;i<args.length;i+=2){const k=args[i].slice(2),v=args[i+1];check(args[i].startsWith('--')&&keys.includes(k)&&!Object.hasOwn(values,k)&&typeof v==='string'&&v);values[k]=v;}
 check(HASH.test(values['current-cipher-sha'])&&HASH.test(values['current-plain-sha'])&&(action!=='verify'||HASH.test(values['package-sha'])));
 return {action,values};
}
function executeOwnerAdapter(args){
 let ciphertext,plaintext,pkg;
 try{
  const {action,values:v}=parse(args),adapter=identityAdapter(v.identity);
  ciphertext=readBound(v.current,v['current-cipher-sha']);plaintext=adapter.decrypt(ciphertext);
  check(sha(plaintext)===v['current-plain-sha']);
  const base={authenticatedCurrentBytes:plaintext,expectedCurrentSha256:v['current-plain-sha'],ageAdapter:adapter};
  if(action==='prepare')return prepareInitialRootRecovery({...base,outputFile:v.output});
  pkg=readBound(v.package,v['package-sha']);return verifyInitialRootRecovery({...base,encryptedPackage:pkg,expectedPackageSha256:v['package-sha']});
 }catch(_){throw refuse();}
 finally{for(const b of [ciphertext,plaintext,pkg])b?.fill(0);}
}
// Not a CLI operation. The private, owner-approved coordinator calls this
// only after re-authentication and fencing. All inputs are exact file digests;
// the root is handed to a synchronous in-process writer, never stdout.
function withOwnerVerifiedCandidate(args,expectedCandidateSha256,consume){
 let ciphertext,plaintext,pkg;
 try{
  const {action,values:v}=parse(args);check(action==='verify'&&HASH.test(expectedCandidateSha256||''));
  const adapter=identityAdapter(v.identity);
  ciphertext=readBound(v.current,v['current-cipher-sha']);plaintext=adapter.decrypt(ciphertext);
  check(sha(plaintext)===v['current-plain-sha']);
  pkg=readBound(v.package,v['package-sha']);
  return withVerifiedInitialRootCandidate({authenticatedCurrentBytes:plaintext,expectedCurrentSha256:v['current-plain-sha'],
   ageAdapter:adapter,encryptedPackage:pkg,expectedPackageSha256:v['package-sha'],expectedCandidateSha256},consume);
 }catch(e){if(e?.code==='initial_root_private_handoff_ambiguous')throw e;throw refuse();}
 finally{for(const b of [ciphertext,plaintext,pkg])b?.fill(0);}
}
if(require.main===module){
 let result;try{result={ok:true,...executeOwnerAdapter(process.argv.slice(2))};}
 catch(_){result={ok:false,productionChanged:false,reason:'initial_root_owner_adapter_refused'};process.exitCode=1;}
 process.stdout.write(JSON.stringify(result)+'\n');
}
module.exports=Object.freeze({executeOwnerAdapter,withOwnerVerifiedCandidate});
