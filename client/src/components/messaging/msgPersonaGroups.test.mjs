import test from 'node:test';
import assert from 'node:assert/strict';
import {
  groupPersonaConversations,
  personaGroupKey,
} from './messengerShellState.js';
import {
  resolveInboxPersona,
  resolveThreadPersona,
} from '../../utils/inboxRole.js';

const USER_ID = 'user-1';

function conv(overrides = {}) {
  return {
    id: `conv-${Math.random().toString(36).slice(2)}`,
    customer_id: USER_ID,
    helper_id: 'helper-1',
    last_message_at: '2026-12-08T10:00:00Z',
    created_at: '2026-12-08T09:00:00Z',
    ...overrides,
  };
}

test('customer persona: a reply owed is Needs you whatever the job state', () => {
  const row = conv({ booking_status: 'completed', needs_reply: true });
  assert.equal(personaGroupKey(row, 'customer', { userId: USER_ID }), 'needsYou');
});

test('customer persona: completed work is Past jobs, the rest is Active jobs', () => {
  assert.equal(
    personaGroupKey(conv({ booking_status: 'completed' }), 'customer', { userId: USER_ID }),
    'pastJobs',
  );
  assert.equal(
    personaGroupKey(conv({ booking_status: 'scheduled' }), 'customer', { userId: USER_ID }),
    'activeJobs',
  );
  // The common real case: a chat with no job linked at all is active, not past.
  assert.equal(
    personaGroupKey(conv({}), 'customer', { userId: USER_ID }),
    'activeJobs',
  );
});

test('helper persona: fresh inbound with no booking is a New lead', () => {
  const row = conv({ needs_reply: true, last_message_sender_id: 'helper-1' });
  assert.equal(personaGroupKey(row, 'helper', { userId: USER_ID }), 'newLeads');
});

test('helper persona: quoted, accepted and completed map to the pipeline', () => {
  assert.equal(
    personaGroupKey(conv({ needs_reply: true, booking_status: 'quoted' }), 'helper', { userId: USER_ID }),
    'needsReply',
  );
  assert.equal(
    personaGroupKey(conv({ booking_status: 'accepted' }), 'helper', { userId: USER_ID }),
    'scheduled',
  );
  assert.equal(
    personaGroupKey(conv({ booking_status: 'scheduled' }), 'helper', { userId: USER_ID }),
    'scheduled',
  );
  assert.equal(
    personaGroupKey(conv({ booking_status: 'completed' }), 'helper', { userId: USER_ID }),
    'waitingPayment',
  );
  assert.equal(
    personaGroupKey(conv({ booking_status: 'quoted' }), 'helper', { userId: USER_ID }),
    'needsReply',
  );
});

test('helper persona: a read guest sits in Needs reply, an unread guest is a New lead', () => {
  const read = conv({ id: 'guest-1', is_guest_inquiry: true, unread_count: 0 });
  const unread = conv({ id: 'guest-2', is_guest_inquiry: true, unread_count: 1 });
  assert.equal(personaGroupKey(read, 'helper', { userId: USER_ID }), 'needsReply');
  assert.equal(personaGroupKey(unread, 'helper', { userId: USER_ID }), 'newLeads');
});

test('helper persona: dormant threads fall through to Older', () => {
  assert.equal(
    personaGroupKey(conv({}), 'helper', { userId: USER_ID }),
    'older',
  );
});

test('business persona: resolved first, then unread is New, the rest Active', () => {
  assert.equal(
    personaGroupKey(conv({ status: 'resolved' }), 'business', { userId: USER_ID }),
    'resolved',
  );
  assert.equal(
    personaGroupKey(conv({ status: 'active', unread_count: 2 }), 'business', { userId: USER_ID }),
    'new',
  );
  assert.equal(
    personaGroupKey(conv({ status: 'active', unread_count: 0 }), 'business', { userId: USER_ID }),
    'active',
  );
});

test('groupPersonaConversations orders persona sections and keeps pinned first', () => {
  const pinned = conv({ is_pinned: true, booking_status: 'completed' });
  const past = conv({ booking_status: 'completed' });
  const active = conv({ booking_status: 'scheduled' });
  const needy = conv({ needs_reply: true });
  const sections = groupPersonaConversations([past, active, needy, pinned], 'customer', { userId: USER_ID });
  assert.deepEqual(sections.map((s) => s.key), ['pinned', 'needsYou', 'activeJobs', 'pastJobs']);
  assert.equal(sections[0].items[0], pinned);
  assert.equal(sections[1].items[0], needy);
});

test('groupPersonaConversations omits empty groups', () => {
  const sections = groupPersonaConversations([conv({ booking_status: 'scheduled' })], 'customer', { userId: USER_ID });
  assert.deepEqual(sections.map((s) => s.key), ['activeJobs']);
});

test('resolveInboxPersona follows the workspace mode', () => {
  assert.equal(resolveInboxPersona({ businessId: 7 }), 'business');
  assert.equal(resolveInboxPersona({ helperRoute: true }), 'helper');
  assert.equal(resolveInboxPersona({ showHelperInbox: true, sideFilter: 'all' }), 'helper');
  assert.equal(resolveInboxPersona({ showHelperInbox: true, sideFilter: 'customer' }), 'customer');
  assert.equal(resolveInboxPersona({ showHelperInbox: false, sideFilter: 'all' }), 'customer');
  assert.equal(resolveInboxPersona({ sideFilter: 'helper' }), 'helper');
});

test('resolveThreadPersona is per-conversation, guest first', () => {
  assert.equal(
    resolveThreadPersona({ userId: USER_ID, conv: { id: 'guest-9' } }),
    'guest',
  );
  assert.equal(
    resolveThreadPersona({ userId: USER_ID, conv: { business_id: 3 } }),
    'business',
  );
  assert.equal(
    resolveThreadPersona({ userId: USER_ID, conv: conv({}) }),
    'customer',
  );
  assert.equal(
    resolveThreadPersona({ userId: USER_ID, conv: conv({ customer_id: 'someone-else', helper_id: USER_ID }) }),
    'helper',
  );
});
