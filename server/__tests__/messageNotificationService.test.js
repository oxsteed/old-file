'use strict';

jest.mock('../db', () => ({ query: jest.fn() }));

const db = require('../db');
const {
  enqueueMessageNotification,
  enqueueMessageNotifications,
  resolveConversationRecipients,
  enqueueConversationMessageNotifications,
} = require('../services/messageNotificationService');

beforeEach(() => {
  db.query.mockReset();
});

test('enqueues a durable notification with a bounded payload', async () => {
  await expect(enqueueMessageNotification({
    messageId: 'message-1',
    conversationId: 'conversation-1',
    recipientId: 'user-1',
    senderName: 'Customer',
    body: 'x'.repeat(400),
    actionUrl: '/messages/conversation-1',
  })).resolves.toBe(true);

  // Slice H (item 74): the enqueue first reads the per-conversation prefs
  // for the digest delay, so the INSERT is the second call and carries the
  // delay minutes ($5) plus the mute key ($6).
  expect(db.query).toHaveBeenCalledWith(
    expect.stringContaining('INSERT INTO message_notification_outbox'),
    [
      'message-1',
      'conversation-1',
      'user-1',
      expect.any(String),
      0,
      'conversation-1',
    ]
  );
  const payload = JSON.parse(db.query.mock.calls[1][1][3]);
  expect(payload.body).toHaveLength(280);
  expect(payload.actionUrl).toBe('/messages/conversation-1');
});

test('deduplicates recipients and never enqueues back to the sender', async () => {
  db.query.mockResolvedValue({ rows: [] });

  await enqueueMessageNotifications({
    messageId: 'message-2',
    conversationId: 'conversation-2',
    recipientIds: ['sender-1', 'recipient-1', 'recipient-1'],
    senderId: 'sender-1',
    senderName: 'Helper',
    body: 'Update',
  });

  // One recipient: one prefs SELECT for the digest delay, then the INSERT.
  expect(db.query).toHaveBeenCalledTimes(2);
  expect(db.query.mock.calls[1][1][2]).toBe('recipient-1');
});

test('resolves customer, helper, and active business representatives', async () => {
  db.query
    .mockResolvedValueOnce({ rows: [{ customer_id: 'customer-1', helper_id: 'helper-1', business_id: 7 }] })
    .mockResolvedValueOnce({ rows: [{ member_id: 'rep-1' }, { member_id: 'helper-1' }] });

  await expect(resolveConversationRecipients({
    conversationId: 'conversation-3',
    senderId: 'customer-1',
  })).resolves.toEqual({
    conversation: {
      customer_id: 'customer-1',
      helper_id: 'helper-1',
      business_id: 7,
    },
    recipientIds: ['helper-1', 'rep-1'],
  });
});

test('conversation enqueue uses the same resolved recipient set', async () => {
  db.query
    .mockResolvedValueOnce({ rows: [{ customer_id: 'customer-1', helper_id: 'helper-1', business_id: null }] })
    .mockResolvedValueOnce({ rows: [] });

  await enqueueConversationMessageNotifications({
    conversationId: 'conversation-4',
    messageId: 'message-4',
    senderId: 'helper-1',
    senderName: 'Helper',
    body: 'Done',
  });

  // Conversation lookup, then one prefs SELECT + one INSERT for customer-1.
  expect(db.query).toHaveBeenCalledTimes(3);
  expect(db.query.mock.calls[2][1][2]).toBe('customer-1');
});

test('muted recipients are skipped by the outbox insert (slice A, D-1457)', async () => {
  db.query.mockResolvedValue({ rows: [] });

  await enqueueMessageNotification({
    messageId: 'message-9',
    conversationId: 'conversation-9',
    recipientId: 'user-9',
    senderName: 'Helper',
    body: 'Hi',
  });

  // Prefs SELECT for the digest delay, then the INSERT with the mute guard.
  expect(db.query).toHaveBeenCalledTimes(2);
  const [sql, params] = db.query.mock.calls[1];
  expect(sql).toContain('INSERT INTO message_notification_outbox');
  expect(sql).toContain('NOT EXISTS');
  expect(sql).toContain('conversation_mutes');
  expect(params).toEqual(['message-9', 'conversation-9', 'user-9', expect.any(String), 0, 'conversation-9']);
});

test('business notifications exclude a former helper and require live message scope', async () => {
  db.query
    .mockResolvedValueOnce({ rows: [{ customer_id: 'customer', helper_id: 'former', business_id: 7 }] })
    .mockResolvedValueOnce({ rows: [{ member_id: 'owner' }] });
  const result = await resolveConversationRecipients({ conversationId: 'thread', senderId: 'customer' });
  expect(result.recipientIds).toEqual(['owner']);
  const [sql, args] = db.query.mock.calls.at(-1);
  expect(args).toEqual([7, 'thread']);
  for (const code of ['business.view', 'messages.view_all', 'messages.view_assigned', 'access_valid_until', 'expires_at']) {
    expect(sql).toContain(code);
  }
});
