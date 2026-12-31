import test from 'node:test';
import assert from 'node:assert/strict';
import { isNetworkFailure, replayCashOutboxEntries, flushDurableCashQueue } from '../src/pages/food/offlineCashReplay.js';

test('cash replay removes only completed entries and preserves order after a failure', async () => {
  const entries = [
    { operationId: 'cash-1', attempts: 0 },
    { operationId: 'cash-2', attempts: 1 },
    { operationId: 'cash-3', attempts: 0 },
  ];
  const replayed = [];
  const remaining = await replayCashOutboxEntries(entries, async (entry) => {
    replayed.push(entry.operationId);
    if (entry.operationId === 'cash-2') throw new Error('shift closed');
  });
  assert.deepEqual(replayed, ['cash-1', 'cash-2']);
  assert.deepEqual(remaining, [
    { operationId: 'cash-2', attempts: 2, lastError: 'shift closed' },
    { operationId: 'cash-3', attempts: 0 },
  ]);
});

test('network failures are replayable while server responses remain fail-closed', () => {
  assert.equal(isNetworkFailure({ code: 'ERR_NETWORK' }), true);
  assert.equal(isNetworkFailure({ response: { status: 422 } }), false);
});

test('acknowledging a sale with a concurrent append keeps the later sale', async () => {
  const { durableQueue } = await import('../src/api/durableLocalQueue.js');
  const records = new Map();
  const storage = {
    get length() { return records.size; },
    getItem: k => records.get(k) ?? null,
    setItem: (k, v) => records.set(k, v),
    removeItem: k => records.delete(k),
    key: i => [...records.keys()][i],
  };
  storage.setItem('cash', JSON.stringify([{operationId:'A',createdAt:'2026-01-01'}]));
  const queue = durableQueue('cash', 'operationId', storage);
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  Object.defineProperty(globalThis, 'navigator', {configurable:true, value:{locks:{request: async (_, __, cb) => cb({})}}});
  try {
    await flushDurableCashQueue(queue, 'cash', async () => {
      queue.put({operationId:'B',createdAt:'2026-01-02'});
    });
  } finally {
    if (previous) Object.defineProperty(globalThis, 'navigator', previous);
    else delete globalThis.navigator;
  }
  assert.deepEqual(queue.list().map(x => x.operationId), ['B']);
});

test('POS hook dispatches durable acknowledgement path', async () => {
  const {readFileSync} = await import('node:fs');
  const source = readFileSync(new URL('../src/pages/food/usePosSync.js', import.meta.url), 'utf8');
  assert.match(source, /await flushDurableCashQueue\(cashQueue\(restaurantId\), CASH_OUTBOX_KEY\(restaurantId\), replayCashEntry\)/);
  assert.doesNotMatch(source, /writeCashOutbox|setCashOutboxCount/);
});

test('PO5 manager hold preserves sale, skips only related order, later independent order progresses',async()=>{
 const a={operationId:'a',orderId:'10'},related={operationId:'a2',orderId:'10'},b={operationId:'b',orderId:'12'};
 const calls=[];
 const refused=await replayCashOutboxEntries([a,related,b],async e=>{calls.push(e.operationId);throw {response:{status:409,data:{code:'open_pos_shift_required'}},message:'closed'};});
 assert.deepEqual(calls,['a']);assert.equal(refused[0].permanentRefusal,'open_pos_shift_required');
 calls.length=0;
 const hold={...refused[0],hold:{held:true,managerId:'manager'}};
 const remaining=await replayCashOutboxEntries([hold,related,b],async e=>calls.push(e.operationId));
 assert.deepEqual(calls,['b']);assert.deepEqual(remaining,[hold,related]);
 calls.length=0;
 const uncertain=await replayCashOutboxEntries([a,b],async e=>{calls.push(e.operationId);throw Error('network');});
 assert.deepEqual(calls,['a']);assert.equal(uncertain[0].permanentRefusal,undefined);
});
