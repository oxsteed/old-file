// Slice H (items 71-80): unit tests for the pure msgNotify client helpers.
// Run: node --test src/utils/msgNotify.test.mjs (from client/)
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  parseTimeToMinutes,
  isDndActiveNow,
  medianMinutes,
  computeReplyLatencies,
  mentionsRecipient,
  buildMessageDeepLink,
  lastSeenParts,
  formatReplyDuration,
} from './msgNotify.js';

const TZ = 'America/New_York';

test('parseTimeToMinutes accepts HH:MM and rejects garbage', () => {
  assert.equal(parseTimeToMinutes('22:00'), 1320);
  assert.equal(parseTimeToMinutes('08:30'), 510);
  assert.equal(parseTimeToMinutes('24:00'), null);
  assert.equal(parseTimeToMinutes('9pm'), null);
  assert.equal(parseTimeToMinutes(null), null);
});

test('isDndActiveNow handles an overnight window (22:00-08:00)', () => {
  const schedule = { enabled: true, start_time: '22:00', end_time: '08:00', timezone: TZ };
  // 23:30 New York on 2026-12-07 (EST, UTC-5) is 04:30 UTC on 2026-12-08.
  assert.equal(isDndActiveNow(schedule, new Date('2026-12-08T04:30:00Z')), true);
  // 12:00 New York is outside the window.
  assert.equal(isDndActiveNow(schedule, new Date('2026-12-07T17:00:00Z')), false);
  // 07:30 New York is still inside (before 08:00).
  assert.equal(isDndActiveNow(schedule, new Date('2026-12-07T12:30:00Z')), true);
  assert.equal(isDndActiveNow({ ...schedule, enabled: false }, new Date('2026-12-08T04:30:00Z')), false);
});

test('isDndActiveNow handles a daytime window (09:00-17:00)', () => {
  const schedule = { enabled: true, start_time: '09:00', end_time: '17:00', timezone: TZ };
  assert.equal(isDndActiveNow(schedule, new Date('2026-12-07T15:00:00Z')), true); // 10:00 NY
  assert.equal(isDndActiveNow(schedule, new Date('2026-12-07T23:00:00Z')), false); // 18:00 NY
});

test('medianMinutes returns the middle value and null for empty', () => {
  assert.equal(medianMinutes([5, 60, 10]), 10);
  assert.equal(medianMinutes([5, 15]), 10);
  assert.equal(medianMinutes([]), null);
  assert.equal(medianMinutes([90]), 90);
});

test('computeReplyLatencies measures first-reply latency per inbound message', () => {
  const provider = 'provider-1';
  const customer = 'customer-1';
  const messages = [
    { sender_id: customer, created_at: '2026-12-07T10:00:00Z' },
    { sender_id: customer, created_at: '2026-12-07T10:05:00Z' },
    { sender_id: provider, created_at: '2026-12-07T10:30:00Z' },
    { sender_id: provider, created_at: '2026-12-07T10:31:00Z' },
    { sender_id: customer, created_at: '2026-12-07T11:00:00Z' },
    { sender_id: provider, created_at: '2026-12-07T12:00:00Z' },
  ];
  assert.deepEqual(computeReplyLatencies(messages, provider), [30, 60]);
  assert.equal(medianMinutes(computeReplyLatencies(messages, provider)), 45);
});

test('mentionsRecipient matches @first-name and @all', () => {
  assert.equal(mentionsRecipient('Hi @Maria, can you confirm?', 'Maria'), true);
  assert.equal(mentionsRecipient('Hi @all, update here', 'Maria'), true);
  assert.equal(mentionsRecipient('Hi Maria, can you confirm?', 'Maria'), false);
  assert.equal(mentionsRecipient('hello', ''), false);
});

test('buildMessageDeepLink builds the #msg-<id> deep link', () => {
  assert.equal(
    buildMessageDeepLink('conv-1', 'msg-2'),
    '/messages/conv-1#msg-msg-2'
  );
  assert.equal(buildMessageDeepLink('conv-1', null), '/messages/conv-1');
});

test('lastSeenParts buckets recency', () => {
  const now = new Date('2026-12-07T12:00:00Z');
  assert.deepEqual(lastSeenParts('2026-12-07T11:45:00Z', now), { unit: 'minutes', value: 15 });
  assert.deepEqual(lastSeenParts('2026-12-07T09:00:00Z', now), { unit: 'hours', value: 3 });
  assert.deepEqual(lastSeenParts('2026-12-05T12:00:00Z', now), { unit: 'days', value: 2 });
  assert.equal(lastSeenParts('2026-11-01T12:00:00Z', now).unit, 'date');
  assert.equal(lastSeenParts(null, now), null);
  assert.equal(lastSeenParts('2026-12-07T13:00:00Z', now), null); // future
});

test('formatReplyDuration picks minutes, hours, then days', () => {
  assert.deepEqual(formatReplyDuration(5), { unit: 'minutes', value: 5 });
  assert.deepEqual(formatReplyDuration(90), { unit: 'hours', value: 1.5 });
  assert.deepEqual(formatReplyDuration(2880), { unit: 'days', value: 2 });
  assert.equal(formatReplyDuration(null), null);
  assert.equal(formatReplyDuration(-1), null);
});
