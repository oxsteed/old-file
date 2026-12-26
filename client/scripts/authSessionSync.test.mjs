import test from 'node:test';
import assert from 'node:assert/strict';
import { subscribeAuthSession, STORAGE_KEY } from '../src/api/authSessionSync.js';

// One broadcast is sent over BroadcastChannel and a storage write, so a tab
// that has both transports receives the same transition twice. The second
// delivery must not be handled again: after this tab re-verifies the same
// account, re-handling "session-established" clears that account's private
// job draft and restores an empty form (sessionRecovery shard failure).
test('a transition delivered by both transports is handled exactly once', (t) => {
  const channelListeners = new Set();
  const windowListeners = new Set();
  class FakeBroadcastChannel {
    addEventListener(type, listener) {
      if (type === 'message') channelListeners.add(listener);
    }
    removeEventListener(type, listener) {
      if (type === 'message') channelListeners.delete(listener);
    }
    postMessage() {}
    close() {}
  }
  const previousWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
  const previousChannel = Object.getOwnPropertyDescriptor(globalThis, 'BroadcastChannel');
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: {
      addEventListener: (type, listener) => { if (type === 'storage') windowListeners.add(listener); },
      removeEventListener: (type, listener) => { if (type === 'storage') windowListeners.delete(listener); },
    },
  });
  Object.defineProperty(globalThis, 'BroadcastChannel', { configurable: true, value: FakeBroadcastChannel });
  t.after(() => {
    if (previousWindow) Object.defineProperty(globalThis, 'window', previousWindow);
    else delete globalThis.window;
    if (previousChannel) Object.defineProperty(globalThis, 'BroadcastChannel', previousChannel);
    else delete globalThis.BroadcastChannel;
  });

  const handled = [];
  const unsubscribe = subscribeAuthSession((event) => handled.push(event));

  const transition = {
    version: 1,
    type: 'session-established',
    accountId: 'account-1',
    reason: 'account-hydrated',
    sourceId: 'sibling-tab',
    eventId: 'transition-1',
  };
  // BroadcastChannel delivery, then the storage delivery of the same event.
  for (const listener of channelListeners) listener({ data: transition });
  for (const listener of windowListeners) {
    listener({ key: STORAGE_KEY, newValue: JSON.stringify(transition) });
  }
  assert.equal(handled.length, 1);
  assert.equal(handled[0].accountId, 'account-1');

  // A later, distinct transition from the same sibling still gets through.
  const next = { ...transition, type: 'session-cleared', accountId: null, eventId: 'transition-2' };
  for (const listener of channelListeners) listener({ data: next });
  for (const listener of windowListeners) {
    listener({ key: STORAGE_KEY, newValue: JSON.stringify(next) });
  }
  assert.equal(handled.length, 2);
  assert.equal(handled[1].type, 'session-cleared');
  unsubscribe();
});
