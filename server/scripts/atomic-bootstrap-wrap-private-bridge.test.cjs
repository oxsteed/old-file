'use strict';
const {test,after}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),crypto=require('node:crypto'),{spawnSync}=require('node:child_process');
const {prepareOwnerRecovery,applyOwnerRemoteRecovery,verifyOwnerRemoteRecovery,runRemoteFrame,REMOTE_FRAME_MAX}=require('./atomicBootstrapWrapOwner.cjs');
const dir=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'owner-wrap-bridge-synthetic-')));
after(()=>fs.rmSync(dir,{recursive:true,force:true}));
const keyPath=path.join(dir,'synthetic-age-identity');
function run(cmd,args,input){const p=spawnSync(cmd,args,{input,maxBuffer:32*1024*1024});if(p.status!==0)throw Error('Synthetic operation failed');return p.stdout;}
run('age-keygen',['-o',keyPath]);const recipient=run('age-keygen',['-y',keyPath]).toString().trim();
const adapter={encrypt:b=>run('age',['-r',recipient],b),decrypt:b=>run('age',['-d','-i',keyPath],b)};
const hash=b=>crypto.createHash('sha256').update(b).digest('hex');
function fixture(name){
 const old=Buffer.from('ENCRYPTION_KEY='+crypto.randomBytes(32).toString('hex')+'\nUNRELATED='+crypto.randomBytes(32).toString('hex')+'\n');
 const f=path.join(dir,name);fs.writeFileSync(f,old,{mode:0o600});let pkg;
 prepareOwnerRecovery({snapshots:[{id:'cloud',envBytes:old,expectedSha256:hash(old)}],adapter,writeEncryptedPackage:b=>(pkg=Buffer.from(b),Buffer.from(pkg))});
 return {old,f,pkg};
}
const script=path.join(__dirname,'atomicBootstrapWrapRemote.cjs');
function peer(file,frame){
 // Separate disposable peer process, exact remote stdin parser, no age
 // identity/environment passed. Synthetic path enters test harness only.
 const p=spawnSync(process.execPath,['-e','require(process.argv[1]).runRemoteStdin(process.argv[2])',script,file],{input:frame,env:{},maxBuffer:4096});
 assert.equal(p.stderr.length,0);assert.equal(p.stdout.toString().trim().split('\n').length,1);
 const result=JSON.parse(p.stdout);
 assert.equal(p.stdout.includes(Buffer.from('ENCRYPTION_KEY')),false);
 if(p.status!==0)throw Error('synthetic transport rejected');
 return result;
}
function options(x,extra={}){return {packageBytes:x.pkg,adapter,id:'cloud',direction:'install',invokeApply:frame=>peer(x.f,frame),invokeVerify:frame=>peer(x.f,frame),...extra};}
test('real local age identity only, separate remote peer stdin and independent compare, exact rollback',()=>{
 const x=fixture('source.env');let applyFrame,verifyFrame,firstChallenge;
 const opts=options(x,{
  invokeApply:frame=>{applyFrame=frame;const r=peer(x.f,frame);firstChallenge=r.challenge;return r;},
  invokeVerify:frame=>{verifyFrame=frame;const r=peer(x.f,frame);assert.equal(r.challenge!==firstChallenge,true);return r;}
 });
 const before=verifyOwnerRemoteRecovery(opts);assert.equal(before.state,'source');
 const result=applyOwnerRemoteRecovery(opts);assert.deepEqual(result,{ok:true,direction:'install',state:'candidate',remoteFileVerified:true,activationChanged:false});
 assert.equal(applyFrame.every(n=>n===0),true);assert.equal(verifyFrame.every(n=>n===0),true);
 assert.equal(fs.readFileSync(x.f).equals(x.old),false);assert.equal(fs.statSync(x.f).mode&0o777,0o600);
 assert.equal(verifyOwnerRemoteRecovery(options(x)).state,'candidate');
 assert.equal(applyOwnerRemoteRecovery(options(x,{direction:'rollback'})).state,'source');assert.equal(fs.readFileSync(x.f).equals(x.old),true);
});
test('truncated, trailing or tampered frame cannot change remote target; no raw errors',()=>{
 const x=fixture('malformed.env');let readback=0;
 for(const alter of [
  b=>b.subarray(0,b.length-1),
  b=>Buffer.concat([b,Buffer.from([0])]),
  b=>{const z=Buffer.from(b);z[z.length-2]^=1;return z;}
 ]){
  assert.throws(()=>applyOwnerRemoteRecovery(options(x,{invokeApply:frame=>peer(x.f,alter(frame)),invokeVerify:()=>{readback++;}})),{code:'owner_wrap_remote_uncertain'});
  assert.equal(fs.readFileSync(x.f).equals(x.old),true);
 }
 assert.equal(readback,0);
});
test('wrong target bytes, mode or symlink refuse, independent readback detects divergence',()=>{
 const x=fixture('divergent.env');fs.appendFileSync(x.f,'OTHER=x\n');
 assert.equal(verifyOwnerRemoteRecovery(options(x)).state,'divergent');
 assert.throws(()=>applyOwnerRemoteRecovery(options(x)),{code:'owner_wrap_remote_uncertain'});
 fs.writeFileSync(x.f,x.old);fs.chmodSync(x.f,0o644);
 assert.throws(()=>applyOwnerRemoteRecovery(options(x)),{code:'owner_wrap_remote_uncertain'});fs.chmodSync(x.f,0o600);
 const sym=path.join(dir,'sym.env');fs.symlinkSync(x.f,sym);
 assert.throws(()=>applyOwnerRemoteRecovery(options(x,{invokeApply:frame=>peer(sym,frame)})),{code:'owner_wrap_remote_uncertain'});
 assert.equal(fs.readFileSync(x.f).equals(x.old),true);
});
test('lost apply receipt or failed independent readback never retries or rolls back; explicit classification only',()=>{
 const x=fixture('lost.env');let applies=0,reads=0;
 const opts=options(x,{invokeApply:frame=>{applies++;peer(x.f,frame);throw Error('lost ack');},invokeVerify:()=>{reads++;}});
 assert.throws(()=>applyOwnerRemoteRecovery(opts),{code:'owner_wrap_remote_uncertain'});assert.equal(applies,1);assert.equal(reads,0);
 assert.equal(verifyOwnerRemoteRecovery(options(x)).state,'candidate');
 applyOwnerRemoteRecovery(options(x,{direction:'rollback'}));
 assert.throws(()=>applyOwnerRemoteRecovery(options(x,{invokeVerify:()=>{reads++;throw Error('lost compare');}})),{code:'owner_wrap_remote_uncertain'});
 assert.equal(reads,1);assert.equal(verifyOwnerRemoteRecovery(options(x)).state,'candidate');
});
test('stale challenge, extra raw receipt field or same callback rejected; no success on fake readback',()=>{
 const x=fixture('receipt.env');let raw;
 let called=0;
 assert.throws(()=>applyOwnerRemoteRecovery(options(x,{invokeApply:frame=>{called++;raw=peer(x.f,frame);return {...raw,unexpected:frame};},invokeVerify:()=>{throw Error('never');}})),{code:'owner_wrap_remote_uncertain'});
 assert.equal(called,1);assert.equal(verifyOwnerRemoteRecovery(options(x)).state,'candidate');
 applyOwnerRemoteRecovery(options(x,{direction:'rollback'}));
 assert.throws(()=>applyOwnerRemoteRecovery(options(x,{invokeApply:()=>raw})),{code:'owner_wrap_remote_uncertain'});
 const same=()=>{throw Error('never');};
 assert.throws(()=>applyOwnerRemoteRecovery(options(x,{invokeApply:same,invokeVerify:same})),{code:'owner_wrap_input'});
 assert.equal(fs.readFileSync(x.f).equals(x.old),true);
});
test('independent verify notices sticky lock, no auto recovery',()=>{
 const x=fixture('locked.env');fs.mkdirSync(x.f+'.owner-wrap-lock',{mode:0o700});
 const r=verifyOwnerRemoteRecovery(options(x));assert.equal(r.ok,false);assert.equal(r.cooperativeLockPresent,true);assert.equal(r.state,'source');
 assert.throws(()=>applyOwnerRemoteRecovery(options(x)),{code:'owner_wrap_remote_uncertain'});
 assert.equal(fs.existsSync(x.f+'.owner-wrap-lock'),true);assert.equal(fs.readFileSync(x.f).equals(x.old),true);
});

