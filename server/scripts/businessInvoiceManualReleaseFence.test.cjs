'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const {createFence,decodeState,localOnly}=require('../services/businessInvoiceManualReleaseFence');
const G='a'.repeat(64),H='b'.repeat(64),state=(generation=G,kind='open')=>({generation,state:kind});
function response(){return {statusCode:200,headers:{},set(k,v){this.headers[k]=v;return this;},status(n){this.statusCode=n;return this;},json(value){this.value=value;return this;}};}
test('closed gate denies both exact manual handlers; old in-flight counter survives disconnect and finally drains',async()=>{
 let control=state(),finish,called=0;
 const gate=createFence({readState:()=>control});
 const first=gate.wrap('submitProof',async()=>{called++;await new Promise(r=>finish=r);return 'committed';});
 const pay=gate.wrap('confirmPayment',async()=>{called++;throw Error('should not run');});
 const res=response(),ongoing=first({destroyed:false},res);
 assert.deepEqual(gate.status().active,{submitProof:1,confirmPayment:0});
 control=state(H,'closed');
 const denied=response();assert.equal(await pay({},denied),denied);assert.equal(denied.statusCode,503);assert.equal(denied.value.code,'business_invoice_manual_release_fenced');assert.equal(denied.headers['Cache-Control'],'no-store');
 const deniedProof=response();await first({},deniedProof);assert.equal(deniedProof.statusCode,503);
 assert.equal(called,1);assert.equal(gate.status().activeTotal,1);
 finish();assert.equal(await ongoing,'committed');assert.equal(gate.status().activeTotal,0);
 assert.equal(gate.status().generation,H);
});
test('unknown/corrupt controls fail closed; handler throw drains and undefined path is rejected',async()=>{
 let control=state();const gate=createFence({readState:()=>control});
 const run=gate.wrap('confirmPayment',async()=>{throw Error('fixture');});
 await assert.rejects(run({},response()),/fixture/);assert.equal(gate.status().activeTotal,0);
 assert.throws(()=>gate.wrap('unrelated',()=>{}),/unknown/);
 control=null;const res=response();await run({},res);assert.equal(res.statusCode,503);assert.equal(gate.status().state,'invalid');
});
test('canonical generation control and direct-loopback diagnostics reject proxy and malformed inputs',()=>{
 const raw=Buffer.from(JSON.stringify({generation:G,state:'closed',version:1})+'\n');
 assert.deepEqual(decodeState(raw),state(G,'closed'));
 for(const x of [Buffer.from(raw.toString().replace('"state":"closed"','"state":"open","state":"closed"')),Buffer.from('{}'),Buffer.from(raw.toString().trim()),Buffer.from(raw.toString().replace(G,'bad'))])assert.throws(()=>decodeState(x));
 for(const address of ['127.0.0.1','::1','::ffff:127.0.0.1'])assert.equal(localOnly({socket:{remoteAddress:address,localAddress:address},headers:{}}),true);
 assert.equal(localOnly({socket:{remoteAddress:'127.0.0.1',localAddress:'127.0.0.1'},headers:{'x-forwarded-for':'127.0.0.1'}}),false);
 assert.equal(localOnly({socket:{remoteAddress:'192.0.2.1',localAddress:'127.0.0.1'},headers:{}}),false);
});
