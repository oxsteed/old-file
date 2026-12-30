// Slice J (items 91-100): node:test coverage for the pure helpers behind
// the mobile and performance work. Run from client/:
//   node --test scripts/msgSliceJ.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';

import {
  ESTIMATED_MESSAGE_HEIGHT,
  averageMeasuredHeight,
  computeOffsets,
  computeVisibleRange,
  findFirstVisibleIndex,
  formatRecordingTime,
  isOlderPage,
  pickVoiceMimeType,
  shouldTriggerRefresh,
} from '../src/components/messaging/msgMobileUtils.js';
import {
  applyIncomingConversationUpdate,
  applySentConversationUpdate,
} from '../src/components/messaging/messengerShellState.js';
import {
  OutboxQueue,
  outboxScope,
  createMemoryStore,
  getBrowserOutboxQueue,
  isOnline,
} from '../src/components/messaging/OutboxQueue.js';
import { triggerHaptic } from '../src/components/messaging/mobileHaptics.js';

// ── Item 94: virtualization math ──────────────────────────────
test('item 94: computeOffsets uses measured heights and estimates the rest', () => {
  const offsets = computeOffsets({ 0: 120, 2: 60 }, 4, ESTIMATED_MESSAGE_HEIGHT);
  assert.deepEqual(offsets, [0, 120, 216, 276, 372]);
});

test('item 94: averageMeasuredHeight ignores missing and invalid entries', () => {
  assert.equal(averageMeasuredHeight({}), null);
  assert.equal(averageMeasuredHeight({ a: 100, b: 200 }), 150);
  assert.equal(averageMeasuredHeight({ a: 0, b: -5, c: 90 }), 90);
});

test('item 94: findFirstVisibleIndex binary-searches the window', () => {
  const offsets = [0, 100, 200, 350, 400];
  assert.equal(findFirstVisibleIndex(offsets, 0), 0);
  assert.equal(findFirstVisibleIndex(offsets, 99), 0);
  assert.equal(findFirstVisibleIndex(offsets, 100), 1);
  assert.equal(findFirstVisibleIndex(offsets, 349), 2);
  assert.equal(findFirstVisibleIndex(offsets, 399), 3);
  assert.equal(findFirstVisibleIndex(offsets, 1000), 3);
});

test('item 94: computeVisibleRange windows with overscan and total height', () => {
  const offsets = computeOffsets({}, 100, 100);
  const range = computeVisibleRange({ offsets, scrollTop: 1000, viewportHeight: 600, overscan: 5 });
  assert.equal(range.start, 5);
  assert.equal(range.end, 22);
  assert.equal(range.totalHeight, 10000);
});

test('item 94: computeVisibleRange is empty for an empty thread', () => {
  assert.deepEqual(
    computeVisibleRange({ offsets: [0], scrollTop: 0, viewportHeight: 600 }),
    { start: 0, end: 0, totalHeight: 0 },
  );
});

// ── Item 92: pull-to-refresh threshold ────────────────────────
test('item 92: shouldTriggerRefresh needs the full pull distance', () => {
  assert.equal(shouldTriggerRefresh(69, 70), false);
  assert.equal(shouldTriggerRefresh(70, 70), true);
  assert.equal(shouldTriggerRefresh(120, 70), true);
  assert.equal(shouldTriggerRefresh(-5, 70), false);
});

// ── Item 91: voice mime choice ───────────────────────────────
test('item 91: pickVoiceMimeType prefers ogg, then webm, then mp4', () => {
  assert.deepEqual(pickVoiceMimeType(() => true), { mimeType: 'audio/ogg', extension: 'ogg' });
  assert.deepEqual(
    pickVoiceMimeType((mime) => mime === 'video/webm'),
    { mimeType: 'video/webm', extension: 'webm' },
  );
  assert.deepEqual(
    pickVoiceMimeType((mime) => mime === 'video/mp4'),
    { mimeType: 'video/mp4', extension: 'mp4' },
  );
  assert.equal(pickVoiceMimeType(() => false), null);
  assert.equal(pickVoiceMimeType(undefined), null);
});

