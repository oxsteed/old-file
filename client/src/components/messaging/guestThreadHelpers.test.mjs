import assert from 'node:assert/strict';
import test from 'node:test';
import {
  appendGuestMessage,
  deriveGuestAsk,
  deriveLatestQuote,
  formatGuestQuoteAmount,
  groupGuestMessagesByDay,
  guestBubbleSide,
  isDisplayableQuote,
  resolveGuestQuoteStatusLabel,
  stripGuestMessageMarkers,
} from './guestThreadHelpers.js';

// D-1649..D-1655: guest thread unification helpers. Quote markers use the
// real [quote:...] shape (see messengerQuotes.buildQuoteMarker).

function quoteMessage({ id = 'q-1', status = 'sent', total = 12000, title = 'kitchen%20repair' } = {}) {
  return `Quote: kitchen repair \u2014 $120.00\n[quote:helper|${id}|tok|${status}|${total}|${title}|2026-12-31|v1]`;
}

function msg(overrides = {}) {
  return {
    id: `m-${Math.random().toString(36).slice(2)}`,
    sender_type: 'guest',
    sender_name: 'home check',
    message: 'hi',
    created_at: '2026-09-24T10:33:00.000Z',
    ...overrides,
  };
}

test('guestBubbleSide: guest is them, helper and unknown senders are me', () => {
  assert.equal(guestBubbleSide('guest'), 'them');
  assert.equal(guestBubbleSide('Guest'), 'them');
  assert.equal(guestBubbleSide('helper'), 'me');
  assert.equal(guestBubbleSide(''), 'me');
  assert.equal(guestBubbleSide(undefined), 'me');
});

