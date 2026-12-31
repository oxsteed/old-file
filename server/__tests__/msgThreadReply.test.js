'use strict';

jest.mock('../services/notificationService', () => ({
  sendNotification: jest.fn().mockResolvedValue(undefined),
}));

const express = require('express');
const request = require('supertest');
const { mockQuery, resetMocks } = require('./setup');
const messageController = require('../controllers/messageController');
const socketService = require('../services/socketService');

socketService.broadcastToUser = jest.fn();
socketService.broadcastToConversation = jest.fn();

function buildApp() {
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    req.user = { id: 'customer-1', first_name: 'Customer', last_name: 'One' };
    next();
  });
  app.post('/api/messages/conversations/:conversationId', messageController.sendMessage);
  app.get('/api/messages/conversations/:conversationId', messageController.getMessages);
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
  status: 'active',
  archived_at: null,
};

const convRow = { ...conversation };

const replyTarget = {
  id: '11111111-1111-4111-8111-111111111111',
  content: 'Saturday at 9 works for me.',
  sender_id: 'helper-1',
  sender_name: 'Helper One',
  created_at: '2026-12-07T09:00:00.000Z',
};

const createdReply = {
  id: '22222222-2222-4222-8222-222222222222',
  conversation_id: 'conv-1',
  sender_id: 'customer-1',
  content: 'Sounds good, see you then.',
  message_type: 'text',
  attachments: [],
  client_message_id: '33333333-3333-4333-8333-333333333333',
  reply_to_message_id: replyTarget.id,
  created_at: '2026-12-07T09:05:00.000Z',
};

beforeEach(() => {
  resetMocks();
  jest.clearAllMocks();
});

/** SQL-routed mock for the send flow. Note setup.js replaces withTransaction
 *  with an inline runner (no BEGIN/COMMIT), so the queries run linearly
 *  through pool.query. The block check contains "FROM conversations c" too,
 *  so it is matched before the conversation lookup. */
function installSendMocks({ target = replyTarget, created = createdReply } = {}) {
  mockQuery.mockImplementation(async (sql) => {
    const text = String(sql);
    if (/user_blocks/.test(text)) return { rows: [] }; // no blocks
    if (/FROM conversations c/.test(text)) return { rows: [conversation] };
    if (/FROM messages m/.test(text)) return { rows: target ? [target] : [] };
    if (/^INSERT INTO messages/.test(text)) return { rows: [created] };
    return { rows: [], rowCount: 0 };
  });
}

describe('sendMessage with reply_to_message_id (slice B item 15)', () => {
  test('stores the reply target and returns the inline quote', async () => {
    installSendMocks();

    const res = await request(buildApp())
      .post('/api/messages/conversations/conv-1')
      .send({
        content: 'Sounds good, see you then.',
        clientMessageId: createdReply.client_message_id,
        replyToMessageId: replyTarget.id,
      });

    expect(res.status).toBe(201);
    expect(res.body.reply_to_message_id).toBe(replyTarget.id);
    expect(res.body.reply_to).toEqual(expect.objectContaining({
      id: replyTarget.id,
      content: replyTarget.content,
      sender_name: 'Helper One',
    }));
    const insert = mockQuery.mock.calls.find(([sql]) => /^INSERT INTO messages/.test(sql.trim()));
    // Merged INSERT column order (slice C metadata + slice B reply):
    // [conversation, sender, content, type, attachments, metadata,
    //  client_message_id, reply_to_message_id].
    expect(insert[1][7]).toBe(replyTarget.id);
    const broadcast = socketService.broadcastToConversation.mock.calls
      .find(([room, event]) => room === 'conv-1' && event === 'message:new');
    expect(broadcast[2].message.reply_to).toEqual(expect.objectContaining({ id: replyTarget.id }));
  });

  test('rejects a reply to a message from another conversation', async () => {
    installSendMocks({ target: null });

    const res = await request(buildApp())
      .post('/api/messages/conversations/conv-1')
      .send({
        content: 'Reply to a stranger.',
        clientMessageId: createdReply.client_message_id,
        replyToMessageId: replyTarget.id,
      });

    expect(res.status).toBe(400);
    expect(res.body.code).toBe('validation_failed');
    expect(mockQuery.mock.calls.some(([sql]) => /^INSERT INTO messages/.test(sql.trim()))).toBe(false);
    expect(socketService.broadcastToConversation).not.toHaveBeenCalled();
  });

  test('rejects a non-UUID reply target before touching the database', async () => {
    installSendMocks();

    const res = await request(buildApp())
      .post('/api/messages/conversations/conv-1')
      .send({
        content: 'Bad reply target.',
        clientMessageId: createdReply.client_message_id,
        replyToMessageId: 'not-a-uuid',
      });

    expect(res.status).toBe(400);
    expect(res.body.code).toBe('validation_failed');
    expect(mockQuery.mock.calls.some(([sql]) => /FROM messages m/.test(sql))).toBe(false);
  });

  test('sends without a reply target exactly as before', async () => {
    installSendMocks();

    const plain = { ...createdReply, reply_to_message_id: null };
    mockQuery.mockImplementation(async (sql) => {
      const text = String(sql);
      if (/user_blocks/.test(text)) return { rows: [] };
      if (/FROM conversations c/.test(text)) return { rows: [conversation] };
      if (/^INSERT INTO messages/.test(text)) return { rows: [plain] };
      return { rows: [], rowCount: 0 };
    });

    const res = await request(buildApp())
      .post('/api/messages/conversations/conv-1')
      .send({ content: 'Plain message.', clientMessageId: createdReply.client_message_id });

    expect(res.status).toBe(201);
    expect(res.body.reply_to).toBeNull();
    const insert = mockQuery.mock.calls.find(([sql]) => /^INSERT INTO messages/.test(sql.trim()));
    expect(insert[1][7]).toBeNull();
    expect(insert[1][6]).toBe(createdReply.client_message_id);
  });
});