test('item 91: formatRecordingTime renders m:ss', () => {
  assert.equal(formatRecordingTime(0), '0:00');
  assert.equal(formatRecordingTime(65), '1:05');
  assert.equal(formatRecordingTime(600), '10:00');
});

// ── Item 97: older-page detection ─────────────────────────────
test('item 97: isOlderPage is content-based, not order-based', () => {
  const current = [
    { id: 'm3', created_at: '2026-12-07T10:00:00.000Z' },
    { id: 'm4', created_at: '2026-12-07T11:00:00.000Z' },
  ];
  assert.equal(isOlderPage(
    [{ id: 'm1', created_at: '2026-12-07T08:00:00.000Z' }],
    current,
  ), true);
  assert.equal(isOlderPage(
    [{ id: 'm5', created_at: '2026-12-07T12:00:00.000Z' }],
    current,
  ), false);
  assert.equal(isOlderPage([], current), false);
  assert.equal(isOlderPage([{ id: 'm1', created_at: '2026-12-07T08:00:00.000Z' }], []), false);
});

// ── Item 96: optimistic re-sort on send ───────────────────────
const conversations = [
  { id: 'a', last_message: 'old a', last_message_at: '2026-12-07T09:00:00.000Z', created_at: '2026-12-07T08:00:00.000Z' },
  { id: 'b', last_message: 'old b', last_message_at: '2026-12-07T10:00:00.000Z', created_at: '2026-12-07T08:30:00.000Z' },
  { id: 'c', last_message: 'old c', last_message_at: '2026-12-07T08:00:00.000Z', created_at: '2026-12-07T07:00:00.000Z' },
];

test('item 96: applySentConversationUpdate jumps the sent thread to the top', () => {
  const updated = applySentConversationUpdate(conversations, 'c', {
    lastMessage: 'hello',
    lastMessageAt: '2026-12-07T11:00:00.000Z',
  });
  assert.deepEqual(updated.map((conv) => conv.id), ['c', 'b', 'a']);
  assert.equal(updated[0].last_message, 'hello');
  assert.equal(updated[0].last_message_at, '2026-12-07T11:00:00.000Z');
  // The input list is not mutated.
  assert.equal(conversations[0].id, 'a');
});

test('item 96: applySentConversationUpdate returns null for an unknown thread', () => {
  assert.equal(applySentConversationUpdate(conversations, 'missing', {}), null);
  assert.equal(applySentConversationUpdate(null, 'a', {}), null);
});

test('item 96: applySentConversationUpdate stamps now when no time is given', () => {
  const before = Date.now();
  const updated = applySentConversationUpdate(conversations, 'a', { lastMessage: 'hi' });
  assert.equal(updated[0].id, 'a');
  assert.ok(new Date(updated[0].last_message_at).getTime() >= before);
});

test('item 96: incoming updates still re-sort (no regression)', () => {
  const updated = applyIncomingConversationUpdate(conversations, 'c', {
    lastMessage: 'reply',
    lastMessageAt: '2026-12-07T12:00:00.000Z',
  });
  assert.deepEqual(updated.map((conv) => conv.id), ['c', 'b', 'a']);
});

// ── Item 93: offline outbox ───────────────────────────────────
test('item 93: outbox keeps FIFO order and removes sent entries', async () => {
  const queue = new OutboxQueue(createMemoryStore());
  await queue.enqueue({ conversationId: 'c1', content: 'first', clientMessageId: 'm1' });
  await queue.enqueue({ conversationId: 'c1', content: 'second', clientMessageId: 'm2' });
  await queue.enqueue({ conversationId: 'c2', content: 'other', clientMessageId: 'm3' });
  assert.equal(await queue.count(), 3);
  assert.equal(await queue.countFor('c1'), 2);

  const sent = [];
  const result = await queue.flush(async (entry) => { sent.push(entry.content); });
  assert.deepEqual(sent, ['first', 'second', 'other']);
  assert.deepEqual(result, { sent: 3, remaining: 0, skipped: false });
  assert.equal(await queue.count(), 0);
});

