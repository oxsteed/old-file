import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyIncomingConversationUpdate,
  countNeedsReply,
  countVisibleUnread,
  groupListConversations,
  isBookingConversation,
  isGuestLead,
  isNeedsReply,
  matchesListFilter,
  relativeGroupKey,
  resolveBookingStatus,
  rowHasUnread,
  rowUnreadCount,
} from '../src/components/messaging/messengerShellState.js';

// Slice A (items 1-10): conversation list and triage helpers.

const NOW = new Date(2026, 11, 7, 12, 0, 0); // local noon, Dec 7 2026
const DAY = 24 * 60 * 60 * 1000;
const at = (ms) => new Date(NOW.getTime() + ms).toISOString();

function conv(overrides = {}) {
  return {
    id: 'conv-1',
    last_message_at: at(0),
    created_at: at(-DAY),
    unread_count: 0,
    last_message_sender_id: null,
    job_id: null,
    booking_status: null,
    is_pinned: false,
    is_muted: false,
    ...overrides,
  };
}

test('relative groups use local day boundaries', () => {
  assert.equal(relativeGroupKey(at(0), NOW), 'today');
  assert.equal(relativeGroupKey(at(-26 * 60 * 60 * 1000), NOW), 'yesterday');
  assert.equal(relativeGroupKey(at(-3 * DAY), NOW), 'thisWeek');
  assert.equal(relativeGroupKey(at(-6 * DAY), NOW), 'thisWeek');
  assert.equal(relativeGroupKey(at(-8 * DAY), NOW), 'older');
  assert.equal(relativeGroupKey(null, NOW), 'older');
});

test('grouped list puts pinned first and never duplicates', () => {
  const sections = groupListConversations([
    conv({ id: 'a', last_message_at: at(0) }),
    conv({ id: 'b', last_message_at: at(0), is_pinned: true }),
    conv({ id: 'c', last_message_at: at(-8 * DAY) }),
  ], { now: NOW });
  assert.deepEqual(sections.map((s) => s.key), ['pinned', 'today', 'older']);
  assert.deepEqual(sections[0].items.map((c) => c.id), ['b']);
  assert.deepEqual(sections[1].items.map((c) => c.id), ['a']);
  assert.deepEqual(sections[2].items.map((c) => c.id), ['c']);
});

// Slice H verification: every date group renders in order when populated.
test('grouped list renders today, yesterday, this week, and older sections', () => {
  const sections = groupListConversations([
    conv({ id: 'today', last_message_at: at(0) }),
    conv({ id: 'yesterday', last_message_at: at(-26 * 60 * 60 * 1000) }),
    conv({ id: 'week', last_message_at: at(-3 * DAY) }),
    conv({ id: 'older', last_message_at: at(-8 * DAY) }),
  ], { now: NOW });
  assert.deepEqual(sections.map((s) => s.key), ['today', 'yesterday', 'thisWeek', 'older']);
  assert.deepEqual(sections.map((s) => s.items[0].id), ['today', 'yesterday', 'week', 'older']);
});

test('grouped list omits empty groups', () => {
  const sections = groupListConversations([conv({ id: 'a', last_message_at: at(0) })], { now: NOW });
  assert.deepEqual(sections.map((s) => s.key), ['today']);
  assert.deepEqual(groupListConversations([]), []);
});

test('needs-reply trusts the server flag when present', () => {
  assert.equal(isNeedsReply(conv({ needs_reply: true }), 'me'), true);
  assert.equal(isNeedsReply(conv({ needs_reply: false, unread_count: 3, last_message_sender_id: 'them' }), 'me'), false);
});

test('needs-reply falls back to unread plus inbound last message', () => {
  assert.equal(isNeedsReply(conv({ unread_count: 2, last_message_sender_id: 'them' }), 'me'), true);
  assert.equal(isNeedsReply(conv({ unread_count: 2, last_message_sender_id: 'me' }), 'me'), false);
  assert.equal(isNeedsReply(conv({ unread_count: 0, last_message_sender_id: 'them' }), 'me'), false);
  assert.equal(isNeedsReply(conv({ unread_count: 2, last_message_sender_id: null }), 'me'), false);
});

test('needs-reply treats any unread guest message as needing a reply', () => {
  const guest = conv({ id: 'guest-abc', is_guest_inquiry: true, unread_count: 1, last_message_sender_id: null });
  assert.equal(isGuestLead(guest), true);
  assert.equal(isNeedsReply(guest, 'me'), true);
  assert.equal(isNeedsReply(conv({ id: 'guest-abc', unread_count: 0 }), 'me'), false);
});

test('bookings filter matches job-linked conversations', () => {
  assert.equal(isBookingConversation(conv({ job_id: 'job-1' })), true);
  assert.equal(isBookingConversation(conv({ booking_status: 'quoted', job_id: 'job-1' })), true);
  assert.equal(isBookingConversation(conv()), false);
  assert.equal(resolveBookingStatus(conv({ booking_status: 'scheduled' })), 'scheduled');
  assert.equal(resolveBookingStatus(conv({ booking_status: 'bogus' })), null);
  assert.equal(resolveBookingStatus(conv()), null);
});

