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

// The merged getMessages runs several queries before the main SELECT
// (conversation lookup, first-unread, delivered_at stamp, due scheduled
// messages). Route by SQL content so the test does not depend on call
// order, and find the main SELECT the same way.
function mockGetMessages(messageRows) {
  mockQuery.mockImplementation(async (sql) => {
    if (/FROM conversations/.test(sql)) {
      return { rows: [{ customer_id: 'customer-1', helper_id: 'helper-1', business_id: null, status: 'active', archived_at: null }] };
    }
    if (/FROM messages m/.test(sql)) return { rows: messageRows };
    return { rows: [], rowCount: 0 };
  });
}

function mainSelectSql() {
  const call = mockQuery.mock.calls.find((args) => /FROM messages m/.test(args[0]));
  return call ? call[0] : '';
}

describe('getMessages order parameter', () => {
  test('defaults to oldest-first (ASC) for existing callers', async () => {
    mockGetMessages([messageRow('m1', '2026-12-07T08:00:00.000Z'), messageRow('m2', '2026-12-07T09:00:00.000Z')]);
    const res = await request(buildApp()).get('/api/messages/conversations/conv-1?limit=50&offset=0');
    expect(res.status).toBe(200);
    expect(mainSelectSql()).toMatch(/ORDER BY m\.created_at ASC/);
    expect(res.body.map((m) => m.id)).toEqual(['m1', 'm2']);
  });

  test('order=desc returns the newest page first', async () => {
    mockGetMessages([messageRow('m9', '2026-12-07T12:00:00.000Z'), messageRow('m8', '2026-12-07T11:00:00.000Z')]);
    const res = await request(buildApp()).get('/api/messages/conversations/conv-1?limit=50&offset=0&order=desc');
    expect(res.status).toBe(200);
    expect(mainSelectSql()).toMatch(/ORDER BY m\.created_at DESC/);
    expect(res.body.map((m) => m.id)).toEqual(['m9', 'm8']);
  });

  test('an unrecognized order value falls back to ASC', async () => {
    mockGetMessages([messageRow('m1', '2026-12-07T08:00:00.000Z')]);
    const res = await request(buildApp()).get('/api/messages/conversations/conv-1?order=newest');
    expect(res.status).toBe(200);
    expect(mainSelectSql()).toMatch(/ORDER BY m\.created_at ASC/);
  });

  test('order=desc pages do not overlap: offset page is strictly older', async () => {
    const app = buildApp();
    mockGetMessages([messageRow('m9', '2026-12-07T12:00:00.000Z')]);
    const first = await request(app).get('/api/messages/conversations/conv-1?limit=1&offset=0&order=desc');
    mockGetMessages([messageRow('m8', '2026-12-07T11:00:00.000Z')]);
    const second = await request(app).get('/api/messages/conversations/conv-1?limit=1&offset=1&order=desc');
    expect(first.body[0].id).toBe('m9');
    expect(second.body[0].id).toBe('m8');
    expect(new Date(second.body[0].created_at).getTime())
      .toBeLessThan(new Date(first.body[0].created_at).getTime());
  });
});

test('earlier history uses a conversation-scoped keyset anchor and acknowledges only returned message IDs', async () => {
  const id = '3c4981a0-2084-4da3-ad4b-370c1d705121';
  const returnedId='3c4981a0-2084-4da3-ad4b-370c1d705120';
  mockGetMessages([messageRow(returnedId, '2026-12-07T08:00:00.000Z')]);
  const res = await request(buildApp()).get(`/api/messages/conversations/conv-1?limit=50&order=desc&mark_read=true&beforeMessageId=${id}`);
  expect(res.status).toBe(200);
  const main = mockQuery.mock.calls.find(args => /FROM messages m/.test(args[0]));
  expect(main[0]).toContain('anchor.conversation_id = $1');
  expect(main[0]).toContain('(m.created_at, m.id) <');
  expect(main[1]).toEqual(['conv-1','customer-1',50,0,id]);
  const receipt = mockQuery.mock.calls.find(args=> /UPDATE messages\s+SET is_read/.test(args[0]));
  expect(receipt[0]).toContain('conversation_id=$1');
  expect(receipt[0]).toContain('id=ANY($3::uuid[])');
  expect(receipt[1]).toEqual(['conv-1','customer-1',[returnedId]]);
  expect(mockQuery.mock.calls.indexOf(receipt)).toBeGreaterThan(mockQuery.mock.calls.indexOf(main));
  const invalid = await request(buildApp()).get('/api/messages/conversations/conv-1?order=desc&beforeMessageId=bad');
  expect(invalid.status).toBe(400);
});