test('item 93: flush stops at the first failure and keeps the rest queued', async () => {
  const queue = new OutboxQueue(createMemoryStore());
  await queue.enqueue({ conversationId: 'c1', content: 'one', clientMessageId: 'm1' });
  await queue.enqueue({ conversationId: 'c1', content: 'two', clientMessageId: 'm2' });
  await queue.enqueue({ conversationId: 'c1', content: 'three', clientMessageId: 'm3' });
  const sent = [];
  const result = await queue.flush(async (entry) => {
    if (entry.content === 'two') throw new Error('offline');
    sent.push(entry.content);
  });
  assert.deepEqual(sent, ['one']);
  assert.deepEqual(result, { sent: 1, remaining: 2, skipped: false });
  assert.deepEqual((await queue.listPending()).map((e) => e.content), ['two', 'three']);
});

test('item 93: flushFor only sends one conversation and reuses clientMessageId', async () => {
  const queue = new OutboxQueue(createMemoryStore());
  await queue.enqueue({ conversationId: 'c1', content: 'mine', clientMessageId: 'cm-1', tempId: 'temp-1' });
  await queue.enqueue({ conversationId: 'c2', content: 'theirs', clientMessageId: 'cm-2', tempId: 'temp-2' });
  const seen = [];
  const result = await queue.flushFor('c1', async (entry) => { seen.push(entry); });
  assert.equal(result.sent, 1);
  assert.equal(seen[0].clientMessageId, 'cm-1');
  assert.equal(seen[0].tempId, 'temp-1');
  assert.deepEqual((await queue.listPending()).map((e) => e.conversationId), ['c2']);
});

test('item 93: concurrent flushes do not double-send', async () => {
  const queue = new OutboxQueue(createMemoryStore());
  await queue.enqueue({ conversationId: 'c1', content: 'once', clientMessageId: 'm1' });
  let sends = 0;
  const send = async () => {
    sends += 1;
    await new Promise((resolve) => setTimeout(resolve, 5));
  };
  const [first, second] = await Promise.all([queue.flush(send), queue.flush(send)]);
  assert.equal(sends, 1);
  assert.equal(first.sent, 1);
  assert.equal(second.skipped, true);
});

test('item 93: no IndexedDB outside a browser', () => {
  assert.equal(getBrowserOutboxQueue(), null);
  assert.equal(isOnline(), true);
});

// ── Item 98: haptics ──────────────────────────────────────────
test('item 98: triggerHaptic is a no-op without navigator.vibrate', () => {
  const saved = globalThis.navigator;
  delete globalThis.navigator;
  assert.equal(triggerHaptic('send'), false);
  globalThis.navigator = {};
  assert.equal(triggerHaptic('receive'), false);
  if (saved === undefined) delete globalThis.navigator;
  else globalThis.navigator = saved;
});

test('item 98: triggerHaptic vibrates when supported', () => {
  const saved = globalThis.navigator;
  const calls = [];
  globalThis.navigator = { vibrate: (pattern) => { calls.push(pattern); return true; } };
  assert.equal(triggerHaptic('send'), true);
  assert.equal(triggerHaptic('receive'), true);
  assert.deepEqual(calls, [15, [12, 40, 12]]);
  if (saved === undefined) delete globalThis.navigator;
  else globalThis.navigator = saved;
});

// ── Item 91: msgMobile locale parity ──────────────────────────
test('item 91: msgMobile keys are identical across all five locales', async () => {
  const { readFile } = await import('node:fs/promises');
  const { fileURLToPath } = await import('node:url');
  const { dirname, join } = await import('node:path');
  const here = dirname(fileURLToPath(import.meta.url));
  const expected = [
    'attachFile', 'attachPhoto', 'backToInbox', 'cancelRecording',
    'collapseComposer', 'comfortableList', 'compactList', 'composerSheet',
    'emojiPicker', 'expandComposer', 'loadEarlierMessages', 'pullToRefresh',
    'queuedMessages', 'recording', 'refreshing', 'releaseToRefresh',
    'sendVoiceNote', 'startRecording', 'stopRecording', 'voiceNotSupported',
    'voiceNote', 'voiceTooShort', 'waitingForConnection',
  ];
  for (const locale of ['en', 'es', 'fr', 'ht', 'ar']) {
    const catalog = JSON.parse(
      await readFile(join(here, '..', 'src', 'locales', `${locale}.json`), 'utf8'),
    );
    assert.deepEqual(Object.keys(catalog.msgMobile).sort(), expected);
    for (const key of expected) {
      assert.equal(typeof catalog.msgMobile[key], 'string');
      assert.equal(catalog.msgMobile[key].includes('—'), false, `${locale}.${key} has an em dash`);
    }
  }
});

