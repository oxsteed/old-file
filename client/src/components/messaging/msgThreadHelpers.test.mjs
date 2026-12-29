import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildThreadBlocks,
  describeDay,
  dayKeyOf,
  isSameDay,
  messageDomId,
  parseMessageHash,
  pickPayableQuote,
  quoteSnippet,
  receiptForMessage,
  receiptLabelKey,
  resolveReplyQuote,
  resolveVerifiedCounterpart,
  sortMessagesChronologically,
  threadDateOptions,
} from './msgThreadHelpers.js';

const me = 'user-me';
const them = 'user-them';

function msg(id, senderId, createdAt, extra = {}) {
  return { id, sender_id: senderId, content: `message ${id}`, created_at: createdAt, ...extra };
}

test('dayKeyOf groups by local calendar day', () => {
  assert.equal(dayKeyOf('2026-12-07T09:00:00.000'), dayKeyOf('2026-12-07T23:59:00.000'));
  assert.notEqual(dayKeyOf('2026-12-07T09:00:00.000'), dayKeyOf('2026-12-06T09:00:00.000'));
  assert.equal(dayKeyOf('bad-date'), '');
  assert.equal(isSameDay('2026-12-07T01:00:00', '2026-12-07T22:00:00'), true);
});

test('describeDay flags today and yesterday', () => {
  const now = new Date('2026-12-07T12:00:00');
  assert.equal(describeDay('2026-12-07T08:00:00', now).isToday, true);
  assert.equal(describeDay('2026-12-06T08:00:00', now).isYesterday, true);
  assert.equal(describeDay('2026-12-05T08:00:00', now).isYesterday, false);
  assert.equal(describeDay('2026-12-05T08:00:00', now).isToday, false);
});

test('buildThreadBlocks inserts date separators and groups consecutive senders', () => {
  const messages = [
    msg('m1', them, '2026-12-06T09:00:00'),
    msg('m2', them, '2026-12-06T09:01:00'),
    msg('m3', me, '2026-12-06T09:05:00'),
    msg('m4', me, '2026-12-07T09:00:00'),
    msg('m5', them, '2026-12-07T09:01:00'),
  ];
  const blocks = buildThreadBlocks(messages, { viewerId: me, now: new Date('2026-12-07T12:00:00') });
  assert.deepEqual(blocks.map((block) => block.kind), ['date', 'group', 'group', 'date', 'group', 'group']);
  assert.equal(blocks[1].messages.length, 2);
  assert.deepEqual(blocks[1].messages.map((item) => item.id), ['m1', 'm2']);
  assert.equal(blocks[0].isYesterday, true);
  assert.equal(blocks[3].isToday, true);
  // A day change breaks a group even for the same sender.
  assert.equal(blocks[4].messages.length, 1);
  assert.equal(blocks[4].messages[0].id, 'm4');
});

test('buildThreadBlocks inserts the unread divider at the first unread message', () => {
  const messages = [
    msg('m1', them, '2026-12-07T09:00:00', { is_read: true }),
    msg('m2', them, '2026-12-07T09:01:00', { is_first_unread: true }),
    msg('m3', them, '2026-12-07T09:02:00'),
    msg('m4', me, '2026-12-07T09:03:00'),
  ];
  const blocks = buildThreadBlocks(messages, { viewerId: me, now: new Date('2026-12-07T12:00:00') });
  const kinds = blocks.map((block) => block.kind);
  assert.deepEqual(kinds, ['date', 'group', 'unread', 'group', 'group']);
  const divider = blocks.find((block) => block.kind === 'unread');
  assert.equal(divider.count, 2);
});

test('buildThreadBlocks without an unread flag has no divider', () => {
  const messages = [msg('m1', them, '2026-12-07T09:00:00')];
  assert.equal(buildThreadBlocks(messages, { viewerId: me }).some((block) => block.kind === 'unread'), false);
});

test('threadDateOptions lists each loaded day once, in order', () => {
  const messages = [
    msg('m1', them, '2026-12-05T09:00:00'),
    msg('m2', them, '2026-12-06T09:00:00'),
    msg('m3', me, '2026-12-06T10:00:00'),
  ];
  const options = threadDateOptions(messages, new Date('2026-12-07T12:00:00'));
  assert.deepEqual(options.map((option) => option.dayKey), ['2026-12-05', '2026-12-06']);
  assert.equal(options[1].isYesterday, true);
});