// Slice H verification: the chip resolves every server booking status.
test('booking status chip resolves all four server statuses', () => {
  assert.equal(resolveBookingStatus(conv({ booking_status: 'quoted' })), 'quoted');
  assert.equal(resolveBookingStatus(conv({ booking_status: 'accepted' })), 'accepted');
  assert.equal(resolveBookingStatus(conv({ booking_status: 'scheduled' })), 'scheduled');
  assert.equal(resolveBookingStatus(conv({ booking_status: 'completed' })), 'completed');
  assert.equal(resolveBookingStatus(conv({ booking_status: 'pending' })), null);
  assert.equal(resolveBookingStatus(conv({ booking_status: '' })), null);
  assert.equal(resolveBookingStatus(conv({ booking_status: 3 })), null);
});

test('unread count prefers the stored count and falls back to socket-only', () => {
  assert.equal(rowUnreadCount(conv({ unread_count: 3 }), new Set()), 3);
  assert.equal(rowUnreadCount(conv({ unread_count: 0 }), new Set(['conv-1'])), 1);
  assert.equal(rowUnreadCount(conv({ unread_count: 0 }), new Set()), 0);
  assert.equal(rowHasUnread(conv({ unread_count: '2' }), new Set()), true);
  assert.equal(rowHasUnread(conv({ unread_count: 0 }), new Set()), false);
});

test('visible unread total excludes muted conversations', () => {
  const list = [
    conv({ id: 'a', unread_count: 2 }),
    conv({ id: 'b', unread_count: 1, is_muted: true }),
    conv({ id: 'c', unread_count: 0 }),
  ];
  assert.equal(countVisibleUnread(list, new Set()), 1);
  assert.equal(countVisibleUnread(list, new Set(['c'])), 2);
  assert.equal(countNeedsReply(list, 'me'), 0);
  const needing = [
    conv({ id: 'a', unread_count: 1, last_message_sender_id: 'them' }),
    conv({ id: 'b', unread_count: 1, last_message_sender_id: 'me' }),
  ];
  assert.equal(countNeedsReply(needing, 'me'), 1);
});

test('list filter predicate covers every toolbar filter', () => {
  const needsReply = conv({ unread_count: 1, last_message_sender_id: 'them' });
  const booked = conv({ job_id: 'job-1' });
  const guest = conv({ id: 'guest-9', is_guest_inquiry: true, unread_count: 1 });
  const plain = conv();
  const opts = { userId: 'me', newInbound: new Set() };
  assert.equal(matchesListFilter(needsReply, 'needs-reply', opts), true);
  assert.equal(matchesListFilter(plain, 'needs-reply', opts), false);
  assert.equal(matchesListFilter(booked, 'bookings', opts), true);
  assert.equal(matchesListFilter(plain, 'bookings', opts), false);
  assert.equal(matchesListFilter(guest, 'guests', opts), true);
  assert.equal(matchesListFilter(plain, 'guests', opts), false);
  assert.equal(matchesListFilter(plain, 'unread', opts), false);
  assert.equal(matchesListFilter(needsReply, 'unread', opts), true);
  assert.equal(matchesListFilter(plain, 'all', opts), true);
});

test('socket update bumps the unread count instead of a generic badge', () => {
  const list = [conv({ id: 'a', unread_count: 0, last_message_sender_id: 'me' })];
  const updated = applyIncomingConversationUpdate(list, 'a', {
    lastMessage: 'hello',
    lastMessageAt: at(0),
    lastMessageSenderId: 'them',
    viewerId: 'me',
    unreadDelta: 1,
  });
  assert.equal(updated[0].unread_count, 1);
  assert.equal(updated[0].needs_reply, true);
  assert.equal(updated[0].last_message, 'hello');
});

test('socket update does not bump the count for own or open-thread messages', () => {
  const list = [conv({ id: 'a', unread_count: 0, last_message_sender_id: 'them' })];
  const updated = applyIncomingConversationUpdate(list, 'a', {
    lastMessage: 'mine',
    lastMessageSenderId: 'me',
    viewerId: 'me',
    unreadDelta: 0,
  });
  assert.equal(updated[0].unread_count, 0);
  assert.equal(updated[0].needs_reply, false);
});

test('socket update marks guest rows as needing a reply when unread', () => {
  const list = [conv({ id: 'guest-1', is_guest_inquiry: true, unread_count: 0, last_message_sender_id: null })];
  const updated = applyIncomingConversationUpdate(list, 'guest-1', {
    lastMessage: 'hi',
    viewerId: 'me',
    unreadDelta: 1,
  });
  assert.equal(updated[0].unread_count, 1);
  assert.equal(updated[0].needs_reply, true);
});

test('socket update returns null for an unknown conversation', () => {
  assert.equal(applyIncomingConversationUpdate([conv()], 'missing', { unreadDelta: 1 }), null);
  assert.equal(applyIncomingConversationUpdate(null, 'a', {}), null);
});

test('Active Jobs excludes closed work without changing the all-bookings filter', () => {
  assert.equal(matchesListFilter({ job_id: 'job', booking_status: 'accepted' }, 'active-jobs'), true);
  assert.equal(matchesListFilter({ job_id: 'job', booking_status: 'completed' }, 'active-jobs'), false);
  assert.equal(matchesListFilter({ job_id: 'job', booking_status: 'completed' }, 'bookings'), true);
  assert.equal(matchesListFilter({}, 'active-jobs'), false);
});
