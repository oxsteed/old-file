'use strict';
const {test,after}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),crypto=require('node:crypto'),{spawnSync}=require('node:child_process');
const {prepareOwnerRecovery,attestOwnerRecovery,classifyOwnerSnapshot}=require('./atomicBootstrapWrapOwner.cjs');
const dir=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'owner-wrap-attest-synthetic-')));
after(()=>fs.rmSync(dir,{recursive:true,force:true}));
const keyPath=path.join(dir,'synthetic-age-identity');
function run(cmd,args,input){const p=spawnSync(cmd,args,{input,maxBuffer:32*1024*1024});if(p.status!==0)throw Error('Synthetic age failure');return p.stdout;}
run('age-keygen',['-o',keyPath]);const recipient=run('age-keygen',['-y',keyPath]).toString().trim();
const adapter={encrypt:b=>run('age',['-r',recipient],b),decrypt:b=>run('age',['-d','-i',keyPath],b)};
function fixture(){
 const old=Buffer.from('ENCRYPTION_KEY='+crypto.randomBytes(32).toString('hex')+'\nOTHER='+crypto.randomBytes(32).toString('hex')+'\n');
 let packageBytes;
 prepareOwnerRecovery({snapshots:[{id:'cloud',envBytes:old,expectedSha256:crypto.createHash('sha256').update(old).digest('hex')}],adapter,writeEncryptedPackage:b=>(packageBytes=Buffer.from(b),Buffer.from(b))});
 return {old,packageBytes,adapter,id:'cloud'};
}
test('verified package yields exact private callback copies and metadata only, both copies wiped',()=>{
 const x=fixture();let retained;
 const r=attestOwnerRecovery({...x,attest:pair=>{
  retained=pair;
  assert.equal(pair.source.equals(x.old),true);assert.equal(pair.candidate.equals(x.old),false);
  assert.equal(classifyOwnerSnapshot({...x,envBytes:pair.candidate}).state,'candidate');
  return true;
 }});
 assert.deepEqual(r,{ok:true,attestationVerified:true,activationChanged:false});
 assert.equal(retained.source.every(n=>n===0),true);assert.equal(retained.candidate.every(n=>n===0),true);
 assert.equal(JSON.stringify(r).includes(x.old.toString()),false);
});
test('false fails closed, throw/raw buffer/object/extra fields/promise refused without leaking content',()=>{
 const x=fixture();assert.deepEqual(attestOwnerRecovery({...x,attest:()=>false}),{ok:false,attestationVerified:false,activationChanged:false});
 for(const attest of [p=>p.source,p=>({ok:true,raw:p.candidate}),()=>({ok:true}),()=>1,()=>Promise.resolve(true),p=>{throw Error(p.source.toString());}]){
  let error;try{attestOwnerRecovery({...x,attest});}catch(e){error=e;}
  assert.equal(error?.code,'owner_wrap_attestation_failed');assert.equal(String(error).includes(x.old.toString()),false);
 }
});
test('mutating callback copy refuses and cannot change package or exact classifier result',()=>{
 const x=fixture(),copy=Buffer.from(x.packageBytes);let retained;
 assert.throws(()=>attestOwnerRecovery({...x,attest:p=>{retained=p;p.source[0]^=1;return true;}}),{code:'owner_wrap_attestation_failed'});
 assert.equal(retained.source.every(n=>n===0),true);assert.equal(retained.candidate.every(n=>n===0),true);
 assert.equal(x.packageBytes.equals(copy),true);assert.equal(classifyOwnerSnapshot({...x,envBytes:x.old}).state,'source');
 assert.equal(attestOwnerRecovery({...x,attest:p=>p.source.equals(x.old)}).ok,true);
});
test('in-memory exact snapshot classification refuses invalid input and package, divergent bytes false',()=>{
 const x=fixture(),divergent=Buffer.concat([x.old,Buffer.from('EXTRA=x\n')]);
 assert.deepEqual(classifyOwnerSnapshot({...x,envBytes:x.old}),{ok:true,state:'source',activationChanged:false});
 assert.deepEqual(classifyOwnerSnapshot({...x,envBytes:divergent}),{ok:false,state:'divergent',activationChanged:false});
 assert.throws(()=>classifyOwnerSnapshot({...x,envBytes:x.old.toString()}),{code:'owner_wrap_input'});
 assert.throws(()=>classifyOwnerSnapshot({...x,envBytes:Buffer.alloc(2*1024*1024+1)}),{code:'owner_wrap_input'});
 const bad=Buffer.from(x.packageBytes);bad[bad.length-1]^=1;let called=0;
 assert.throws(()=>attestOwnerRecovery({...x,packageBytes:bad,attest:()=>{called++;return true;}}),{code:'owner_wrap_package_authentication'});
 assert.equal(called,0);assert.throws(()=>classifyOwnerSnapshot({...x,packageBytes:bad,envBytes:x.old}),{code:'owner_wrap_package_authentication'});
});
