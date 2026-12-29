'use strict';
// Explicit owner-only CLI; no runtime imports, credential discovery, shell
// sourcing, provider credentials, or automatic retry/rollback.
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),crypto=require('node:crypto');
const {spawnSync}=require('node:child_process');
const {TextDecoder}=require('node:util');
const {applyOwnerRemoteRecovery,verifyOwnerRemoteRecovery,classifyOwnerSnapshot}=require('./atomicBootstrapWrapOwner.cjs');
const AGE='/opt/homebrew/bin/age',SSH='/usr/bin/ssh',TARGET='/var/lib/oxsteed-prod-591';
const TOOLING='/var/lib/oxsteed-owner-wrap-tooling';
const PACKAGE_MAX=24*1024*1024+4096,ARCHIVE_MAX=32*1024*1024,ENV_MAX=2*1024*1024;
const HASH=/^[0-9a-f]{64}$/,COMMIT=/^[0-9a-f]{40}$/,IMAGE=/^sha256:[0-9a-f]{64}$/;
const ARCHIVE_NAMES=new Set(['app.env','postgres.env','redis.conf','cloudflared.token']);
function fail(code){const e=Error('Owner wrap adapter refused');e.code='owner_adapter_'+code;throw e;}
function safe(fn){try{return fn();}catch(e){if(typeof e?.code==='string'&&/^owner_(?:adapter|wrap)_[a-z_]+$/.test(e.code))throw e;fail('failed');}}
function canonicalPrivateFile(file){
 if(typeof file!=='string'||!path.isAbsolute(file)||path.normalize(file)!==file||fs.realpathSync(path.dirname(file))!==path.dirname(file))fail('path');
 const d=fs.statSync(path.dirname(file));if(!d.isDirectory()||d.uid!==process.getuid()||(d.mode&0o022)!==0)fail('permissions');
 let fd;
 try{
  fd=fs.openSync(file,fs.constants.O_RDONLY|fs.constants.O_NOFOLLOW|fs.constants.O_NONBLOCK);
  const s=fs.fstatSync(fd);
  if(!s.isFile()||s.uid!==process.getuid()||s.nlink!==1||![0o400,0o600].includes(s.mode&0o777)||s.size<=0)fail('permissions');
  return {fd,stat:s};
 }catch(e){if(fd!==undefined)fs.closeSync(fd);throw e;}
}
function readBoundFile(file,expected,max){
 if(!HASH.test(expected||''))fail('arguments');
 const {fd,stat}=canonicalPrivateFile(file);let bytes,success=false;
 try{
  if(stat.size>max)fail('size');
  bytes=Buffer.alloc(stat.size);let off=0;
  while(off<bytes.length){const n=fs.readSync(fd,bytes,off,bytes.length-off,null);if(!n)fail('file_changed');off+=n;}
  const extra=Buffer.alloc(1);try{if(fs.readSync(fd,extra,0,1,null)!==0)fail('file_changed');}finally{extra.fill(0);}
  const s=fs.fstatSync(fd);
  if(s.size!==stat.size||s.mtimeMs!==stat.mtimeMs||s.ctimeMs!==stat.ctimeMs||crypto.createHash('sha256').update(bytes).digest('hex')!==expected)fail('digest');
  success=true;return bytes;
 }finally{fs.closeSync(fd);if(!success)bytes?.fill(0);}
}
function strictArgs(args){
 if(!Array.isArray(args)||!['verify','install','rollback','classify-archive'].includes(args[0]))fail('arguments');
 const action=args[0],keys=action==='classify-archive'?['package','package-sha','identity','archive','archive-sha']:['package','package-sha','identity','image-id','tooling-commit'];
 if(args.length!==1+keys.length*2)fail('arguments');
 const values=Object.create(null);
 for(let i=1;i<args.length;i+=2){
  const k=args[i].slice(2),v=args[i+1];
  if(!args[i].startsWith('--')||!keys.includes(k)||Object.hasOwn(values,k)||typeof v!=='string'||!v)fail('arguments');
  values[k]=v;
 }
 if(!HASH.test(values['package-sha'])||action==='classify-archive'&&!HASH.test(values['archive-sha'])||
  action!=='classify-archive'&&(!IMAGE.test(values['image-id'])||!COMMIT.test(values['tooling-commit'])))fail('arguments');
 return {action,values};
}
function subprocessEnv(home){
 if(typeof home!=='string'||!path.isAbsolute(home)||path.normalize(home)!==home)fail('arguments');
 return {HOME:home,PATH:'/usr/bin:/bin:/usr/sbin:/sbin:/opt/homebrew/bin:/usr/local/bin',LANG:'C',LC_ALL:'C'};
}
function runPrivate(run,cmd,args,input,{home,max,timeout,identityFd}){
 let p,success=false;
 try{
  p=run(cmd,args,{input,stdio:identityFd===undefined?['pipe','pipe','pipe']:['pipe','pipe','pipe',identityFd],
   env:subprocessEnv(home),timeout,killSignal:'SIGKILL',maxBuffer:max,windowsHide:true});
  if(!p||p.error||p.signal||p.status!==0||!Buffer.isBuffer(p.stdout)||!Buffer.isBuffer(p.stderr)||p.stderr.length!==0||p.stdout.length>max)fail('transport_uncertain');
  success=true;return p.stdout;
 }finally{p?.stderr?.fill?.(0);if(!success)p?.stdout?.fill?.(0);}
}
function ageAdapter({run,home,identityPath,identity}){
 // Each local age process gets a fresh read-only descriptor to the same
 // verified identity inode (age advances the shared fd offset on read).
 // No key contents, password prompt or remote transfer.
 return {encrypt:()=>fail('readonly_identity'),decrypt:input=>{
  let opened;
  try{
   opened=canonicalPrivateFile(identityPath);
   const a=opened.stat,b=identity.stat;
   if(a.dev!==b.dev||a.ino!==b.ino||a.size!==b.size||a.mtimeMs!==b.mtimeMs||a.ctimeMs!==b.ctimeMs)fail('file_changed');
   return runPrivate(run,AGE,['-d','-i','/dev/fd/3'],input,{home,max:ARCHIVE_MAX,timeout:60000,identityFd:opened.fd});
  }finally{if(opened)fs.closeSync(opened.fd);}
 }};
}
function dockerCommand({imageId,toolingCommit,readOnly}){
 if(!IMAGE.test(imageId||'')||!COMMIT.test(toolingCommit||'')||typeof readOnly!=='boolean')fail('arguments');
 // Every variable is a strict hash. Shell joined argv cannot contain shell
 // metacharacters, credentials, paths from untrusted input or config values.
 return ['sudo','-n','/usr/bin/docker','run','--rm','--interactive','--network','none','--pull','never',
  '--read-only','--cap-drop','ALL','--security-opt','no-new-privileges','--log-driver','none','--no-healthcheck',
  '--user','0:0','--pids-limit','64','--memory','256m','--entrypoint','node',
  '--mount','type=bind,src='+TOOLING+'/'+toolingCommit+',dst=/owner-wrap-tooling,readonly',
  '--mount','type=bind,src='+TARGET+',dst='+TARGET+(readOnly?',readonly':''),
  imageId,'/owner-wrap-tooling/server/scripts/atomicBootstrapWrapRemote.cjs'].join(' ');
}
function remoteInvoke({run,home,imageId,toolingCommit,readOnly}){
 const command=dockerCommand({imageId,toolingCommit,readOnly});
 return input=>{
  let output;
  try{
   output=runPrivate(run,SSH,['-F',home+'/.ssh/oxsteed_gcp_build_config','-T','-o','BatchMode=yes','-o','StrictHostKeyChecking=yes',
    '-o','ForwardAgent=no','-o','ForwardX11=no','-o','ClearAllForwardings=yes','-o','ControlMaster=no','-o','ControlPath=none','-o','PermitLocalCommand=no','-o','ConnectTimeout=15','-o','ServerAliveInterval=15','-o','ServerAliveCountMax=2',
    'oxsteed-gcp-build-arm-01',command],input,{home,max:4096,timeout:120000});
   // The peer emits exactly one compact ASCII JSON line. Reject duplicate
   // members, alternate formatting and any extra output by canonical re-encode.
   const raw=new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(output);
   const receipt=JSON.parse(raw);
   if(JSON.stringify(receipt)+'\n'!==raw)fail('receipt');
   return receipt;
  }finally{output?.fill(0);}
 };
}
function tarString(b){
 const n=b.indexOf(0),v=n<0?b:b.subarray(0,n);
 if(n>=0&&b.subarray(n).some(x=>x!==0))fail('archive');
 if(v.some(x=>x<32||x>126))fail('archive');
 return v.toString('ascii');
}
function tarOctal(b){
 if(b.some(x=>x>127))fail('archive');
 const raw=b.toString('ascii');if(!/^ *[0-7]+[ \0]*$/.test(raw))fail('archive');
 const s=raw.replace(/[ \0]+$/,'').trimStart();
 const n=Number.parseInt(s,8);if(!Number.isSafeInteger(n)||n<0)fail('archive');return n;
}
function archiveAppEnv(tar){
 if(!Buffer.isBuffer(tar)||tar.length<1024||tar.length>ARCHIVE_MAX||tar.length%512)fail('archive');
 const seen=new Set();let env,off=0,ended=false;
 while(off+512<=tar.length){
  const h=tar.subarray(off,off+512);off+=512;
  if(h.every(x=>x===0)){
   if(tar.length-off<512||tar.subarray(off).some(x=>x!==0))fail('archive');
   ended=true;break;
  }
  // GNU tar ('ustar  ') and POSIX USTAR ('ustar\0' + version '00')
  // for this specific four-root-regular-member backup. No PAX, GNU long
  // names, links, sparse records, hidden aliases, traversal or extra members.
  const magic=h.subarray(257,265);
  if(!magic.equals(Buffer.from('ustar  \0'))&&!magic.equals(Buffer.from('ustar\x0000')))fail('archive');
  const recorded=tarOctal(h.subarray(148,156));let sum=0;
  for(let i=0;i<512;i++)sum+=i>=148&&i<156?32:h[i];
  if(sum!==recorded||![0,48].includes(h[156])||tarString(h.subarray(157,257))!==''||
   // GNU uses this region for optional timestamps; regular backup files
   // must have no extended prefix or sparse metadata.
   h.subarray(345,500).some(x=>x!==0))fail('archive');
  const name=tarString(h.subarray(0,100)),size=tarOctal(h.subarray(124,136)),blocks=Math.ceil(size/512)*512;
  if(!ARCHIVE_NAMES.has(name)||seen.has(name)||size>ARCHIVE_MAX||off+blocks>tar.length)fail('archive');
  if(tar.subarray(off+size,off+blocks).some(x=>x!==0))fail('archive');
  seen.add(name);
  if(name==='app.env'){if(size<=0||size>ENV_MAX)fail('archive');env=tar.subarray(off,off+size);}
  off+=blocks;
 }
 if(!ended||seen.size!==ARCHIVE_NAMES.size||!env)fail('archive');
 return env;
}
function executeOwnerWrap(args,{run=spawnSync,home=os.homedir()}={}){
 return safe(()=>{
  const {action,values:v}=strictArgs(args);
  let packageBytes,encryptedArchive,plainArchive,identity;
  try{
   packageBytes=readBoundFile(v.package,v['package-sha'],PACKAGE_MAX);
   identity=canonicalPrivateFile(v.identity);if(identity.stat.size>65536)fail('size');
   const adapter=ageAdapter({run,home,identityPath:v.identity,identity});
   const base={packageBytes,adapter,id:'cloud'};
   if(action==='classify-archive'){
    encryptedArchive=readBoundFile(v.archive,v['archive-sha'],ARCHIVE_MAX);
    plainArchive=adapter.decrypt(encryptedArchive);
    const result=classifyOwnerSnapshot({...base,envBytes:archiveAppEnv(plainArchive)});
    return Object.freeze({...result,archiveAuthenticated:true,exactFourMembers:true});
   }
   const remote={run,home,imageId:v['image-id'],toolingCommit:v['tooling-commit']};
   const invokeVerify=remoteInvoke({...remote,readOnly:true});
   if(action==='verify')return verifyOwnerRemoteRecovery({...base,invokeVerify});
   return applyOwnerRemoteRecovery({...base,direction:action,invokeApply:remoteInvoke({...remote,readOnly:false}),invokeVerify});
  }finally{
   packageBytes?.fill(0);encryptedArchive?.fill(0);plainArchive?.fill(0);
   if(identity)fs.closeSync(identity.fd);
  }
 });
}
if(require.main===module){
 let result;
 try{result=executeOwnerWrap(process.argv.slice(2));}catch{result={ok:false,reason:'owner_operation_refused_or_uncertain',activationChanged:false};}
 process.stdout.write(JSON.stringify(result)+'\n');if(!result.ok)process.exitCode=1;
}
module.exports={executeOwnerWrap,dockerCommand,archiveAppEnv};