test('stripGuestMessageMarkers strips every marker the panel parses', () => {
  const raw = [
    quoteMessage(),
    '[quote_status:helper|q-1|accepted]',
    'plain text',
  ].join('\n');
  const stripped = stripGuestMessageMarkers(raw);
  assert.equal(stripped, 'Quote: kitchen repair \u2014 $120.00\n\nplain text');
  assert.doesNotMatch(stripped, /\[/);
  // The intake stripper only strips a message that IS an intake marker.
  assert.equal(stripGuestMessageMarkers('[[OXS_CLIENT_INTAKE]]{"id":"i1"}'), '');
});

test('deriveLatestQuote returns null with no quote marker', () => {
  assert.equal(deriveLatestQuote([msg(), msg({ message: 'no markers here' })]), null);
  assert.equal(deriveLatestQuote([]), null);
  assert.equal(deriveLatestQuote(null), null);
});

test('deriveLatestQuote takes the last quote marker in thread order', () => {
  const first = msg({ sender_type: 'helper', message: quoteMessage({ id: 'q-1', total: 12000 }) });
  const second = msg({
    sender_type: 'helper',
    message: quoteMessage({ id: 'q-2', status: 'sent', total: 8500, title: 'sink%20fix' }),
    created_at: '2026-09-24T11:00:00.000Z',
  });
  const latest = deriveLatestQuote([first, msg(), second]);
  assert.equal(latest.id, 'q-2');
  assert.equal(latest.status, 'sent');
  assert.equal(latest.totalCents, 8500);
  assert.equal(latest.title, 'sink fix');
});

test('deriveLatestQuote follows a later quote-status marker for the same quote', () => {
  const quoted = msg({ sender_type: 'helper', message: quoteMessage({ id: 'q-1' }) });
  const status = msg({
    sender_type: 'helper',
    message: '[quote_status:helper|q-1|accepted]\nQuote accepted: kitchen repair',
  });
  const latest = deriveLatestQuote([quoted, status]);
  assert.equal(latest.id, 'q-1');
  assert.equal(latest.status, 'accepted');
  assert.equal(latest.totalCents, 12000);
});

test('deriveLatestQuote ignores a quote-status marker for a different quote', () => {
  const quoted = msg({ sender_type: 'helper', message: quoteMessage({ id: 'q-1' }) });
  const other = msg({
    sender_type: 'helper',
    message: '[quote_status:helper|q-9|declined]\nQuote declined: other',
  });
  assert.equal(deriveLatestQuote([quoted, other]).status, 'sent');
});

test('deriveLatestQuote follows live socket meta (quoteStatus/quoteId) for the same quote', () => {
  const quoted = msg({ sender_type: 'helper', message: quoteMessage({ id: 'q-1' }) });
  const echo = msg({
    sender_type: 'helper',
    message: 'Quote accepted: kitchen repair',
    quoteStatus: 'accepted',
    quoteId: 'q-1',
  });
  assert.equal(deriveLatestQuote([quoted, echo]).status, 'accepted');
});

test('isDisplayableQuote and formatGuestQuoteAmount never show a $0.00 quote', () => {
  assert.equal(isDisplayableQuote(null), false);
  assert.equal(isDisplayableQuote({ totalCents: 0 }), false);
  assert.equal(isDisplayableQuote({ totalCents: 12000 }), true);
  assert.equal(formatGuestQuoteAmount({ totalCents: 0 }), '');
  assert.equal(formatGuestQuoteAmount({ totalCents: 12000 }), '$120.00');
});

test('resolveGuestQuoteStatusLabel uses the existing quoteStatus keys, raw otherwise', () => {
  const fakeT = (key) => ({ 'helperProfile.messenger.quoteStatus.sent': 'Sent' })[key] || key;
  assert.equal(resolveGuestQuoteStatusLabel('sent', fakeT), 'Sent');
  assert.equal(resolveGuestQuoteStatusLabel('bogus-status', fakeT), 'bogus-status');
  assert.equal(resolveGuestQuoteStatusLabel('', fakeT), '');
});

test('deriveGuestAsk uses the first guest message, markers stripped, with a short topic', () => {
  const ask = deriveGuestAsk(
    [
      msg({ sender_type: 'helper', message: quoteMessage({}) }),
      msg({ message: 'i don\'t see any services available or prices', created_at: '2026-09-24T10:35:00.000Z' }),
      msg({ sender_type: 'helper', message: 'how can i help' }),
    ],
    'fallback ask',
  );
  assert.equal(ask.text, 'i don\'t see any services available or prices');
  assert.equal(ask.topic, 'i don\'t see any services available or prices');
});

test('deriveGuestAsk falls back to the inquiry payload text and truncates a long topic', () => {
  const long = `a very long first line that keeps going past the sixty four character limit for a hero title\nsecond line`;
  const ask = deriveGuestAsk([], long);
  assert.equal(ask.text, long);
  assert.ok(ask.topic.length <= 67);
  assert.ok(ask.topic.endsWith('...'));
  assert.equal(deriveGuestAsk([], '').text, '');
  assert.equal(deriveGuestAsk([], '').topic, '');
});

test('groupGuestMessagesByDay groups by local day and attaches undated messages to the open group', () => {
  const groups = groupGuestMessagesByDay([
    msg({ created_at: '2026-09-24T10:33:00.000Z' }),
    msg({ created_at: '2026-09-24T10:36:00.000Z' }),
    msg({ created_at: '' }),
    msg({ created_at: '2026-09-25T09:00:00.000Z' }),
  ]);
  assert.equal(groups.length, 2);
  assert.equal(groups[0].messages.length, 3);
  assert.equal(groups[1].messages.length, 1);
  assert.match(groups[0].dayKey, /^2026-09-24$/);
  assert.match(groups[1].dayKey, /^2026-09-25$/);
});

test('groupGuestMessagesByDay puts leading undated messages in a dateless group', () => {
  const groups = groupGuestMessagesByDay([msg({ created_at: '' })]);
  assert.equal(groups.length, 1);
  assert.equal(groups[0].dayKey, null);
  assert.equal(groups[0].messages.length, 1);
});

// Live check 2026-12-24: one Send click rendered the reply twice whenever
// the socket echo of the sender's own message beat the POST response back.
// Both arrivals now go through appendGuestMessage, which drops the second
// copy by id in either order.
test('appendGuestMessage appends a new message', () => {
  const prev = [msg({ id: 'a' })];
  const next = appendGuestMessage(prev, msg({ id: 'b' }));
  assert.equal(next.length, 2);
  assert.equal(next[1].id, 'b');
});

test('appendGuestMessage drops the POST response when the socket echo landed first', () => {
  const echo = msg({ id: 42, sender_type: 'helper', message: 'hello' });
  const response = msg({ id: '42', sender_type: 'helper', message: 'hello' });
  const afterEcho = appendGuestMessage([], echo);
  const afterResponse = appendGuestMessage(afterEcho, response);
  assert.equal(afterResponse.length, 1);
});

test('appendGuestMessage drops the socket echo when the POST response landed first', () => {
  const response = msg({ id: '42', sender_type: 'helper', message: 'hello' });
  const echo = msg({ id: 42, sender_type: 'helper', message: 'hello' });
  const afterResponse = appendGuestMessage([], response);
  const afterEcho = appendGuestMessage(afterResponse, echo);
  assert.equal(afterEcho.length, 1);
});

test('appendGuestMessage always appends id-less messages and tolerates junk input', () => {
  const noId = msg({}); delete noId.id;
  assert.equal(appendGuestMessage([], noId).length, 1);
  assert.equal(appendGuestMessage([], noId).length, 1);
  assert.deepEqual(appendGuestMessage(null, null), []);
  assert.equal(appendGuestMessage(undefined, msg({ id: 'x' })).length, 1);
});