test('receiptForMessage walks sending, sent, delivered, seen', () => {
  assert.equal(receiptForMessage(msg('a', me, '2026-12-07T09:00:00', { _pending: true }), { viewerId: me }).status, 'sending');
  assert.equal(receiptForMessage(msg('a', me, '2026-12-07T09:00:00'), { viewerId: me }).status, 'sent');
  assert.deepEqual(
    receiptForMessage(msg('a', me, '2026-12-07T09:00:00', { delivered_at: '2026-12-07T09:01:00' }), { viewerId: me }),
    { status: 'delivered', time: '2026-12-07T09:01:00' },
  );
  assert.deepEqual(
    receiptForMessage(msg('a', me, '2026-12-07T09:00:00', { is_read: true, read_at: '2026-12-07T09:02:00' }), { viewerId: me }),
    { status: 'seen', time: '2026-12-07T09:02:00' },
  );
  // Seen wins over delivered when both are set.
  assert.equal(
    receiptForMessage(msg('a', me, '2026-12-07T09:00:00', { is_read: true, read_at: '2026-12-07T09:02:00', delivered_at: '2026-12-07T09:01:00' }), { viewerId: me }).status,
    'seen',
  );
  // Inbound messages have no receipt.
  assert.equal(receiptForMessage(msg('a', them, '2026-12-07T09:00:00'), { viewerId: me }), null);
  // The live socket read timestamp counts as Seen until the next refetch.
  assert.deepEqual(
    receiptForMessage(msg('a', me, '2026-12-07T09:00:00'), { viewerId: me, lastReadAt: '2026-12-07T09:05:00' }),
    { status: 'seen', time: '2026-12-07T09:05:00' },
  );
  assert.equal(
    receiptForMessage(msg('a', me, '2026-12-07T09:00:00'), { viewerId: me, lastReadAt: '2026-12-07T08:00:00' }).status,
    'sent',
  );
});

// Slice H verification (D-1638/D-1639): the Delivered proof, end to end
// over the pieces the thread renders. The payload shape is the messages
// row itself (SELECT m.* carries delivered_at/is_read/read_at, and the
// fetch stamps delivered_at for inbound messages on read), the helper
// derives 'delivered' from delivered_at with is_read false, and the
// label key is the one ConversationThread.jsx renders as
// "Delivered {time}".
test('delivered receipt proof: delivered-not-read message renders Delivered with its time', () => {
  // Payload-shaped row: recipient fetched (delivered_at stamped) but has
  // not read yet (is_read false, read_at null).
  const deliveredRow = msg('a', me, '2026-12-07T09:00:00', {
    delivered_at: '2026-12-07T09:01:00',
    is_read: false,
    read_at: null,
  });
  const receipt = receiptForMessage(deliveredRow, { viewerId: me });
  assert.deepEqual(receipt, { status: 'delivered', time: '2026-12-07T09:01:00' });
  assert.deepEqual(receiptLabelKey(receipt), { key: 'msgThread.deliveredAt', time: '2026-12-07T09:01:00' });
  // Seen wins the moment the row is read, even with delivered_at set.
  const readRow = msg('a', me, '2026-12-07T09:00:00', {
    delivered_at: '2026-12-07T09:01:00',
    is_read: true,
    read_at: '2026-12-07T09:02:00',
  });
  assert.deepEqual(
    receiptLabelKey(receiptForMessage(readRow, { viewerId: me })),
    { key: 'msgThread.seenAt', time: '2026-12-07T09:02:00' },
  );
  // Label mapping for the remaining receipt states.
  assert.deepEqual(receiptLabelKey({ status: 'seen', time: null }), { key: 'msgThread.seen', time: null });
  assert.deepEqual(receiptLabelKey({ status: 'sending', time: null }), { key: 'msgThread.sending', time: null });
  assert.deepEqual(receiptLabelKey({ status: 'sent', time: null }), { key: 'msgThread.sent', time: null });
  assert.equal(receiptLabelKey(null), null);
});

test('parseMessageHash accepts only the shared #msg-<id> scheme', () => {
  assert.equal(parseMessageHash('#msg-abc-123'), 'abc-123');
  assert.equal(parseMessageHash('#msg-'), null);
  assert.equal(parseMessageHash('#other-1'), null);
  assert.equal(parseMessageHash(''), null);
  assert.equal(parseMessageHash(null), null);
  assert.equal(messageDomId('abc-123'), 'msg-abc-123');
});

test('quoteSnippet truncates long quotes', () => {
  assert.equal(quoteSnippet('hello'), 'hello');
  assert.equal(quoteSnippet('  hello   world  '), 'hello world');
  assert.equal(quoteSnippet('x'.repeat(200), 10).length, 10);
  assert.equal(quoteSnippet(null), '');
});

test('resolveReplyQuote prefers the server quote and marks deleted originals', () => {
  const reply = msg('r1', me, '2026-12-07T09:05:00', {
    reply_to_message_id: 'm1',
    reply_to: { id: 'm1', content: 'original text', sender_id: them, sender_name: 'Them' },
  });
  assert.deepEqual(resolveReplyQuote(reply, []), {
    id: 'm1', content: 'original text', senderId: them, senderName: 'Them', deleted: false,
  });

  const deleted = msg('r2', me, '2026-12-07T09:06:00', {
    reply_to_message_id: 'm1',
    reply_to: { id: 'm1', deleted: true },
  });
  assert.equal(resolveReplyQuote(deleted, []).deleted, true);

  const fallback = msg('r3', me, '2026-12-07T09:07:00', { reply_to_message_id: 'm1' });
  assert.equal(resolveReplyQuote(fallback, [msg('m1', them, '2026-12-07T09:00:00')]).content, 'message m1');
  assert.equal(resolveReplyQuote(fallback, []), null);
  assert.equal(resolveReplyQuote(msg('x', me, '2026-12-07T09:00:00'), []), null);
});

