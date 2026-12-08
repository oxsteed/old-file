import test from 'node:test';
import assert from 'node:assert/strict';
import {
  EMOJI_CATEGORIES,
  GIF_CATALOG,
  buildSendMetadata,
  composerFooterState,
  defaultScheduleTime,
  extractMentions,
  filterMembers,
  formatDraftPreview,
  formatVoiceDuration,
  fromLocalInputValue,
  insertAtCaret,
  isGifAttachment,
  isLiveLocationActive,
  isVoiceAttachment,
  locationMapUrl,
  locationMessageText,
  normalizeGiphyResult,
  parseMentionQuery,
  searchGifCatalog,
  toLocalInputValue,
} from './msgComposerUtils.js';

const MEMBERS = [
  { id: 'u-1', name: 'Mary Jane', role: 'customer' },
  { id: 'u-2', name: 'John Helper', role: 'helper' },
  { id: 'u-3', name: 'Ana Business', role: 'business' },
];

test('emoji catalog has several categories with unique emojis', () => {
  assert.ok(EMOJI_CATEGORIES.length >= 4);
  const all = EMOJI_CATEGORIES.flatMap((category) => category.emojis);
  assert.equal(new Set(all).size, all.length);
});

test('insertAtCaret splices at the caret and reports the new caret', () => {
  assert.deepEqual(insertAtCaret('hello', 5, 5, ' world'), { text: 'hello world', caret: 11 });
  assert.deepEqual(insertAtCaret('hello world', 5, 11, '!'), { text: 'hello!', caret: 6 });
  assert.deepEqual(insertAtCaret('', 0, 0, '😀'), { text: '😀', caret: 2 });
});

test('parseMentionQuery finds an in-progress mention before the caret', () => {
  assert.deepEqual(parseMentionQuery('Hello @Mar', 10), { query: 'Mar', start: 6 });
  assert.deepEqual(parseMentionQuery('@', 1), { query: '', start: 0 });
  assert.deepEqual(parseMentionQuery('Hi @Mary Jane', 13), { query: 'Mary Jane', start: 3 });
  assert.equal(parseMentionQuery('email@x.com', 10), null);
  assert.equal(parseMentionQuery('Hello world', 11), null);
  assert.equal(parseMentionQuery('Hi @Mary!', 9), null);
  assert.deepEqual(parseMentionQuery('Hi @Mary Jane and more', 8), { query: 'Mary', start: 3 });
});

test('filterMembers matches by name substring and caps at 8', () => {
  assert.deepEqual(filterMembers(MEMBERS, 'mar'), [MEMBERS[0]]);
  assert.deepEqual(filterMembers(MEMBERS, ''), MEMBERS);
  const many = Array.from({ length: 12 }, (_, i) => ({ id: `m-${i}`, name: `Member ${i}` }));
  assert.equal(filterMembers(many, '').length, 8);
});

test('extractMentions resolves @Name tokens to member ids, deduped', () => {
  assert.deepEqual(
    extractMentions('@Mary Jane can you check? @mary jane thanks', MEMBERS),
    [{ userId: 'u-1', name: 'Mary Jane' }],
  );
  assert.deepEqual(extractMentions('no mentions here', MEMBERS), []);
  assert.deepEqual(extractMentions('@Nobody here', MEMBERS), []);
  assert.deepEqual(
    extractMentions('@John Helper and @Ana Business', MEMBERS),
    [
      { userId: 'u-2', name: 'John Helper' },
      { userId: 'u-3', name: 'Ana Business' },
    ],
  );
});

test('GIF catalog entries are https Giphy URLs and searchable by tag', () => {
  for (const gif of GIF_CATALOG) {
    assert.match(gif.url, /^https:\/\/media\d?\.giphy\.com\/media\/[^/]+\/giphy\.gif$/);
    assert.ok(gif.tags.length > 0);
  }
  const thanks = searchGifCatalog('thanks');
  assert.ok(thanks.length >= 1);
  assert.ok(thanks.every((gif) => `${gif.title} ${gif.tags.join(' ')}`.toLowerCase().includes('thanks')));
  assert.deepEqual(searchGifCatalog('zzz-no-such-tag'), []);
  assert.equal(searchGifCatalog('').length, GIF_CATALOG.length);
});

test('normalizeGiphyResult maps API rows and rejects bad rows', () => {
  assert.deepEqual(
    normalizeGiphyResult({ id: 'abc', title: 'Happy', images: { fixed_height: { url: 'https://x/y.gif' } } }),
    { id: 'abc', url: 'https://x/y.gif', title: 'Happy', tags: [] },
  );
  assert.equal(normalizeGiphyResult({ id: 'abc', images: {} }), null);
  assert.equal(normalizeGiphyResult(null), null);
});

test('voice attachment detection prefers the voice-note file name', () => {
  assert.equal(isVoiceAttachment({ filename: 'voice-note-123.webm', type: 'video/webm' }), true);
  assert.equal(isVoiceAttachment({ filename: 'clip.mp3', type: 'audio/mpeg' }), true);
  assert.equal(isVoiceAttachment({ filename: 'photo.jpg', type: 'image/jpeg' }), false);
  assert.equal(isVoiceAttachment(null), false);
  assert.equal(isGifAttachment({ type: 'image/gif', url: 'https://x/a.gif' }), true);
  assert.equal(isGifAttachment({ type: 'image/png', url: 'https://x/a.png' }), false);
});

