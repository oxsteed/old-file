'use strict';
const {test}=require('node:test');const assert=require('node:assert/strict');const net=require('node:net');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {validateTarget,createOriginProxy,switchTarget,readTarget}=require('./two-host-origin-proxy.cjs');
const old='ox-prod-wms-acl-web',next='ox-prod-release-abcdef012345-web',bridge='ox-prod-release-abcdef012345-bridge-web';
function listen(server){return new Promise(r=>server.listen(0,'127.0.0.1',()=>r(server.address().port)));}
function client(port){return new Promise((r,j)=>{const c=net.createConnection({host:'127.0.0.1',port});c.on('error',j);c.once('connect',()=>r(c));});}
function ask(c,data){return new Promise((r,j)=>{c.once('data',v=>r(v.toString()));c.once('error',j);c.write(data);});}
test('narrow origin-specific aliases; no configurable arbitrary address or port',()=>{
 assert.equal(validateTarget('cloud',next),next);assert.equal(validateTarget('cloud',bridge),bridge);
 for(const bad of ['127.0.0.1','other.internal','ox-prod-release-abcdef012345-web:8888','ox-mac-release-abcdef012345-web','../../secret'])assert.throws(()=>validateTarget('cloud',bad));
});
test('atomic compare-and-set switch rejects stale pointers and invalid destinations',()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'ox-proxy-test-')),file=path.join(dir,'target');
 try{fs.writeFileSync(file,old+'\n',{mode:0o600});switchTarget({origin:'cloud',file,expected:old,target:next});
  assert.equal(readTarget(file,'cloud'),next);
  assert.throws(()=>switchTarget({origin:'cloud',file,expected:old,target:bridge}),/compare-and-set/);
  assert.throws(()=>switchTarget({origin:'cloud',file,expected:next,target:'evil.internal'}));
  assert.equal(readTarget(file,'cloud'),next);
  fs.writeFileSync(file+'.next','stale');assert.throws(()=>switchTarget({origin:'cloud',file,expected:next,target:old}));assert.equal(fs.readFileSync(file+'.next','utf8'),'stale');fs.unlinkSync(file+'.next');
  switchTarget({origin:'cloud',file,expected:next,target:old});assert.equal(readTarget(file,'cloud'),old);
 }finally{fs.rmSync(dir,{recursive:true,force:true});}
});
test('real TCP connections switch only for new sessions; rollback and broken pointer preserve old stream',async()=>{
 const originSockets=new Set();const make=name=>net.createServer(c=>{originSockets.add(c);c.on('close',()=>originSockets.delete(c));c.on('data',data=>c.write(name+':'+data));});
 const one=make('one'),two=make('two');const first=await listen(one),second=await listen(two);
 let pointer=old;const proxy=createOriginProxy({origin:'cloud',read:()=>pointer,connect:host=>net.createConnection({host:'127.0.0.1',port:host===old?first:second})});
 const port=await listen(proxy.server),a=await client(port);let b,c,d;
 try{
  assert.equal(await ask(a,'a'),'one:a');pointer=next;b=await client(port);
  assert.equal(await ask(b,'b'),'two:b');assert.equal(await ask(a,'continued'),'one:continued');
  pointer='untrusted';c=await client(port);assert.equal(await ask(c,'safe'),'two:safe');
  pointer=old;d=await client(port);assert.equal(await ask(d,'rollback'),'one:rollback');
  assert.deepEqual(proxy.connectionCounts(),{[old]:2,[next]:2});
 }finally{for(const x of [a,b,c,d])x?.destroy();await proxy.close();for(const s of originSockets)s.destroy();await Promise.all([one,two].map(s=>new Promise(r=>s.close(r))));}
});
