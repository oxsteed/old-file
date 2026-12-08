import assert from 'node:assert/strict';
import test from 'node:test';
import {
  parseQuoteMarker,
  parseQuoteStatusMarker,
  parseQuoteStatusMessage,
  quoteEventContent,
  resolveQuoteStatusEvent,
  stripQuoteMarkers,
} from '../helperProfile/chat/messengerQuotes.js';
import { quoteSnippet } from './msgThreadHelpers.js';
import { conversationPreview } from './messengerShellState.js';
import { normalizeGuestLiveSocketMessage } from '../helperProfile/chat/messengerDockState.js';

// D-1633: raw [quote_status:...] markers must never render verbatim in any
// message surface. The server writer (chatQuotesController statusContent)
// stores "[quote_status:<kind>|<id>|<status>]\n<English label>"; every
// renderer must turn that into a localized system/event line instead.

const UUID = '11111111-2222-4333-8444-555555555555';
const QUOTE_ID = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';

const EN_EVENT = {
  'helperProfile.messenger.quoteEventSent': 'Quote sent: {{title}}',
  'helperProfile.messenger.quoteEventAccepted': 'Quote accepted: {{title}}',
  'helperProfile.messenger.quoteEventDeclined': 'Quote declined: {{title}}',
  'helperProfile.messenger.quoteEventScheduled': 'Scheduled from quote: {{title}}',
  'helperProfile.messenger.quoteEventSuperseded': 'Quote superseded: {{title}}',
  'helperProfile.messenger.quoteEventExpired': 'Quote expired: {{title}}',
};

function fakeT(key, vars = {}) {
  const template = EN_EVENT[key];
  if (!template) return key;
  return template.replace('{{title}}', vars.title || '');
}

const LABELS = {
  sent: 'Quote sent: kitchen repair',
  accepted: 'Quote accepted: kitchen repair',
  declined: 'Quote declined: kitchen repair',
  scheduled: 'Scheduled from quote: kitchen repair',
  superseded: 'Quote superseded: kitchen repair',
  expired: 'Quote expired: kitchen repair',
};

const EXPECTED = {
  sent: 'Quote sent: kitchen repair',
  accepted: 'Quote accepted: kitchen repair',
  declined: 'Quote declined: kitchen repair',
  scheduled: 'Scheduled from quote: kitchen repair',
  superseded: 'Quote superseded: kitchen repair',
  expired: 'Quote expired: kitchen repair',
};

function statusContent(status, label = LABELS[status], kind = 'helper', id = QUOTE_ID) {
  return `[quote_status:${kind}|${id}|${status}]\n${label}`;
}

function assertNoLeak(text, label = 'event text') {
  assert.ok(!String(text).includes('[quote_status:'), `${label} must not contain the marker: ${text}`);
  assert.ok(!String(text).includes('quote_status'), `${label} must not contain "quote_status": ${text}`);
  assert.ok(!String(text).includes(QUOTE_ID), `${label} must not contain the quote id: ${text}`);
  assert.ok(!String(text).includes(UUID), `${label} must not contain a UUID: ${text}`);
}

test('quote-status marker parses to kind, id and status (pre-existing helper)', () => {
  const parsed = parseQuoteStatusMarker(statusContent('accepted'));
  assert.equal(parsed.kind, 'helper');
  assert.equal(parsed.id, QUOTE_ID);
  assert.equal(parsed.status, 'accepted');
  assert.equal(parseQuoteStatusMarker('Hello, can you fix my sink?'), null);
});

for (const status of Object.keys(EXPECTED)) {
  test(`status message "${status}" resolves to a localized event line with no marker or id`, () => {
    const resolved = resolveQuoteStatusEvent(statusContent(status), fakeT);
    assert.ok(resolved, `expected a status event for ${status}`);
    assert.equal(resolved.status, status);
    assert.equal(resolved.title, 'kitchen repair');
    assert.equal(resolved.eventText, EXPECTED[status]);
    assertNoLeak(resolved.eventText);
    // Without a translator the English fallback is used, still leak-free.
    const fallback = resolveQuoteStatusEvent(statusContent(status));
    assert.equal(fallback.eventText, EXPECTED[status]);
    assertNoLeak(fallback.eventText);
  });
}

test('quoteEventContent covers every status via the existing locale keys', () => {
  for (const status of Object.keys(EXPECTED)) {
    assert.equal(quoteEventContent(status, 'kitchen repair', fakeT), EXPECTED[status]);
  }
});

test('unknown-prefix label falls back to the stripped label text as-is', () => {
  const resolved = resolveQuoteStatusEvent(
    statusContent('accepted', 'Custom note about the kitchen repair'),
    fakeT,
  );
  assert.ok(resolved);
  assert.equal(resolved.title, 'Custom note about the kitchen repair');
  assert.equal(resolved.eventText, 'Quote accepted: Custom note about the kitchen repair');
  assertNoLeak(resolved.eventText);
});

test('request-changes status keeps the follow-up message separate from the event line', () => {
  const followUp = 'I\'d like some changes on the quote "kitchen repair": use a cheaper faucet.';
  const resolved = resolveQuoteStatusEvent(
    `${statusContent('declined', 'Changes requested on quote: kitchen repair')}\n${followUp}`,
    fakeT,
  );
  assert.ok(resolved);
  assert.equal(resolved.status, 'declined');
  assert.equal(resolved.title, 'kitchen repair');
  assert.equal(resolved.eventText, 'Quote declined: kitchen repair');
  assert.equal(resolved.followUp, followUp);
  assertNoLeak(resolved.eventText);
});

