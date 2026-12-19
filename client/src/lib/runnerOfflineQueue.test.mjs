// Runner Phase 3 offline queue (D-2337): signing chain, pending
// projection, sync fold-back, cached-job terminal wipe.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  loadOfflineState, saveOfflineState, queueOfflineEvent, applySyncResults,
  pendingStatusFor, cacheActiveTasks, markCachedTerminal, canonicalJson,
} from './runnerOfflineQueue.js';

function fakeStorage() {
  const map = new Map();
  return {
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => map.set(k, v),
  };
}

test('queue signs chained events and projects pending status', async () => {
  const storage = fakeStorage();
  let state = loadOfflineState({ restaurantId: 2, userId: 'runner-1', storage });
  ({ state } = await queueOfflineEvent(state, {
    restaurantId: 2, taskId: 11, action: 'status',
    payload: { to_status: 'Picked up', expected_status: 'Ready' },
  }));
  ({ state } = await queueOfflineEvent(state, {
    restaurantId: 2, taskId: 11, action: 'proof',
    payload: { method: 'delivery', note: 'done', expected_status: 'En route' },
  }));
  assert.equal(state.pending.length, 2);
  assert.equal(state.pending[0].sequence, 1);
  assert.equal(state.pending[1].sequence, 2);
  assert.equal(state.pending[0].prev_hash, null);
  assert.match(state.pending[1].prev_hash, /^[0-9a-f]{64}$/);
  assert.ok(state.pending.every((e) => e.signature && e.payload_hash));
  assert.equal(pendingStatusFor(state, 11), 'Completed');

  saveOfflineState({ restaurantId: 2, userId: 'runner-1', storage }, state);
  const reloaded = loadOfflineState({ restaurantId: 2, userId: 'runner-1', storage });
  assert.equal(reloaded.pending.length, 2);
  // Shared device: another runner never sees this queue.
  assert.equal(
    loadOfflineState({ restaurantId: 2, userId: 'runner-2', storage }).pending.length, 0
  );
});

test('sync results: applied leave, conflicts stay visible, head re-anchors', async () => {
  let state = loadOfflineState({ restaurantId: 2, userId: 'r', storage: fakeStorage() });
  ({ state } = await queueOfflineEvent(state, {
    restaurantId: 2, taskId: 11, action: 'status',
    payload: { to_status: 'Picked up', expected_status: 'Ready' },
  }));
  ({ state } = await queueOfflineEvent(state, {
    restaurantId: 2, taskId: 12, action: 'status',
    payload: { to_status: 'Ready', expected_status: 'Assigned' },
  }));
  const [first, second] = state.pending;
  const next = applySyncResults(state, [
    { event_id: first.event_id, result: 'applied', reason: null },
    { event_id: second.event_id, result: 'conflict', reason: 'state_conflict' },
  ], { last_sequence: 2, last_event_hash: 'a'.repeat(64) });
  assert.equal(next.pending.length, 0);
  assert.equal(next.conflicts.length, 1);
  assert.equal(next.conflicts[0].reason, 'state_conflict');
  assert.equal(next.sequence, 2);
  assert.equal(next.last_hash, 'a'.repeat(64));
});

test('cached active jobs wipe after terminal grace', () => {
  const now = Date.now();
  let state = loadOfflineState({ restaurantId: 2, userId: 'r', storage: fakeStorage() });
  state = cacheActiveTasks(state, [
    { id: 11, status: 'En route', delivery_address: '1 Main St' },
    { id: 12, status: 'Completed', delivery_address: '2 Main St' },
  ], now);
  assert.deepEqual(state.cached_tasks.map((t) => t.id), [11]);
  state = markCachedTerminal(state, 11, now);
  assert.equal(state.cached_tasks.length, 1);
  state = cacheActiveTasks(state, [], now + 16 * 60 * 1000);
  assert.equal(state.cached_tasks.length, 0);
});

test('canonical json is key-order independent', () => {
  assert.equal(
    canonicalJson({ b: 1, a: { d: 2, c: 3 } }),
    canonicalJson({ a: { c: 3, d: 2 }, b: 1 })
  );
});
