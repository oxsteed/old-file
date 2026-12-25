import assert from 'node:assert/strict';
import test from 'node:test';
import { applyConversationFlagUpdate } from './messengerShellState.js';

test('conversation pin and star toggles update in both directions', () => {
  let rows = [{ id: 'conversation-1', is_pinned: false, is_starred: false }];
  rows = applyConversationFlagUpdate(rows, 'conversation-1', { is_pinned: true });
  assert.equal(rows[0].is_pinned, true);
  rows = applyConversationFlagUpdate(rows, 'conversation-1', { is_pinned: false });
  assert.equal(rows[0].is_pinned, false);
  rows = applyConversationFlagUpdate(rows, 'conversation-1', { is_starred: true });
  assert.equal(rows[0].is_starred, true);
  rows = applyConversationFlagUpdate(rows, 'conversation-1', { is_starred: false });
  assert.equal(rows[0].is_starred, false);
});