test('pickPayableQuote (D-1635): accepted quote with unpaid balance shows Pay for the remaining balance', () => {
  const quote = { id: 'q1', kind: 'helper', currency:'USD', status: 'accepted', totalCents: 18500, amountPaidCents: 0 };
  assert.deepEqual(
    pickPayableQuote({ quotes: [quote], isCustomer: true, unpaidPaymentRequest: null }),
    { quote, amountCents: 18500 },
  );
  const partial = { id: 'q2', kind: 'business',currency:'HTG', status: 'approved', totalCents: 20000, amountPaidCents: 5000 };
  assert.deepEqual(
    pickPayableQuote({ quotes: [partial], isCustomer: true, unpaidPaymentRequest: null }),
    { quote: partial, amountCents: 15000 },
  );
});

test('pickPayableQuote (D-1635): fully-paid, unaccepted, helper-role, and payment-request cases show no Pay', () => {
  const paid = { id: 'q1', kind: 'helper', currency:'USD', status: 'accepted', totalCents: 18500, amountPaidCents: 18500 };
  assert.equal(pickPayableQuote({ quotes: [paid], isCustomer: true, unpaidPaymentRequest: null }), null);
  const sent = { id: 'q2', kind: 'helper', currency:'USD', status: 'sent', totalCents: 18500, amountPaidCents: 0 };
  assert.equal(pickPayableQuote({ quotes: [sent], isCustomer: true, unpaidPaymentRequest: null }), null);
  const accepted = { id: 'q3', kind: 'helper', currency:'USD', status: 'accepted', totalCents: 18500, amountPaidCents: 0 };
  assert.equal(pickPayableQuote({ quotes: [accepted], isCustomer: false, unpaidPaymentRequest: null }), null);
  assert.equal(pickPayableQuote({ quotes: [], isCustomer: true, unpaidPaymentRequest: null }), null);
});

test('pickPayableQuote (D-1635): unpaid payment request wins precedence over an accepted quote', () => {
  const accepted = { id: 'q1', kind: 'helper', currency:'USD', status: 'accepted', totalCents: 18500, amountPaidCents: 0 };
  assert.equal(
    pickPayableQuote({
      quotes: [accepted],
      isCustomer: true,
      unpaidPaymentRequest: { id: 'pr1', amountCents: 5000 },
    }),
    null,
  );
});

test('pickPayableQuote (D-1635): first accepted quote with a balance wins', () => {
  const paidFirst = { id: 'q1', kind: 'helper', currency:'USD', status: 'accepted', totalCents: 10000, amountPaidCents: 10000 };
  const withBalance = { id: 'q2', kind: 'helper', currency:'USD', status: 'accepted', totalCents: 18500, amountPaidCents: 0 };
  assert.deepEqual(
    pickPayableQuote({ quotes: [paidFirst, withBalance], isCustomer: true, unpaidPaymentRequest: null }),
    { quote: withBalance, amountCents: 18500 },
  );
});

test('unknown historical quote currency must never expose a USD payment shortcut',()=> {
 const quote={id:'legacy',kind:'business',status:'approved',totalCents:100};
 assert.equal(pickPayableQuote({quotes:[quote],isCustomer:true}),null);
});

test('resolveVerifiedCounterpart (D-1636): trust endpoint wins, chat fallback otherwise', () => {
  assert.equal(resolveVerifiedCounterpart({ otherVerified: true }, false), true);
  assert.equal(resolveVerifiedCounterpart({ otherVerified: false }, true), false);
  assert.equal(resolveVerifiedCounterpart(null, true), true);
  assert.equal(resolveVerifiedCounterpart(null, false), false);
  assert.equal(resolveVerifiedCounterpart(undefined, undefined), false);
});


test('D-2409 chronological truth: newest-first pages render oldest-to-newest', () => {
  const page = [
    msg('m3', them, '2026-12-07T09:02:00'),
    msg('m1', them, '2026-12-07T09:00:00'),
    msg('m2', me, '2026-12-07T09:01:00'),
  ];
  assert.deepEqual(sortMessagesChronologically(page).map((item) => item.id), ['m1', 'm2', 'm3']);
  const blocks = buildThreadBlocks(page, { viewerId: me, now: new Date('2026-12-07T12:00:00') });
  assert.deepEqual(blocks.flatMap((block) => block.messages || []).map((item) => item.id), ['m1', 'm2', 'm3']);
  assert.deepEqual(threadDateOptions([
    msg('b', them, '2026-12-07T09:00:00'),
    msg('a', them, '2026-12-06T09:00:00'),
  ]).map((option) => option.dayKey), ['2026-12-06', '2026-12-07']);
});