test('scheduled status with a booking marker derives the title from the appointment label', () => {
  const content = `[quote_status:helper|${QUOTE_ID}|scheduled]\n`
    + '[booking_req:99|pending|2026-12-10|10:00|11:00|kitchen repair]\n'
    + 'Appointment requested from quote: kitchen repair · 2026-12-10 10:00–11:00';
  const resolved = resolveQuoteStatusEvent(content, fakeT);
  assert.ok(resolved);
  assert.equal(resolved.status, 'scheduled');
  assert.equal(resolved.title, 'kitchen repair');
  assert.equal(resolved.eventText, 'Scheduled from quote: kitchen repair');
  assert.equal(resolved.followUp, '');
  assertNoLeak(resolved.eventText);
});

test('REPRODUCTION (guest thread): accepted quote status message is an event, not a raw bubble', () => {
  // Fixture from the live diff: guest thread holding an accepted helper
  // quote plus its stored status message. On the base code the guest bubble
  // renderer only parses [quote:...], so this content rendered verbatim as
  // "[quote_status:helper|<uuid>|accepted] Quote accepted: kitchen repair"
  // (the live diff quoted it as "quote_status: accepted") under the
  // sender meta line ("accepted quote by s. test1").
  const raw = statusContent('accepted');
  assert.equal(parseQuoteMarker(raw), null, 'status message has no [quote:...] marker');
  const resolved = resolveQuoteStatusEvent(raw, fakeT);
  assert.ok(resolved, 'guest bubble resolution must recognise the status message');
  assert.equal(resolved.eventText, 'Quote accepted: kitchen repair');
  assert.equal(resolved.followUp, '');
  assertNoLeak(resolved.eventText);
  // The bubble body for this message must be empty: nothing left to show
  // as a user bubble once the marker is stripped.
  assert.equal(stripQuoteMarkers(raw).replace('Quote accepted: kitchen repair', '').trim(), '');
});

test('live socket echo (label only, quoteStatus meta) also resolves to an event line', () => {
  // emitQuoteStatusToThread broadcasts content=statusLabel with
  // quoteStatus in the message meta; no marker is present in the payload.
  const resolved = resolveQuoteStatusEvent('Quote accepted: kitchen repair', fakeT, {
    quoteStatus: 'accepted',
    quoteKind: 'helper',
    quoteId: QUOTE_ID,
  });
  assert.ok(resolved);
  assert.equal(resolved.status, 'accepted');
  assert.equal(resolved.title, 'kitchen repair');
  assert.equal(resolved.eventText, 'Quote accepted: kitchen repair');
  assertNoLeak(resolved.eventText);
  // Ordinary messages without a marker or quoteStatus meta are untouched.
  assert.equal(resolveQuoteStatusEvent('Hello, can you fix my sink?', fakeT), null);
  assert.equal(resolveQuoteStatusEvent('', fakeT), null);
});

test('malformed quote-status marker fails closed: stripped text, never the marker', () => {
  const resolved = parseQuoteStatusMessage('[quote_status:helper|] something went wrong', {});
  assert.ok(resolved, 'best-effort parse must still claim the message');
  assertNoLeak(stripQuoteMarkers('[quote_status:helper|] something went wrong'));
  assert.equal(stripQuoteMarkers('[quote_status:helper|] something went wrong'), 'something went wrong');
});

test('reply-quote and starred snippets never show a quote-status marker', () => {
  const snippet = quoteSnippet(statusContent('accepted'), 140);
  assertNoLeak(snippet, 'quote snippet');
  assert.ok(snippet.includes('Quote accepted: kitchen repair'), `snippet keeps the label: ${snippet}`);
  const preview = conversationPreview({ last_message: statusContent('accepted') });
  assertNoLeak(preview, 'inbox preview');
  assert.ok(preview.includes('Quote accepted: kitchen repair'), `preview keeps the label: ${preview}`);
});

test('normal [quote:...] message still parses and strips (regression)', () => {
  const marker = '[quote:helper|abc-123|tok|sent|5000|kitchen%20repair|2026-12-31|v1]';
  const parsed = parseQuoteMarker(`Quote: kitchen repair — $50.00\n${marker}`);
  assert.ok(parsed);
  assert.equal(parsed.kind, 'helper');
  assert.equal(parsed.id, 'abc-123');
  assert.equal(parsed.status, 'sent');
  assert.equal(parsed.totalCents, 5000);
  assert.equal(parsed.title, 'kitchen repair');
  assert.equal(
    stripQuoteMarkers(`Quote: kitchen repair — $50.00\n${marker}`),
    'Quote: kitchen repair — $50.00',
  );
});

test('dock live normalizer preserves quoteStatus meta for the event renderer', () => {
  const incoming = normalizeGuestLiveSocketMessage(
    {
      guestInquiry: true,
      message: {
        content: 'Quote accepted: kitchen repair',
        sender_type: 'system',
        sender_name: 'OxSteed',
        quoteStatus: 'accepted',
        quoteKind: 'helper',
        quoteId: QUOTE_ID,
      },
    },
    'profile_chat:new_message',
  );
  assert.ok(incoming);
  assert.equal(incoming.content, 'Quote accepted: kitchen repair');
  assert.equal(incoming.quoteStatus, 'accepted');
});
