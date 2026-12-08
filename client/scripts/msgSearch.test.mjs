// Slice G (items 61-70): unit tests for the message-search pure helpers.
// Run: node --test client/scripts/msgSearch.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildMessageHash,
  parseMessageHash,
  findInThreadMatches,
  splitHighlight,
  stepMatchIndex,
  resolveMessageShortcut,
  buildGlobalSearchParams,
  hasActiveSearch,
  savedSearchToState,
  savedSearchLabel,
} from '../src/components/messaging/msgSearchUtils.js';

const UUID = '123e4567-e89b-42d3-a456-426614174000';

test('deep-link hash round-trips a message id (item 64)', () => {
  assert.equal(buildMessageHash(UUID), `#msg-${UUID}`);
  assert.equal(parseMessageHash(`#msg-${UUID}`), UUID);
  assert.equal(parseMessageHash('msg-42'), '42');
  assert.equal(parseMessageHash(''), null);
  assert.equal(parseMessageHash('#other-1'), null);
  assert.equal(parseMessageHash('#msg-not-an-id!'), null);
  assert.equal(buildMessageHash(''), '');
});

test('in-thread matches are chronological and case-insensitive (item 61)', () => {
  const messages = [
    { id: 'a', content: 'The sink is leaking badly' },
    { id: 'b', content: 'No match here' },
    { id: 'c', content: 'LEAKING again under the sink' },
    { id: 'd', content: null },
  ];
  assert.deepEqual(findInThreadMatches(messages, 'leak'), ['a', 'c']);
  assert.deepEqual(findInThreadMatches(messages, '  LEAK  '), ['a', 'c']);
  assert.deepEqual(findInThreadMatches(messages, ''), []);
  assert.deepEqual(findInThreadMatches(null, 'leak'), []);
});

test('splitHighlight marks every occurrence (item 61)', () => {
  const parts = splitHighlight('Fix the leaking sink, it keeps leaking', 'leaking');
  assert.deepEqual(parts, [
    { text: 'Fix the ', match: false },
    { text: 'leaking', match: true },
    { text: ' sink, it keeps ', match: false },
    { text: 'leaking', match: true },
  ]);
  assert.deepEqual(splitHighlight('hello', ''), [{ text: 'hello', match: false }]);
  assert.deepEqual(splitHighlight('', 'x'), [{ text: '', match: false }]);
});

test('match stepping wraps around both directions (item 61)', () => {
  assert.equal(stepMatchIndex(0, 3, 1), 1);
  assert.equal(stepMatchIndex(2, 3, 1), 0);
  assert.equal(stepMatchIndex(0, 3, -1), 2);
  assert.equal(stepMatchIndex(-1, 3, 1), 0);
  assert.equal(stepMatchIndex(-1, 3, -1), 2);
  assert.equal(stepMatchIndex(0, 0, 1), -1);
});

test('shortcuts: Ctrl/Cmd+K is list, Ctrl/Cmd+F is thread only when open (item 70)', () => {
  assert.equal(resolveMessageShortcut({ ctrlKey: true, key: 'k' }, { threadOpen: false }), 'list');
  assert.equal(resolveMessageShortcut({ metaKey: true, key: 'K' }, { threadOpen: true }), 'list');
  assert.equal(resolveMessageShortcut({ ctrlKey: true, key: 'f' }, { threadOpen: true }), 'thread');
  assert.equal(resolveMessageShortcut({ ctrlKey: true, key: 'f' }, { threadOpen: false }), null);
  assert.equal(resolveMessageShortcut({ ctrlKey: true, key: 'F' }, {}), null);
  assert.equal(resolveMessageShortcut({ key: 'k' }, { threadOpen: true }), null);
  assert.equal(resolveMessageShortcut({ ctrlKey: true, key: 'g' }, { threadOpen: true }), null);
});

test('global search params omit empty values (items 62, 63, 67, 68)', () => {
  assert.deepEqual(buildGlobalSearchParams({ q: ' sink ' }), { q: 'sink', limit: 25 });
  assert.deepEqual(
    buildGlobalSearchParams({
      q: 'quote', dateFrom: '2026-12-01', dateTo: '2026-12-07', sender: 'me',
      hasAttachment: true, hasFiles: true, needsAttention: true, limit: 10, offset: 20,
    }),
    {
      q: 'quote', date_from: '2026-12-01', date_to: '2026-12-07', sender: 'me',
      has_attachment: 'true', has_files: 'true', needs_attention: 'true', limit: 10, offset: 20,
    },
  );
  assert.deepEqual(buildGlobalSearchParams({ sender: 'all' }), { limit: 25 });
});

test('hasActiveSearch is true for a term or any filter', () => {
  assert.equal(hasActiveSearch({}), false);
  assert.equal(hasActiveSearch({ q: '  ' }), false);
  assert.equal(hasActiveSearch({ q: 'sink' }), true);
  assert.equal(hasActiveSearch({ dateFrom: '2026-12-01' }), true);
  assert.equal(hasActiveSearch({ sender: 'me' }), true);
  assert.equal(hasActiveSearch({ hasFiles: true }), true);
  assert.equal(hasActiveSearch({ needsAttention: true }), true);
  assert.equal(hasActiveSearch({ sender: 'all' }), false);
});

test('saved searches round-trip into search state (item 65)', () => {
  assert.deepEqual(
    savedSearchToState({
      name: 'Unpaid', query: 'invoice',
      filters: { dateFrom: '2026-12-01', sender: 'other', hasFiles: true, needsAttention: true },
    }),
    {
      q: 'invoice', dateFrom: '2026-12-01', dateTo: '', sender: 'other',
      hasAttachment: false, hasFiles: true, needsAttention: true,
    },
  );
  assert.deepEqual(
    savedSearchToState({ name: 'Plain', query: '', filters: null }),
    { q: '', dateFrom: '', dateTo: '', sender: 'all', hasAttachment: false, hasFiles: false, needsAttention: false },
  );
  assert.equal(savedSearchToState(null), null);
  assert.equal(savedSearchLabel({ name: 'Unpaid', query: 'invoice' }), 'Unpaid');
  assert.equal(savedSearchLabel({ name: '', query: 'invoice' }), 'invoice');
  assert.equal(savedSearchLabel(null), '');
});
