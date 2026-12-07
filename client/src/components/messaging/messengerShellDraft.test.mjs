import test from 'node:test';
import assert from 'node:assert/strict';
import {
  conversationRowPreview,
  formatDraftRowPreview,
  loadConversationDraftPreview,
} from './messengerShellState.js';

// messageDrafts reads localStorage lazily (guarded), so a Map-backed stub
// installed before the calls is enough for the positive paths.
const store = new Map();
globalThis.localStorage = {
  getItem: (key) => (store.has(key) ? store.get(key) : null),
  setItem: (key, value) => store.set(key, String(value)),
  removeItem: (key) => store.delete(key),
};

const USER_ID = 'user-1';
const CONV_ID = 'conv-1';

function draftKey() {
  return `oxs:msg-draft:v2:${JSON.stringify([USER_ID, null, CONV_ID])}`;
}

test('draft preview reads the stored draft for the conversation', () => {
  store.set(draftKey(), '  On my way   with parts  ');
  assert.equal(
    loadConversationDraftPreview({ userId: USER_ID, conversationId: CONV_ID }),
    '  On my way   with parts  ',
  );
  store.delete(draftKey());
  assert.equal(loadConversationDraftPreview({ userId: USER_ID, conversationId: CONV_ID }), '');
});

test('draft preview is empty without a user or conversation', () => {
  assert.equal(loadConversationDraftPreview({}), '');
  assert.equal(loadConversationDraftPreview({ userId: USER_ID }), '');
});

test('formatDraftRowPreview collapses whitespace and truncates at 60', () => {
  assert.equal(formatDraftRowPreview('  hello   world  '), 'hello world');
  assert.equal(formatDraftRowPreview(''), '');
  assert.equal(formatDraftRowPreview('x'.repeat(61)), `${'x'.repeat(59)}…`);
});

test('conversationRowPreview prefers the draft over the last message', () => {
  const conv = { last_message_preview: 'Last message', last_message: 'Last message' };
  assert.deepEqual(conversationRowPreview(conv, 'my draft'), { text: 'my draft', isDraft: true });
  assert.deepEqual(conversationRowPreview(conv, ''), { text: 'Last message', isDraft: false });
  assert.deepEqual(conversationRowPreview(conv, '   '), { text: 'Last message', isDraft: false });
  assert.deepEqual(conversationRowPreview(null, ''), { text: '', isDraft: false });
});