describe('getMessages reply join and first-unread flag (slice B items 12, 15)', () => {
  test('flags the first unread message and attaches the reply quote', async () => {
    const rows = [
      {
        id: 'msg-1', conversation_id: 'conv-1', sender_id: 'helper-1',
        content: 'Saturday at 9 works for me.', sender_name: 'Helper One',
        is_read: true, read_at: '2026-12-07T09:01:00.000Z', delivered_at: '2026-12-07T09:00:30.000Z',
        reply_to_message_id: null, reply_id: null, reply_content: null,
        reply_sender_id: null, reply_sender_name: null, reply_created_at: null,
        starred_by_me: false, attachments: [],
        created_at: '2026-12-07T09:00:00.000Z',
      },
      {
        id: 'msg-2', conversation_id: 'conv-1', sender_id: 'helper-1',
        content: 'Bring the gate code too.', sender_name: 'Helper One',
        is_read: false, read_at: null, delivered_at: '2026-12-07T09:02:00.000Z',
        reply_to_message_id: null, reply_id: null, reply_content: null,
        reply_sender_id: null, reply_sender_name: null, reply_created_at: null,
        starred_by_me: true, attachments: [],
        created_at: '2026-12-07T09:02:00.000Z',
      },
      {
        id: 'msg-3', conversation_id: 'conv-1', sender_id: 'customer-1',
        content: 'Sounds good.', sender_name: 'Customer One',
        is_read: false, read_at: null, delivered_at: null,
        reply_to_message_id: 'msg-1', reply_id: 'msg-1',
        reply_content: 'Saturday at 9 works for me.', reply_sender_id: 'helper-1',
        reply_sender_name: 'Helper One', reply_created_at: '2026-12-07T09:00:00.000Z',
        starred_by_me: false, attachments: [],
        created_at: '2026-12-07T09:05:00.000Z',
      },
    ];
    mockQuery
      .mockResolvedValueOnce({ rows: [convRow] }) // access
      .mockResolvedValueOnce({ rows: [] }) // no due scheduled messages (slice C)
      .mockResolvedValueOnce({ rows: [{ id: 'msg-2' }] }) // first unread
      .mockResolvedValueOnce({ rows }) // materialize the page before acknowledging
      .mockResolvedValueOnce({ rows: [] }); // exact delivered_at stamp

    const res = await request(buildApp()).get('/api/messages/conversations/conv-1');

    expect(res.status).toBe(200);
    expect(res.body).toHaveLength(3);
    expect(res.body[0].is_first_unread).toBe(false);
    expect(res.body[1].is_first_unread).toBe(true);
    expect(res.body[2].is_first_unread).toBe(false);
    expect(res.body[1].starred_by_me).toBe(true);
    expect(res.body[2].reply_to).toEqual({
      id: 'msg-1',
      content: 'Saturday at 9 works for me.',
      sender_id: 'helper-1',
      sender_name: 'Helper One',
      created_at: '2026-12-07T09:00:00.000Z',
    });
    // Delivered is stamped for inbound messages on every fetch (D-1465).
    const delivered = mockQuery.mock.calls.find(([sql]) => /SET delivered_at\s*=\s*NOW\(\)/.test(sql));
    expect(delivered).toBeDefined();
    expect(delivered[0]).toContain('id=ANY($3::uuid[])');
    expect(delivered[1]).toEqual(['conv-1', 'customer-1', ['msg-1','msg-2','msg-3']]);
    // The reply join and star flag travel in the main select.
    const select = mockQuery.mock.calls.find(([sql]) => /FROM messages m/.test(sql));
    expect(select[0]).toMatch(/reply_to_message_id/);
    expect(select[0]).toMatch(/starred_by_me/);
    expect(select[1]).toEqual(['conv-1', 'customer-1', 50, 0]);
  });

  test('marks a reply to a deleted message as deleted instead of leaking text', async () => {
    const rows = [{
      id: 'msg-3', conversation_id: 'conv-1', sender_id: 'customer-1',
      content: 'Sounds good.', sender_name: 'Customer One',
      is_read: false, read_at: null, delivered_at: null,
      reply_to_message_id: 'msg-1', reply_id: null, reply_content: null,
      reply_sender_id: null, reply_sender_name: null, reply_created_at: null,
      starred_by_me: false, attachments: [],
      created_at: '2026-12-07T09:05:00.000Z',
    }];
    mockQuery
      .mockResolvedValueOnce({ rows: [convRow] })
      .mockResolvedValueOnce({ rows: [] }) // no due scheduled messages (slice C)
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows })
      .mockResolvedValueOnce({ rows: [] });

    const res = await request(buildApp()).get('/api/messages/conversations/conv-1');

    expect(res.status).toBe(200);
    expect(res.body[0].reply_to).toEqual({ id: 'msg-1', deleted: true });
  });
});
