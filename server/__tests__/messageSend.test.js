'use strict';

const express = require('express');
const request = require('supertest');
const { mockQuery, resetMocks } = require('./setup');

jest.mock('../services/notificationService', () => ({
  sendNotification: jest.fn().mockResolvedValue(undefined),
}));

const messageController = require('../controllers/messageController');
const socketService = require('../services/socketService');
socketService.broadcastToUser = jest.fn();

function buildApp() {
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    req.user = { id: 'customer-1', first_name: 'Customer', last_name: 'One' };
    next();
  });
  app.post('/api/messages/conversations/:conversationId', messageController.sendMessage);
  app.use((error, _req, res, _next) => {
    res.status(error.status || 500).json({ error: error.message, code: error.code });
  });
  return app;
}

const conversation = {
  customer_id: 'customer-1',
  helper_id: 'helper-1',
  business_id: null,
  job_id: 'job-1',
  business_name: null,
};

const message = {
  id: 'message-1',
  conversation_id: 'conversation-1',
  sender_id: 'customer-1',
  content: 'I need help.',
  client_message_id: '11111111-1111-4111-8111-111111111111',
  created_at: '2026-09-22T12:00:00.000Z',
};

beforeEach(() => {
  resetMocks();
  jest.clearAllMocks();
});

describe('direct message delivery', () => {
  test('persists a client message id and broadcasts a new message once', async () => {
    mockQuery
      .mockResolvedValueOnce({ rows: [conversation] })
      .mockResolvedValueOnce({ rows: [] }) // no blocks
      .mockResolvedValueOnce({ rows: [] }) // recipient active
      .mockResolvedValueOnce({ rows: [message] })
      .mockResolvedValueOnce({ rows: [] });

    const res = await request(buildApp())
      .post('/api/messages/conversations/conversation-1')
      .send({
        content: 'I need help.',
        clientMessageId: message.client_message_id,
      });

    expect(res.status).toBe(201);
    expect(res.body).toEqual(expect.objectContaining({ id: message.id }));
    expect(mockQuery.mock.calls[3][0]).toContain('client_message_id');
    expect(mockQuery.mock.calls[3][1]).toContain(message.client_message_id);
    expect(socketService.broadcastToConversation).toHaveBeenCalledTimes(1);
  });

  test('refreshes the business inbox when a customer message belongs to a business', async () => {
    const businessConversation = {
      ...conversation,
      business_id: 17,
      business_name: 'OxSteed Services',
    };
    mockQuery
      .mockResolvedValueOnce({ rows: [businessConversation] })
      .mockResolvedValueOnce({ rows: [] }) // no blocks
      .mockResolvedValueOnce({ rows: [] }) // recipient active
      .mockResolvedValueOnce({ rows: [message] })
      .mockResolvedValueOnce({ rows: [] });

    const res = await request(buildApp())
      .post('/api/messages/conversations/conversation-1')
      .send({
        content: 'I need help.',
        clientMessageId: message.client_message_id,
      });

    expect(res.status).toBe(201);
    expect(socketService.broadcastToBusinessInbox).toHaveBeenCalledWith(
      17,
      'business_inbox:message',
      expect.objectContaining({
        business_id: 17,
        conversation_id: 'conversation-1',
        message_id: message.id,
      }),
    );
  });

  test('replays the original message without updating or broadcasting twice', async () => {
    mockQuery
      .mockResolvedValueOnce({ rows: [conversation] })
      .mockResolvedValueOnce({ rows: [] }) // no blocks
      .mockResolvedValueOnce({ rows: [] }) // recipient active
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [message] });

    const res = await request(buildApp())
      .post('/api/messages/conversations/conversation-1')
      .set('Idempotency-Key', message.client_message_id)
      .send({ content: 'I need help.' });

    expect(res.status).toBe(200);
    expect(res.body).toEqual(expect.objectContaining({ id: message.id }));
    expect(mockQuery).toHaveBeenCalledTimes(5);
    expect(mockQuery.mock.calls.some(([sql]) => /UPDATE conversations/.test(sql))).toBe(false);
    expect(socketService.broadcastToConversation).not.toHaveBeenCalled();
  });

  test('rejects a malformed client message id before touching the database', async () => {
    const res = await request(buildApp())
      .post('/api/messages/conversations/conversation-1')
      .send({ content: 'I need help.', clientMessageId: 'retry-1' });

    expect(res.status).toBe(400);
    expect(res.body.code).toBe('validation_failed');
    expect(mockQuery).not.toHaveBeenCalled();
  });

  test('returns blocked_by_user when a block exists between the participants', async () => {
    mockQuery
      .mockResolvedValueOnce({ rows: [conversation] })
      .mockResolvedValueOnce({ rows: [{ blocked: 1 }] }); // block check fires

    const res = await request(buildApp())
      .post('/api/messages/conversations/conversation-1')
      .send({ content: 'I need help.' });

    expect(res.status).toBe(403);
    expect(res.body.code).toBe('blocked_by_user');
    // The block check covers business reps too
    expect(mockQuery.mock.calls[1][0]).toContain('business_members');
  });

  test('rejects the send when the counterpart account is deleted', async () => {
    mockQuery
      .mockResolvedValueOnce({ rows: [conversation] })
      .mockResolvedValueOnce({ rows: [] }) // no blocks
      .mockResolvedValueOnce({ rows: [{ deleted: 1 }] }); // counterpart deleted

    const res = await request(buildApp())
      .post('/api/messages/conversations/conversation-1')
      .send({ content: 'I need help.' });

    expect(res.status).toBe(410);
    expect(res.body.code).toBe('recipient_inactive');
  });

  // Dec 1 audit batch (C4, D-1156): the counterpart check tests only
  // soft-deletion. Suspension, restriction and ban are reversible and
  // messages persist, so they must not refuse the send.
  test('counterpart check tests only deletion, not suspension or restriction', async () => {
    mockQuery
      .mockResolvedValueOnce({ rows: [conversation] })
      .mockResolvedValueOnce({ rows: [] }) // no blocks
      .mockResolvedValueOnce({ rows: [] }) // counterpart not deleted
      .mockResolvedValueOnce({ rows: [message] })
      .mockResolvedValueOnce({ rows: [] });

    const res = await request(buildApp())
      .post('/api/messages/conversations/conversation-1')
      .send({ content: 'I need help.' });

    expect(res.status).toBe(201);
    const check = mockQuery.mock.calls.find(([sql]) => String(sql).includes('deleted_at IS NOT NULL'));
    expect(check).toBeDefined();
    expect(check[0]).not.toMatch(/is_suspended|is_restricted|is_banned|is_active/);
  });

  test('masks phone numbers in stored content and returns the warning', async () => {
    mockQuery
      .mockResolvedValueOnce({ rows: [conversation] })
      .mockResolvedValueOnce({ rows: [] }) // no blocks
      .mockResolvedValueOnce({ rows: [] }) // recipient active
      .mockResolvedValueOnce({ rows: [message] })
      .mockResolvedValueOnce({ rows: [] });

    const res = await request(buildApp())
      .post('/api/messages/conversations/conversation-1')
      .send({ content: 'Call me at +1 (555) 123-4567' });

    expect(res.status).toBe(201);
    expect(res.body.warnings).toContain('off_platform_contact');
    const storedContent = mockQuery.mock.calls[3][1][2];
    expect(storedContent).toBe('Call me at +· (···) ···-····');
    expect(/\d/.test(storedContent.replace('Call me at ', ''))).toBe(false);
  });

  test('leaves emails visible but still returns the warning', async () => {
    mockQuery
      .mockResolvedValueOnce({ rows: [conversation] })
      .mockResolvedValueOnce({ rows: [] }) // no blocks
      .mockResolvedValueOnce({ rows: [] }) // recipient active
      .mockResolvedValueOnce({ rows: [message] })
      .mockResolvedValueOnce({ rows: [] });

    const res = await request(buildApp())
      .post('/api/messages/conversations/conversation-1')
      .send({ content: 'Reach me at bob@example.com' });

    expect(res.status).toBe(201);
    expect(res.body.warnings).toContain('off_platform_contact');
    expect(mockQuery.mock.calls[3][1][2]).toContain('bob@example.com');
  });

  test('returns no warnings for ordinary messages', async () => {
    mockQuery
      .mockResolvedValueOnce({ rows: [conversation] })
      .mockResolvedValueOnce({ rows: [] }) // no blocks
      .mockResolvedValueOnce({ rows: [] }) // recipient active
      .mockResolvedValueOnce({ rows: [message] })
      .mockResolvedValueOnce({ rows: [] });

    const res = await request(buildApp())
      .post('/api/messages/conversations/conversation-1')
      .send({ content: 'I need help.' });

    expect(res.status).toBe(201);
    expect(res.body.warnings).toEqual([]);
  });
});

