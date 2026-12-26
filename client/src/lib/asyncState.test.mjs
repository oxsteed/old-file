import assert from 'node:assert/strict';
import test from 'node:test';
import { isRateLimited, sectionDisplayState, settleSections } from './asyncState.js';

test('settleSections keeps loaded sections and names failed ones', async () => {
  const settled = await settleSections({
    jobs: Promise.resolve([1]),
    orders: Promise.reject(new Error('down')),
    wallets: Promise.resolve([]),
  });
  assert.deepEqual(settled.values, { jobs: [1], wallets: [] });
  assert.deepEqual(settled.failed, ['orders']);
  assert.equal(settled.hasFailure, true);
  assert.equal(settled.allFailed, false);
  // A failed section is absent, never rewritten as empty.
  assert.equal('orders' in settled.values, false);
});

test('settleSections reports allFailed only when every section failed', async () => {
  const settled = await settleSections({
    a: Promise.reject(new Error('x')),
    b: Promise.reject(new Error('y')),
  });
  assert.equal(settled.allFailed, true);
  assert.deepEqual(settled.failed, ['a', 'b']);
});

test('sectionDisplayState never calls a failure empty', () => {
  assert.equal(sectionDisplayState({ error: new Error('x') }), 'error');
  assert.equal(sectionDisplayState({ loading: true }), 'loading');
  assert.equal(sectionDisplayState({}), 'empty');
  // Stale rows stay visible while the caller surfaces the error.
  assert.equal(sectionDisplayState({ error: new Error('x'), hasRows: true }), 'ready');
});

test('isRateLimited reads axios and plain error shapes', () => {
  assert.equal(isRateLimited({ response: { status: 429 } }), true);
  assert.equal(isRateLimited({ status: 429 }), true);
  assert.equal(isRateLimited({ response: { status: 500 } }), false);
  assert.equal(isRateLimited(null), false);
});
