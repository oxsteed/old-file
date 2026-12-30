import test from 'node:test';
import assert from 'node:assert/strict';
import { flushPendingEntries } from './offlineOutbox.js';
const entry = {id:1, operatorId:'A', method:'POST',url:'/restaurants/1/audits/runs/2/score',body:{score:1},attempts:5};
test('rejected and transient changes remain persisted even after five attempts', async () => {
  for (const status of [404,409,429,500,401,0]) {
    const retained=[],removed=[];
    const result=await flushPendingEntries([entry],'A',async()=>{throw {response:status?{status,data:{code:'audit_closed'}}:undefined}}, {retain: e=>retained.push(e),remove:id=>removed.push(id)});
    assert.equal(result.sent,0);
    assert.equal(result.blocked,1);
    assert.deepEqual(removed,[]);
    assert.equal(retained[0].attempts,6);
    assert.deepEqual(retained[0].body,entry.body);
  }
});
test('wrong operator and unowned legacy queue entries do not replay; own success records acknowledgement', async () => {
  const sent=[],removed=[];
  const result=await flushPendingEntries([{...entry,operatorId:null,id:2},{...entry,operatorId:'B',id:3},entry],'A',async config=>sent.push(config),{retain:()=>{},remove:id=>removed.push(id)});
  assert.equal(result.sent,1);
  assert.equal(result.quarantined,2);
  assert.deepEqual(removed,[1]);
  assert.equal(sent[0].headers['X-OxSteed-Offline-Operator'],'A');
});

test('automatic replay respects backoff and review; explicit retry can reconcile', async()=>{
 const queued={...entry,retryAfter:Date.now()+60000,state:'waiting'};
 const removed=[];
 const controls={remove:id=>removed.push(id),retain:()=>{}};
 const waiting=await flushPendingEntries([queued],'A',()=>{throw new Error('must not call')},{...controls,respectBackoff:true});
 assert.equal(waiting.blocked,1);
 assert.deepEqual(removed,[]);
 const result=await flushPendingEntries([queued],'A',async()=>{},controls);
 assert.equal(result.sent,1);
 assert.deepEqual(removed,[1]);
});