test('shared browser never flushes another account, business or unowned legacy message', async () => {
  const store = createMemoryStore();
  await store.add({ id: 'old', conversationId: 'same', content: 'legacy' });
  const queues = [['one', null], ['two', null], ['one', 3], ['one', 4]]
    .map(([viewer, business]) => new OutboxQueue(store, outboxScope(viewer, business)));
  for (const [index, queue] of queues.entries()) {
    await queue.enqueue({ conversationId: 'same', content: String(index) });
  }
  for (const [index, queue] of queues.entries()) {
    assert.equal(await queue.countFor('same'), 1);
    const sent = [];
    await queue.flushFor('same', async entry => sent.push(entry.content));
    assert.deepEqual(sent, [String(index)]);
  }
  assert.deepEqual((await store.list()).map(entry => entry.id), ['old']);
});

test('reconnect drains independent conversations even when first thread is stalled', async () => {
  const queue = new OutboxQueue(createMemoryStore(), outboxScope('staff1', 1));
  await queue.enqueue({ conversationId: 'slow', content: 'A' });
  await queue.enqueue({ conversationId: 'fast', content: 'B' });
  let unblock;
  const gate = new Promise(resolve => { unblock = resolve; });
  const first = queue.flushFor('slow', async () => gate);
  const fast = await queue.flushFor('fast', async () => {});
  assert.equal(fast.sent, 1);
  unblock();
  assert.equal((await first).sent, 1);
  assert.equal(await queue.count(), 0);
});

test('permanent entry is recoverable, later entries await a deliberate discard and send once', async () => {
  const store = createMemoryStore();
  const scope = outboxScope('staff1', 1);
  const firstQueue = new OutboxQueue(store, scope);
  const bad = await firstQueue.enqueue({ conversationId: 'thread', content: 'invalid' });
  await firstQueue.enqueue({ conversationId: 'thread', content: 'valid' });
  const sent = [];
  const send = async entry => {
    if (entry.id === bad.id) throw Object.assign(new Error('permanent'), { permanent: true });
    sent.push(entry.content);
  };
  await firstQueue.flushFor('thread', send);
  const reopened = new OutboxQueue(store, scope);
  assert.equal((await reopened.listFor('thread'))[0].blocked, true);
  await reopened.flushFor('thread', send);
  assert.deepEqual(sent, []);
  const other = new OutboxQueue(store, outboxScope('staff2', 1));
  assert.equal(await other.resolveBlocked('thread', bad.id, true), false);
  assert.equal(await reopened.resolveBlocked('thread', bad.id, true), true);
  await reopened.flushFor('thread', send);
  assert.deepEqual(sent, ['valid']);
  assert.equal(await reopened.count(), 0);
});

test('same-thread flush started while first send is pending drains newly queued entries', async () => {
  const queue = new OutboxQueue(createMemoryStore(), outboxScope('staff1', 1));
  await queue.enqueue({ conversationId: 'thread', content: 'first' });
  let release;
  let firstStarted;
  const started = new Promise(resolve => { firstStarted = resolve; });
  const gate = new Promise(resolve => { release = resolve; });
  const sent = [];
  const first = queue.flushFor('thread', async entry => {
    firstStarted();
    await gate;
    sent.push(entry.content);
  });
  await started;
  await queue.enqueue({ conversationId: 'thread', content: 'second' });
  const second = queue.flushFor('thread', async entry => { sent.push(entry.content); });
  release();
  await Promise.all([first, second]);
  assert.deepEqual(sent, ['first', 'second']);
  assert.equal(await queue.count(), 0);
});