describe('blocked conversations refuse new messages (Dec 1 batch A8)', () => {
  test('a blocked thread cannot accept a new message', async () => {
    mockQuery.mockResolvedValueOnce({
      rows: [{ ...conversation, status: 'blocked', archived_at: null }],
    });

    const res = await request(buildApp())
      .post('/api/messages/conversations/conversation-1')
      .send({
        content: 'I need help.',
        clientMessageId: message.client_message_id,
      });

    expect(res.status).toBe(409);
    expect(res.body.code).toBe('conversation_blocked');
    // No message insert was attempted after the refusal.
    expect(mockQuery.mock.calls.filter(([sql]) => /INSERT INTO messages/.test(sql))).toHaveLength(0);
  });
});

test.each([{ sender_id: 'another' }, { content: 'Changed' }, { deleted_at: '2026-01-01' }])(
  'rejects mismatched personal retries before mirroring or notifying (%p)', async changes => {
    mockQuery.mockResolvedValueOnce({ rows: [conversation] })
      .mockResolvedValueOnce({ rows: [] }).mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] }).mockResolvedValueOnce({ rows: [{ ...message, ...changes }] });
    const res = await request(buildApp()).post('/api/messages/conversations/conversation-1')
      .send({ content: message.content, clientMessageId: message.client_message_id });
    expect(res.body.code).toBe('message_retry_mismatch');
    expect(socketService.broadcastToUser).not.toHaveBeenCalled();
  }
);

test('offline sender assertion refuses a replay after the browser account changes', async () => {
  const res = await request(buildApp()).post('/api/messages/conversations/conversation-1')
    .send({ content: 'Queued from another account', expectedSenderId: 'former-customer' });
  expect(res.status).toBe(409);
  expect(res.body.code).toBe('outbox_sender_changed');
  expect(mockQuery).not.toHaveBeenCalled();
});
