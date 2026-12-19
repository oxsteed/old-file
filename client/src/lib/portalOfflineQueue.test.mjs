// Portal Phase 2 offline queue (D-2345..D-2348): signing chain,
// PIN stripping, pending projection, sync fold-back, per-user scope.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  loadPunchQueueState, savePunchQueueState, queuePunchEvent,
  applySyncResults, pendingPunchProjection, oldestPendingAt,
} from './portalOfflineQueue.js';

function fakeStorage() {
  const map = new Map();
  return {
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => map.set(k, v),
  };
}

test('queue signs chained punches, strips PIN, projects pending shift', async () => {
  const storage = fakeStorage();
  let state = loadPunchQueueState({ businessId: 7, userId: 'emp-1', storage });
  ({ state } = await queuePunchEvent(state, {
    businessId: 7, action: 'clock_in',
    payload: { location_id: 3, staff_pin: '1234' },
  }));
  ({ state } = await queuePunchEvent(state, {
    businessId: 7, action: 'break_start', payload: {},
  }));
  assert.equal(state.pending.length, 2);
  assert.equal(state.pending[0].business_id, 7);
  assert.equal('staff_pin' in state.pending[0].payload, false);
  assert.equal(state.pending[0].sequence, 1);
  assert.equal(state.pending[1].sequence, 2);
  assert.equal(state.pending[0].prev_hash, null);
  assert.match(state.pending[1].prev_hash, /^[0-9a-f]{64}$/);
  assert.ok(state.pending.every((e) => e.signature && e.payload_hash));
  assert.deepEqual(
    (({ clockedIn, onBreak }) => ({ clockedIn, onBreak }))(pendingPunchProjection(state)),
    { clockedIn: true, onBreak: true }
  );
  assert.equal(oldestPendingAt(state), state.pending[0].client_ts);

  savePunchQueueState({ businessId: 7, userId: 'emp-1', storage }, state);
  const reloaded = loadPunchQueueState({ businessId: 7, userId: 'emp-1', storage });
  assert.equal(reloaded.pending.length, 2);
  // Shared device: another employee never sees this queue.
  assert.equal(
    loadPunchQueueState({ businessId: 7, userId: 'emp-2', storage }).pending.length, 0
  );
});

test('sync results: applied leave, conflicts stay visible, head re-anchors', async () => {
  let state = loadPunchQueueState({ businessId: 7, userId: 'e', storage: fakeStorage() });
  ({ state } = await queuePunchEvent(state, {
    businessId: 7, action: 'clock_in', payload: { location_id: 3 },
  }));
  ({ state } = await queuePunchEvent(state, {
    businessId: 7, action: 'clock_out', payload: {},
  }));
  const [first, second] = state.pending;
  const next = applySyncResults(state, [
    { event_id: first.event_id, result: 'applied', reason: null },
    { event_id: second.event_id, result: 'conflict', reason: 'no_open_punch' },
  ], { last_sequence: 2, last_event_hash: 'a'.repeat(64) });
  assert.equal(next.pending.length, 0);
  assert.equal(next.conflicts.length, 1);
  assert.equal(next.conflicts[0].reason, 'no_open_punch');
  assert.equal(next.sequence, 2);
  assert.equal(next.last_hash, 'a'.repeat(64));
  assert.equal(pendingPunchProjection(next).clockedIn, false);
});
