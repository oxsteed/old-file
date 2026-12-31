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
  app.put('/api/messages/conversations/:conversationId/:messageId', messageController.editMessage);
  app.get('/api/messages/conversations/:conversationId/:messageId/edit-history', messageController.getEditHistory);
  app.use((error, _req, res, _next) => {
    res.status(error.status || 500).json({ error: error.message, code: error.code });
  });
  return app;
}

const convRow = { id: 'conv-1' };

const recentMessage = (overrides = {}) => ({
  id: 'msg-1',
  sender_id: 'customer-1',
  conversation_id: 'conv-1',
  deleted_at: null,
  created_at: new Date(Date.now() - 5 * 60 * 1000).toISOString(),
  content: 'hello',
  ...overrides,
});

beforeEach(() => {
  resetMocks();
  jest.clearAllMocks();
});

describe('editMessage archives history (slice B item 19)', () => {
  test('writes the previous content to message_edit_history before updating', async () => {
    const updated = { ...recentMessage(), content: 'hello edited', edited_at: new Date().toISOString() };
    // setup.js runs withTransaction inline (no BEGIN/COMMIT), so the calls
    // include initial lookup, current parent admission and policy checks,
    // fresh locked row, history insert and update.
    mockQuery
      .mockResolvedValueOnce({ rows: [recentMessage()] }) // message lookup
      .mockResolvedValueOnce({ rows: [] }) // no blocks
      .mockResolvedValueOnce({rows:[{customer_id:'customer-1',helper_id:'helper-1',status:'active'}]}) // current authorized parent
      .mockResolvedValueOnce({rows:[]}) // current block check
      .mockResolvedValueOnce({rows:[]}) // recipient check
      .mockResolvedValueOnce({rows:[recentMessage({content:'concurrent saved version'})]}) // locked actual prior version
      .mockResolvedValueOnce({ rows: [] }) // INSERT history
      .mockResolvedValueOnce({ rows: [updated] }); // UPDATE

    const res = await request(buildApp())
      .put('/api/messages/conversations/conv-1/msg-1')
      .send({ content: 'hello edited' });

    expect(res.status).toBe(200);
    expect(res.body.content).toBe('hello edited');
    const historyInsert = mockQuery.mock.calls.find(([sql]) => /INSERT INTO message_edit_history/.test(sql));
    expect(historyInsert).toBeDefined();
    expect(historyInsert[1]).toEqual(['msg-1', 'customer-1', 'concurrent saved version']);
    const update = mockQuery.mock.calls.find(([sql]) => /^UPDATE messages SET content/.test(sql.trim()));
    expect(update).toBeDefined();
    expect(update[1][0]).toBe('hello edited');
    // History is archived before the update runs.
    expect(mockQuery.mock.calls.indexOf(historyInsert)).toBeLessThan(mockQuery.mock.calls.indexOf(update));
  });

  test('a failed update publishes nothing', async () => {
    mockQuery
      .mockResolvedValueOnce({ rows: [recentMessage()] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({rows:[{customer_id:'customer-1',helper_id:'helper-1',status:'active'}]})
      .mockResolvedValueOnce({rows:[]})
      .mockResolvedValueOnce({rows:[]})
      .mockResolvedValueOnce({rows:[recentMessage()]})
      .mockResolvedValueOnce({ rows: [] }) // INSERT history
      .mockResolvedValueOnce({ rows: [] }); // UPDATE matches nothing

    const res = await request(buildApp())
      .put('/api/messages/conversations/conv-1/msg-1')
      .send({ content: 'hello edited' });

    expect(res.status).toBe(403);
    expect(res.body.code).toBe('edit_failed');
    // The edit never reaches the broadcast, so the other side never sees it.
    expect(socketService.broadcastToConversation).not.toHaveBeenCalled();
  });
});

describe('getEditHistory', () => {
  test('returns previous versions, newest first', async () => {
    const history = [
      { previous_content: 'hello edited once', edited_at: '2026-12-07T10:05:00.000Z' },
      { previous_content: 'hello', edited_at: '2026-12-07T10:02:00.000Z' },
    ];
    mockQuery
      .mockResolvedValueOnce({ rows: [convRow] }) // thread access
      .mockResolvedValueOnce({ rows: [{ ...recentMessage(), content: 'hello edited twice', edited_at: '2026-12-07T10:06:00.000Z' }] })
      .mockResolvedValueOnce({ rows: history });

    const res = await request(buildApp())
      .get('/api/messages/conversations/conv-1/msg-1/edit-history');

    expect(res.status).toBe(200);
    expect(res.body.messageId).toBe('msg-1');
    expect(res.body.currentContent).toBe('hello edited twice');
    expect(res.body.history).toEqual(history);
    const select = mockQuery.mock.calls.find(([sql]) => /FROM message_edit_history/.test(sql));
    expect(select[1]).toEqual(['msg-1']);
  });

  test('returns an empty history for a never-edited message', async () => {
    mockQuery
      .mockResolvedValueOnce({ rows: [convRow] })
      .mockResolvedValueOnce({ rows: [{ ...recentMessage(), edited_at: null }] })
      .mockResolvedValueOnce({ rows: [] });

    const res = await request(buildApp())
      .get('/api/messages/conversations/conv-1/msg-1/edit-history');

    expect(res.status).toBe(200);
    expect(res.body.history).toEqual([]);
  });

  test('returns 404 for a missing message', async () => {
    mockQuery
      .mockResolvedValueOnce({ rows: [convRow] })
      .mockResolvedValueOnce({ rows: [] });

    const res = await request(buildApp())
      .get('/api/messages/conversations/conv-1/msg-9/edit-history');

    expect(res.status).toBe(404);
  });

  test('returns 403 for a non-participant', async () => {
    mockQuery
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] });

    const res = await request(buildApp())
      .get('/api/messages/conversations/conv-1/msg-1/edit-history');

    expect(res.status).toBe(403);
    expect(res.body.code).toBe('access_denied');
  });
});
