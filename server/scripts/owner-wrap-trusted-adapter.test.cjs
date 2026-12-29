'use strict';
const {test,after}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),crypto=require('node:crypto'),{spawnSync}=require('node:child_process');
const {prepareOwnerRecovery,attestOwnerRecovery}=require('./atomicBootstrapWrapOwner.cjs');
const {executeOwnerWrap,dockerCommand,archiveAppEnv}=require('./ownerWrapTrustedAdapter.cjs');
const dir=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'trusted-wrap-synthetic-')));
after(()=>fs.rmSync(dir,{recursive:true,force:true}));
const identity=path.join(dir,'synthetic-identity'),AGE='/opt/homebrew/bin/age';
function run(cmd,args,input){const p=spawnSync(cmd,args,{input,maxBuffer:32*1024*1024});if(p.status!==0)throw Error('synthetic command failed');return p.stdout;}
run('/opt/homebrew/bin/age-keygen',['-o',identity]);const recipient=run('/opt/homebrew/bin/age-keygen',['-y',identity]).toString().trim();
const adapter={encrypt:b=>run(AGE,['-r',recipient],b),decrypt:b=>run(AGE,['-d','-i',identity],b)};
const digest=b=>crypto.createHash('sha256').update(b).digest('hex'),imageId='sha256:'+'a'.repeat(64),toolingCommit='b'.repeat(40);
const peerScript=path.join(__dirname,'atomicBootstrapWrapRemote.cjs');
function file(p,b){fs.writeFileSync(p,b,{mode:0o600});return p;}
function fixture(name){
 const old=Buffer.from('ENCRYPTION_KEY='+crypto.randomBytes(32).toString('hex')+'\nOTHER='+crypto.randomBytes(32).toString('hex')+'\n');
 const remote=file(path.join(dir,name+'.env'),old),pack=path.join(dir,name+'.age');let pkg;
 prepareOwnerRecovery({snapshots:[{id:'cloud',envBytes:old,expectedSha256:digest(old)}],adapter,writeEncryptedPackage:b=>(pkg=Buffer.from(b),file(pack,b),fs.readFileSync(pack))});
 return {old,remote,pkg,pack,base:['--package',pack,'--package-sha',digest(pkg),'--identity',identity],sshCalls:[]};
}
function args(x,action){return [action,...x.base,'--image-id',imageId,'--tooling-commit',toolingCommit];}
function runner(x,{mutate}={}){
 return (cmd,arg,opt)=>{
  if(cmd===AGE){
   assert.deepEqual(arg,['-d','-i','/dev/fd/3']);assert.equal(typeof opt.stdio[3],'number');assert.equal(opt.input.includes(x.old),false);
   return spawnSync(cmd,arg,opt);
  }
  assert.equal(cmd,'/usr/bin/ssh');
  assert.equal(opt.stdio.length,3);assert.equal(opt.timeout,120000);assert.equal(opt.killSignal,'SIGKILL');
  assert.equal(arg.includes('-T'),true);assert.equal(arg.includes('BatchMode=yes'),true);assert.equal(arg.includes('StrictHostKeyChecking=yes'),true);
  assert.equal(arg.includes('oxsteed-gcp-build-arm-01'),true);
  assert.equal(arg.join(' ').includes(identity),false);assert.equal(arg.join(' ').includes(x.old.toString()),false);
  const command=arg.at(-1);const readOnly=command.includes('dst=/var/lib/oxsteed-prod-591,readonly');
  assert.equal(command,dockerCommand({imageId,toolingCommit,readOnly}));
  x.sshCalls.push(readOnly?'read':'write');
  // Exact remote peer stdin implementation in separate process, no remote
  // identity, no real SSH/GCP invocation. Only disposable fixture target.
  const p=spawnSync(process.execPath,['-e','require(process.argv[1]).runRemoteStdin(process.argv[2])',peerScript,x.remote],{input:opt.input,env:{},maxBuffer:4096});
  return mutate?mutate(p,x.sshCalls.length):p;
 };
}
test('actual local age identity FD, exact IAP Docker command, remote verify/install/rollback via synthetic peer',()=>{
 const x=fixture('bridge'),options={run:runner(x),home:dir};
 assert.equal(executeOwnerWrap(args(x,'verify'),options).state,'source');
 assert.equal(executeOwnerWrap(args(x,'install'),options).state,'candidate');
 assert.equal(executeOwnerWrap(args(x,'verify'),options).state,'candidate');
 assert.equal(executeOwnerWrap(args(x,'rollback'),options).state,'source');
 assert.deepEqual(x.sshCalls,['read','write','read','read','write','read']);
 assert.equal(fs.readFileSync(x.remote).equals(x.old),true);
});
test('invalid operation, hashes, action-specific options, symlink and broad mode refusal before subprocess',()=>{
 const x=fixture('invalid');let called=0;const opt={home:dir,run:()=>{called++;throw Error('never');}};
 for(const a of [
  args(x,'arbitrary'),[...args(x,'verify'),'--identity',identity],
  args(x,'verify').map(v=>v===imageId?'sha256:bad;echo':v),
  args(x,'verify').map(v=>v===toolingCommit?'../../danger':v),
  args(x,'verify').map(v=>v===digest(x.pkg)?'0'.repeat(64):v)
 ])assert.throws(()=>executeOwnerWrap(a,opt));
 const symlink=path.join(dir,'alias');fs.symlinkSync(identity,symlink);
 assert.throws(()=>executeOwnerWrap(args(x,'verify').map(v=>v===identity?symlink:v),opt));
 fs.chmodSync(x.pack,0o644);assert.throws(()=>executeOwnerWrap(args(x,'verify'),opt));fs.chmodSync(x.pack,0o600);
 assert.equal(called,0);
});
test('stderr, nonzero/timeout, duplicate JSON and failed independent receipt never retry',()=>{
 for(const [i,mutate] of [
  (p)=>({...p,stderr:Buffer.from('unexpected')}),
  (p)=>({...p,status:255}),
  (p)=>({...p,error:Error('timeout')}),
  (p)=>({...p,stdout:Buffer.from(p.stdout.toString().replace('{"version":1','{"version":1,"version":1'))}),
  (p,n)=>n===2?({...p,status:1}):p
 ].entries()){
  const x=fixture('loss'+i),opt={home:dir,run:runner(x,{mutate})};
  assert.throws(()=>executeOwnerWrap(args(x,'install'),opt),{code:'owner_wrap_remote_uncertain'});
  assert.deepEqual(x.sshCalls,i===4?['write','read']:['write']);
  assert.equal(executeOwnerWrap(args(x,'verify'),{home:dir,run:runner(x)}).state,'candidate');
 }
});
// GNU tar and BSD tar spell the same GNU archive format differently;
// preserve the real archive parser tests on both host and Ubuntu CI.
const tarVersion=run('/usr/bin/tar',['--version']).toString();
assert.match(tarVersion,/GNU tar|bsdtar/);
const gnuFormat=tarVersion.includes('GNU tar')?'gnu':'gnutar';
function makeTar(name,env,{format=gnuFormat,members=['app.env','postgres.env','redis.conf','cloudflared.token']}={}){
 const folder=path.join(dir,name);fs.mkdirSync(folder,{mode:0o700});
 for(const n of ['app.env','postgres.env','redis.conf','cloudflared.token','extra'])file(path.join(folder,n),n==='app.env'?env:Buffer.from('synthetic\n'));
 return run('/usr/bin/tar',['--format',format,'-C',folder,'-cf','-',...members]);
}
test('actual four-member GNU and USTAR archive, exact local authenticated candidate/source classification',()=>{
 const x=fixture('archive');const inputs=[{name:'source-tar',env:x.old,state:'source',format:gnuFormat}];
 // Synthetic candidate obtained only through trusted private callback.
 attestOwnerRecovery({packageBytes:x.pkg,adapter,id:'cloud',attest:({candidate})=>{
  const tar=makeTar('candidate-tar',candidate,{format:'ustar'}),encrypted=adapter.encrypt(tar),p=file(path.join(dir,'candidate-tar.age'),encrypted);
  const r=executeOwnerWrap(['classify-archive',...x.base,'--archive',p,'--archive-sha',digest(encrypted)],{home:dir,run:runner(x)});
  assert.equal(r.state,'candidate');assert.equal(r.archiveAuthenticated,true);assert.equal(r.exactFourMembers,true);tar.fill(0);return true;
 }});
 for(const v of inputs){
  const tar=makeTar(v.name,v.env,{format:v.format}),encrypted=adapter.encrypt(tar),p=file(path.join(dir,v.name+'.age'),encrypted);
  const r=executeOwnerWrap(['classify-archive',...x.base,'--archive',p,'--archive-sha',digest(encrypted)],{home:dir,run:runner(x)});
  assert.equal(r.state,v.state);assert.equal(r.archiveAuthenticated,true);assert.equal(r.exactFourMembers,true);tar.fill(0);
 }
 assert.deepEqual(x.sshCalls,[]);
});
test('archive duplicate/extra/missing member, bad checksum, nonzero padding, truncated or divergent refuse or report divergence',()=>{
 const x=fixture('archive-bad');
 for(const [n,members] of [
  ['dup',['app.env','app.env','postgres.env','redis.conf','cloudflared.token']],
  ['extra',['app.env','postgres.env','redis.conf','cloudflared.token','extra']],
  ['missing',['app.env','postgres.env','redis.conf']]
 ]){const tar=makeTar(n,x.old,{members});assert.throws(()=>archiveAppEnv(tar));tar.fill(0);}
 const valid=makeTar('valid',x.old),bad=Buffer.from(valid);bad[1]^=1;assert.throws(()=>archiveAppEnv(bad));
 const padding=Buffer.from(valid);padding[512+x.old.length]=1;assert.throws(()=>archiveAppEnv(padding));
 assert.throws(()=>archiveAppEnv(valid.subarray(0,valid.length-1)));
 const diverge=makeTar('divergent',Buffer.concat([x.old,Buffer.from('EXTRA=x\n')])),encrypted=adapter.encrypt(diverge),p=file(path.join(dir,'divergent.age'),encrypted);
 assert.equal(executeOwnerWrap(['classify-archive',...x.base,'--archive',p,'--archive-sha',digest(encrypted)],{home:dir,run:runner(x)}).state,'divergent');
 const tampered=Buffer.from(encrypted);tampered[tampered.length-1]^=1;file(p,tampered);
 assert.throws(()=>executeOwnerWrap(['classify-archive',...x.base,'--archive',p,'--archive-sha',digest(tampered)],{home:dir,run:runner(x)}));
 assert.deepEqual(x.sshCalls,[]);
});