test('oversize stdin and CLI path override are rejected without target access',()=>{
 const x=fixture('bounded.env');
 assert.throws(()=>applyOwnerRemoteRecovery(options(x,{invokeApply:()=>peer(x.f,Buffer.alloc(REMOTE_FRAME_MAX+1))})),{code:'owner_wrap_remote_uncertain'});
 const p=spawnSync(process.execPath,[script,x.f],{input:Buffer.alloc(0),env:{},maxBuffer:4096});
 assert.equal(p.status,1);assert.equal(p.stderr.length,0);assert.equal(JSON.parse(p.stdout).ok,false);
 assert.equal(fs.readFileSync(x.f).equals(x.old),true);
});
test('directory inode recheck fails closed and dangling lock is not mistaken as absent',()=>{
 const x=fixture('directory.env');
 let calls=0;
 assert.throws(()=>applyOwnerRemoteRecovery(options(x,{invokeApply:frame=>{
  const original=fs.statSync;
  fs.statSync=(file,...rest)=>{const stat=original(file,...rest);if(file===dir&&++calls===2)stat.ino+=1;return stat;};
  try{return runRemoteFrame({frame,file:x.f});}finally{fs.statSync=original;}
 }})),{code:'owner_wrap_remote_uncertain'});
 assert.equal(fs.readFileSync(x.f).equals(x.old),true);
 fs.symlinkSync('no-such-lock-target',x.f+'.owner-wrap-lock');
 const r=verifyOwnerRemoteRecovery(options(x));assert.equal(r.cooperativeLockPresent,true);assert.equal(r.ok,false);
});
