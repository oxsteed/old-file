'use strict';

// Slice J, item 97 (D-1546): GET /messages/conversations/:id accepts
// ?order=desc so the thread opens on the newest page and "Load earlier
// messages" loads genuinely earlier pages. The default stays ASC.

const express = require('express');
const request = require('supertest');
const { mockQuery, resetMocks } = require('./setup');
const messageController = require('../controllers/messageController');

function buildApp() {
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    req.user = { id: 'customer-1', first_name: 'Customer', last_name: 'One' };
    next();
  });
  app.get('/api/messages/conversations/:conversationId', messageController.getMessages);
  app.use((error, _req, res, _next) => {
    res.status(error.status || 500).json({ error: error.message, code: error.code });
  });
  return app;
}

function messageRow(id, createdAt) {
  return {
    id,
    conversation_id: 'conv-1',
    sender_id: 'helper-1',
    sender_name: 'Helper One',
    content: `message ${id}`,
    created_at: createdAt,
    attachments: null,
  };
}

beforeEach(() => resetMocks());

describe('getMessages order parameter', () => {
  test('defaults to oldest-first (ASC) for existing callers', async () => {
    mockQuery
      .mockResolvedValueOnce({ rows: [{ customer_id: 'customer-1', helper_id: 'helper-1', business_id: null, status: 'active', archived_at: null }] })
      .mockResolvedValueOnce({ rows: [messageRow('m1', '2026-12-07T08:00:00.000Z'), messageRow('m2', '2026-12-07T09:00:00.000Z')] });
    const res = await request(buildApp()).get('/api/messages/conversations/conv-1?limit=50&offset=0');
    expect(res.status).toBe(200);
    const sql = mockQuery.mock.calls[1][0];
    expect(sql).toMatch(/ORDER BY m\.created_at ASC/);
    expect(res.body.map((m) => m.id)).toEqual(['m1', 'm2']);
  });

  test('order=desc returns the newest page first', async () => {
    mockQuery
      .mockResolvedValueOnce({ rows: [{ customer_id: 'customer-1', helper_id: 'helper-1', business_id: null, status: 'active', archived_at: null }] })
      .mockResolvedValueOnce({ rows: [messageRow('m9', '2026-12-07T12:00:00.000Z'), messageRow('m8', '2026-12-07T11:00:00.000Z')] });
    const res = await request(buildApp()).get('/api/messages/conversations/conv-1?limit=50&offset=0&order=desc');
    expect(res.status).toBe(200);
    const sql = mockQuery.mock.calls[1][0];
    expect(sql).toMatch(/ORDER BY m\.created_at DESC/);
    expect(res.body.map((m) => m.id)).toEqual(['m9', 'm8']);
  });

  test('an unrecognized order value falls back to ASC', async () => {
    mockQuery
      .mockResolvedValueOnce({ rows: [{ customer_id: 'customer-1', helper_id: 'helper-1', business_id: null, status: 'active', archived_at: null }] })
      .mockResolvedValueOnce({ rows: [messageRow('m1', '2026-12-07T08:00:00.000Z')] });
    const res = await request(buildApp()).get('/api/messages/conversations/conv-1?order=newest');
    expect(res.status).toBe(200);
    expect(mockQuery.mock.calls[1][0]).toMatch(/ORDER BY m\.created_at ASC/);
  });

  test('order=desc pages do not overlap: offset page is strictly older', async () => {
    const app = buildApp();
    mockQuery
      .mockResolvedValueOnce({ rows: [{ customer_id: 'customer-1', helper_id: 'helper-1', business_id: null, status: 'active', archived_at: null }] })
      .mockResolvedValueOnce({ rows: [messageRow('m9', '2026-12-07T12:00:00.000Z')] });
    const first = await request(app).get('/api/messages/conversations/conv-1?limit=1&offset=0&order=desc');
    mockQuery
      .mockResolvedValueOnce({ rows: [{ customer_id: 'customer-1', helper_id: 'helper-1', business_id: null, status: 'active', archived_at: null }] })
      .mockResolvedValueOnce({ rows: [messageRow('m8', '2026-12-07T11:00:00.000Z')] });
    const second = await request(app).get('/api/messages/conversations/conv-1?limit=1&offset=1&order=desc');
    expect(first.body[0].id).toBe('m9');
    expect(second.body[0].id).toBe('m8');
    expect(new Date(second.body[0].created_at).getTime())
      .toBeLessThan(new Date(first.body[0].created_at).getTime());
  });
});