test('voice durations format as m:ss', () => {
  assert.equal(formatVoiceDuration(0), '0:00');
  assert.equal(formatVoiceDuration(7), '0:07');
  assert.equal(formatVoiceDuration(65), '1:05');
  assert.equal(formatVoiceDuration(600), '10:00');
});

test('draft previews collapse whitespace and truncate', () => {
  assert.equal(formatDraftPreview('  hello   world  '), 'hello world');
  assert.equal(formatDraftPreview(''), '');
  assert.equal(formatDraftPreview('x'.repeat(61)), `${'x'.repeat(59)}…`);
  assert.equal(formatDraftPreview('short'), 'short');
});

test('composer footer shows Draft saved only for a persisted draft (D-1632)', () => {
  // (1) Empty composer + no saved draft: no "Draft saved", max hint shown.
  assert.deepEqual(composerFooterState('', 4000), {
    showDraftSaved: false,
    characterHint: { kind: 'max', max: 4000 },
    remaining: 4000,
  });
  assert.equal(composerFooterState('   ', 4000).showDraftSaved, false);
  assert.equal(composerFooterState(null, 4000).showDraftSaved, false);
  assert.equal(composerFooterState(undefined, 4000).showDraftSaved, false);
  // (2) Restored / (3) typed non-empty draft: "Draft saved" shows.
  assert.equal(composerFooterState('Hello', 4000).showDraftSaved, true);
  assert.equal(composerFooterState('  hello  ', 4000).showDraftSaved, true);
  // Character hint: the max while there is room, the live countdown once
  // within 500 of the limit (previous countdown behavior, kept).
  assert.deepEqual(composerFooterState('x'.repeat(3500), 4000).characterHint, { kind: 'max', max: 4000 });
  assert.deepEqual(composerFooterState('x'.repeat(3600), 4000).characterHint, { kind: 'remaining', count: 400 });
  assert.equal(composerFooterState('x'.repeat(4000), 4000).remaining, 0);
  assert.equal(composerFooterState('x'.repeat(4001), 4000).remaining, -1);
});

test('location helpers build text, links, and live state', () => {
  assert.equal(locationMessageText({ live: false }), 'Shared a location');
  assert.equal(locationMessageText({ live: true }), 'Shared a live location');
  assert.equal(locationMessageText({ label: ' Front gate ' }), 'Front gate');
  assert.equal(
    locationMapUrl(40.7128, -74.006),
    'https://www.openstreetmap.org/?mlat=40.7128&mlon=-74.006#map=16/40.7128/-74.006',
  );
  assert.equal(locationMapUrl('x', 1), null);
  const now = new Date('2026-12-07T12:00:00.000Z');
  assert.equal(isLiveLocationActive({
    kind: 'location',
    location: { latitude: 1, longitude: 2, live: true, liveUntil: '2026-12-07T12:30:00.000Z' },
  }, now), true);
  assert.equal(isLiveLocationActive({
    kind: 'location',
    location: { latitude: 1, longitude: 2, live: true, liveUntil: '2026-12-07T11:59:00.000Z' },
  }, now), false);
  assert.equal(isLiveLocationActive({
    kind: 'location',
    location: { latitude: 1, longitude: 2, live: false },
  }, now), false);
});

test('schedule time round-trips through datetime-local values', () => {
  const date = new Date(2026, 11, 7, 15, 30);
  assert.equal(toLocalInputValue(date), '2026-12-07T15:30');
  const parsed = fromLocalInputValue('2026-12-07T15:30');
  assert.equal(parsed.getFullYear(), 2026);
  assert.equal(parsed.getHours(), 15);
  assert.equal(parsed.getMinutes(), 30);
  assert.equal(fromLocalInputValue('not-a-date'), null);
  assert.equal(fromLocalInputValue(''), null);
  const base = new Date('2026-12-07T12:00:00.000Z');
  assert.equal(defaultScheduleTime(base).getTime(), base.getTime() + 30 * 60 * 1000);
});

test('buildSendMetadata prefers voice, then GIF, and keeps mentions', () => {
  assert.deepEqual(
    buildSendMetadata({
      attachments: [{ url: 'https://x/v.webm', filename: 'voice-note-1.webm', durationSeconds: 7 }],
      mentions: [{ userId: 'u-1', name: 'Mary Jane' }],
    }),
    { kind: 'voice', durationSeconds: 7, mentions: [{ userId: 'u-1', name: 'Mary Jane' }] },
  );
  assert.deepEqual(
    buildSendMetadata({ attachments: [{ url: 'https://x/a.gif', type: 'image/gif' }] }),
    { kind: 'gif' },
  );
  assert.deepEqual(buildSendMetadata({ attachments: [] }), {});
  assert.deepEqual(
    buildSendMetadata({ attachments: [{ url: 'https://x/a.jpg', type: 'image/jpeg' }] }),
    {},
  );
});
