import {test} from 'node:test';
import assert from 'node:assert/strict';
import {webcrypto} from 'node:crypto';
import {withClinicPendingOperation,ClinicPendingOperationError,reconcileClinicPendingOperation} from '../src/utils/clinicPendingOperation.mjs';
const memory=()=>{const vals=new Map();return {vals,getItem:k=>vals.get(k)??null,setItem:(k,v)=>vals.set(k,v),removeItem:k=>vals.delete(k)};};
const options=(send,accept=()=>{})=>({clinicId:'fixture-clinic',kind:'payment',intent:['synthetic-invoice','cash_htg',20],send,accept});
const reply=(id,replayed=false)=>({payment:{operationId:id},replayed});
test('ambiguous response retains opaque operation identity, repeat sends same ID, confirmed response permits a new intent',async()=>{
 const storage=memory();let first;
 await assert.rejects(withClinicPendingOperation(options(id=>{first=id;throw Error('connection lost');}),storage,webcrypto),/connection lost/);
 const saved=[...storage.vals.values()][0];
 assert.equal(saved.includes('synthetic-invoice'),false);assert.equal(saved.includes('cash_htg'),false);
 assert.deepEqual(Object.keys(JSON.parse(saved)).sort(),['digest','id']);
 let sent=0;
 await assert.rejects(withClinicPendingOperation({...options(()=>sent++),intent:['other-invoice','cash_htg',20]},storage,webcrypto),ClinicPendingOperationError);
 assert.equal(sent,0);
 await withClinicPendingOperation(options(id=>{assert.equal(id,first);return reply(id,true);}),storage,webcrypto);
 assert.equal(storage.vals.size,0);
 await withClinicPendingOperation(options(id=>{assert.notEqual(id,first);return reply(id);}),storage,webcrypto);
});
test('unknown response, mismatched operation evidence and failed local acceptance do not clear request',async()=>{
 const storage=memory();let id;
 await assert.rejects(withClinicPendingOperation(options(op=>{id=op;return {payment:{id:'unknown'}};}),storage,webcrypto),ClinicPendingOperationError);
 await assert.rejects(withClinicPendingOperation(options(op=>{assert.equal(op,id);return reply('other');}),storage,webcrypto),ClinicPendingOperationError);
 await assert.rejects(withClinicPendingOperation(options(op=>reply(op),()=>{throw Error('refresh/accept failed');}),storage,webcrypto),/accept failed/);
 assert.equal(JSON.parse([...storage.vals.values()][0]).id,id);
});
test('concurrent click, unavailable storage and malformed pending identity never mint a parallel request',async()=>{
 const storage=memory();let release;const hold=new Promise(r=>{release=r;});
 const first=withClinicPendingOperation(options(async id=>{await hold;return reply(id);}),storage,webcrypto);
 let sent=0;
 await assert.rejects(withClinicPendingOperation(options(()=>sent++),storage,webcrypto),ClinicPendingOperationError);
 release();await first;
 await assert.rejects(withClinicPendingOperation(options(()=>sent++),null,webcrypto),ClinicPendingOperationError);
 storage.setItem('oxs:clinic-pending:fixture-clinic:payment','malformed');
 await assert.rejects(withClinicPendingOperation(options(()=>sent++),storage,webcrypto),ClinicPendingOperationError);
 assert.equal(sent,0);
});


test('authenticated read-only recovery clears only matching recorded intent, never missing or mismatched records',async()=>{
 const storage=memory();let id;
 await assert.rejects(withClinicPendingOperation(options(op=>{id=op;throw Error('response lost');}),storage,webcrypto),/response lost/);
 const reconcile=lookup=>reconcileClinicPendingOperation({clinicId:'fixture-clinic',kind:'payment',lookup},storage,webcrypto);
 assert.equal(await reconcile(()=>({recorded:false})),false);
 assert.equal(await reconcile(()=>({recorded:true,kind:'payment',operationId:id,status:'completed',intent:['different','cash_htg',20]})),false);
 assert.equal(storage.vals.size,1);
 assert.equal(await reconcile(op=>({recorded:true,kind:'payment',operationId:op,status:'voided',intent:['synthetic-invoice','cash_htg',20]})),true);
 assert.equal(storage.vals.size,0);
});

test('new receipt kinds clear only matching actor-scoped server acknowledgement, never missing receipt', async()=>{
  const store=new Map(), storage={getItem:key=>store.get(key)??null,setItem:(key,value)=>store.set(key,value),removeItem:key=>store.delete(key)};
  let operationId;
  await assert.rejects(withClinicPendingOperation({clinicId:'clinic-test',kind:'receive',intent:['fixture',20],send:async id=>{operationId=id;throw Error('lost response');},accept:()=>{}},storage));
  assert.equal(await reconcileClinicPendingOperation({clinicId:'clinic-test',kind:'receive',lookup:async()=>({recorded:false})},storage),false);
  assert.equal(await reconcileClinicPendingOperation({clinicId:'clinic-test',kind:'receive',lookup:async()=>({recorded:true,operationId,kind:'prescription',status:'completed'})},storage),false);
  assert.equal(await reconcileClinicPendingOperation({clinicId:'clinic-test',kind:'receive',lookup:async()=>({recorded:true,operationId,kind:'receive',status:'completed'})},storage),true);
});
