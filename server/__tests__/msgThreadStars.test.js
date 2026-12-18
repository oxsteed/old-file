'use strict';

const express = require('express');
const request = require('supertest');
const { mockQuery, resetMocks } = require('./setup');
const messageController = require('../controllers/messageController');
const socketService = require('../services/socketService');

socketService.broadcastToConversation = jest.fn();

function buildApp() {
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    req.user = { id: 'customer-1', first_name: 'Customer', last_name: 'One' };
    next();
  });
  app.post('/api/messages/conversations/:conversationId/:messageId/star', messageController.starMessage);
  app.delete('/api/messages/conversations/:conversationId/:messageId/star', messageController.unstarMessage);
  app.get('/api/messages/conversations/:conversationId/stars', messageController.listStarredMessages);
  app.use((error, _req, res, _next) => {
    res.status(error.status || 500).json({ error: error.message, code: error.code });
  });
  return app;
}

const convRow = { id: 'conv-1' };

beforeEach(() => {
  resetMocks();
  jest.clearAllMocks();
});

describe('starMessage / unstarMessage (slice B item 16)', () => {
  test('stars a message for the requesting user', async () => {
    mockQuery
      .mockResolvedValueOnce({ rows: [convRow] }) // thread access
      .mockResolvedValueOnce({ rows: [{ id: 'msg-1' }] }) // message exists
      .mockResolvedValueOnce({ rows: [] }); // insert star

    const res = await request(buildApp())
      .post('/api/messages/conversations/conv-1/msg-1/star');

    expect(res.status).toBe(201);
    expect(res.body).toEqual({ success: true, starred: true });
    const insert = mockQuery.mock.calls.find(([sql]) => /INSERT INTO message_stars/.test(sql));
    expect(insert).toBeDefined();
    expect(insert[1]).toEqual(['msg-1', 'customer-1']);
  });

  test('starring twice is idempotent', async () => {
    mockQuery
      .mockResolvedValueOnce({ rows: [convRow] })
      .mockResolvedValueOnce({ rows: [{ id: 'msg-1' }] })
      .mockResolvedValueOnce({ rows: [] });

    const res = await request(buildApp())
      .post('/api/messages/conversations/conv-1/msg-1/star');

    expect(res.status).toBe(201);
    const insert = mockQuery.mock.calls.find(([sql]) => /INSERT INTO message_stars/.test(sql));
    expect(insert[0]).toMatch(/ON CONFLICT \(message_id, user_id\) DO NOTHING/);
  });

  test('returns 404 for a missing or deleted message', async () => {
    mockQuery
      .mockResolvedValueOnce({ rows: [convRow] })
      .mockResolvedValueOnce({ rows: [] });

    const res = await request(buildApp())
      .post('/api/messages/conversations/conv-1/msg-9/star');

    expect(res.status).toBe(404);
    expect(mockQuery.mock.calls.some(([sql]) => /INSERT INTO message_stars/.test(sql))).toBe(false);
  });

  test('returns 403 for a non-participant', async () => {
    mockQuery
      .mockResolvedValueOnce({ rows: [] }) // no access
      .mockResolvedValueOnce({ rows: [] }); // crew fallback: no job

    const res = await request(buildApp())
      .post('/api/messages/conversations/conv-1/msg-1/star');

    expect(res.status).toBe(403);
    expect(res.body.code).toBe('access_denied');
  });

  test('unstars a message', async () => {
    mockQuery
      .mockResolvedValueOnce({ rows: [convRow] })
      .mockResolvedValueOnce({ rows: [] });

    const res = await request(buildApp())
      .delete('/api/messages/conversations/conv-1/msg-1/star');

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ success: true, starred: false });
    const del = mockQuery.mock.calls.find(([sql]) => /DELETE FROM message_stars/.test(sql));
    expect(del[1]).toEqual(['msg-1', 'customer-1']);
  });
});

describe('listStarredMessages', () => {
  test('returns only the viewer stars, newest first', async () => {
    const starred = [
      {
        id: 'msg-2', conversation_id: 'conv-1', sender_id: 'helper-1',
        content: 'second', sender_name: 'Helper One', starred_at: '2026-12-07T10:00:00.000Z',
        attachments: [],
      },
      {
        id: 'msg-1', conversation_id: 'conv-1', sender_id: 'helper-1',
        content: 'first', sender_name: 'Helper One', starred_at: '2026-12-06T10:00:00.000Z',
        attachments: [],
      },
    ];
    mockQuery
      .mockResolvedValueOnce({ rows: [convRow] })
      .mockResolvedValueOnce({ rows: starred });

    const res = await request(buildApp()).get('/api/messages/conversations/conv-1/stars');

    expect(res.status).toBe(200);
    expect(res.body.map((row) => row.id)).toEqual(['msg-2', 'msg-1']);
    expect(res.body[0].starred_by_me).toBe(true);
    const select = mockQuery.mock.calls.find(([sql]) => /FROM message_stars/.test(sql));
    expect(select[1]).toEqual(['customer-1', 'conv-1']);
    expect(select[0]).toMatch(/m\.deleted_at IS NULL/);
  });

  test('returns 403 for a non-participant', async () => {
    mockQuery
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] });

    const res = await request(buildApp()).get('/api/messages/conversations/conv-1/stars');

    expect(res.status).toBe(403);
  });
});

describe('listAllStarredMessages (messages shell Starred slot)', () => {
  test('returns only the viewer stars in threads they can still read', async () => {
    mockQuery.mockResolvedValueOnce({
      rows: [{ id: 'msg-9', conversation_id: 'conv-1', content: 'hi', sender_name: 'A B' }],
    });
    const app = express();
    app.use(express.json());
    app.use((req, _res, next) => { req.user = { id: 'customer-1' }; next(); });
    app.get('/api/messages/stars', messageController.listAllStarredMessages);
    const res = await request(app).get('/api/messages/stars');
    expect(res.status).toBe(200);
    expect(res.body[0]).toMatchObject({ id: 'msg-9', starred_by_me: true });
    const [sql, params] = mockQuery.mock.calls[0];
    expect(sql).toMatch(/s\.user_id = \$1/);
    expect(sql).toMatch(/c\.customer_id = \$1/);
    expect(params).toEqual(['customer-1']);
  });
});
