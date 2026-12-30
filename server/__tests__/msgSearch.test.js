'use strict';

// Slice G (items 61-70): global message search, filtered conversation
// search, saved searches, and the extended in-thread search filters.
// Mocked-DB suite (no real database); the DB suite is msgSearch.db.test.js.
const express = require('express');
const request = require('supertest');
const { mockQuery, resetMocks } = require('./setup');

jest.mock('../services/notificationService', () => ({
  sendNotification: jest.fn().mockResolvedValue(undefined),
}));

const searchController = require('../controllers/messageSearchController');
const messageController = require('../controllers/messageController');
const socketService = require('../services/socketService');
socketService.broadcastToUser = jest.fn();

const USER = { id: '11111111-1111-4111-8111-111111111111' };

function buildSearchApp() {
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => { req.user = USER; next(); });
  app.get('/api/messages/search', searchController.searchAllMessages);
  app.post('/api/messages/search', searchController.searchAllMessages);
  app.get('/api/messages/search/conversations', searchController.searchConversations);
  app.post('/api/messages/search/conversations', searchController.searchConversations);
  app.get('/api/messages/saved-searches', searchController.listSavedSearches);
  app.post('/api/messages/saved-searches', searchController.createSavedSearch);
  app.delete('/api/messages/saved-searches/:id', searchController.deleteSavedSearch);
  app.use((error, _req, res, _next) => {
    res.status(error.status || 500).json({ error: error.message, code: error.code });
  });
  return app;
}

function buildThreadSearchApp() {
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => { req.user = { id: 'customer-1' }; next(); });
  app.get('/api/messages/conversations/:conversationId/search', messageController.searchMessages);
  app.post('/api/messages/conversations/:conversationId/search', messageController.searchMessages);
  app.use((error, _req, res, _next) => {
    res.status(error.status || 500).json({ error: error.message, code: error.code });
  });
  return app;
}

beforeEach(() => {
  resetMocks();
  jest.clearAllMocks();
});

describe('parseMessageSearchFilters', () => {
  test('rejects an invalid sender and invalid dates', () => {
    expect(searchController.parseMessageSearchFilters({ sender: 'nobody' }).error).toBe('Invalid sender filter');
    expect(searchController.parseMessageSearchFilters({ date_from: '12/01/2026' }).error).toMatch(/Invalid date/);
    expect(searchController.parseMessageSearchFilters({ date_from: '2026-12-07', date_to: '2026-12-01' }).error).toMatch(/date_from/);
  });

  test('applies defaults and keeps valid filters', () => {
    const { filters, error } = searchController.parseMessageSearchFilters({
      q: '  sink  ', sender: 'me', has_attachment: 'true', limit: '99',
    });
    expect(error).toBeUndefined();
    expect(filters.q).toBe('sink');
    expect(filters.sender).toBe('me');
    expect(filters.hasAttachment).toBe(true);
    expect(filters.limit).toBe(50);
  });
});

describe('GET /api/messages/search (item 66, filters item 63)', () => {
  const messageRow = {
    id: 'm-1', conversation_id: 'c-1', sender_id: 'helper-1', content: 'Fix the leaking sink',
    message_type: 'text', created_at: '2026-12-06T10:00:00.000Z', attachments: [],
    sender_name: 'Helper One', has_attachment: false,
    other_user_name: 'Helper One', job_title: 'Fix sink', _total_count: '1',
  };

  test('matches content by tsvector with an ILIKE fallback and returns totals', async () => {
    mockQuery.mockResolvedValueOnce({ rows: [messageRow] });
    const res = await request(buildSearchApp()).get('/api/messages/search?q=sink');
    expect(res.status).toBe(200);
    expect(res.body.total).toBe(1);
    expect(res.body.results).toHaveLength(1);
    expect(res.body.results[0].content).toBe('Fix the leaking sink');
    expect(res.body.hasMore).toBe(false);
    const [sql, params] = mockQuery.mock.calls[0];
    expect(sql).toContain('content_tsv @@ plainto_tsquery');
    expect(sql).toContain("content ILIKE $");
    expect(params).toContain('%sink%');
  });

  test('filters-only search (no term) still runs, with sender and attachment terms', async () => {
    mockQuery.mockResolvedValueOnce({ rows: [] });
    const res = await request(buildSearchApp())
      .get('/api/messages/search?sender=me&has_attachment=true&date_from=2026-12-01&date_to=2026-12-06');
    expect(res.status).toBe(200);
    const [sql] = mockQuery.mock.calls[0];
    expect(sql).toContain('m.sender_id = $');
    expect(sql).toContain('jsonb_array_length(m.attachments)');
    expect(sql).toContain("m.created_at >= $");
    expect(sql).toContain("INTERVAL '1 day'");
  });

  test('invalid date is a 400 and runs no query', async () => {
    const res = await request(buildSearchApp()).get('/api/messages/search?date_from=not-a-date');
    expect(res.status).toBe(400);
    expect(mockQuery).not.toHaveBeenCalled();
  });

  test('a non-participant sees no rows because the access clause scopes the query', async () => {
    mockQuery.mockResolvedValueOnce({ rows: [] });
    const res = await request(buildSearchApp()).get('/api/messages/search?q=sink');
    expect(res.status).toBe(200);
    expect(res.body.results).toEqual([]);
    const [sql] = mockQuery.mock.calls[0];
    expect(sql).toContain('c.customer_id = $1');
    expect(sql).toContain('business_members');
  });
});

describe('GET /api/messages/search/conversations (items 62, 63, 67, 68)', () => {
  const convRow = {
    id: 'c-1', job_id: 'j-1', customer_id: USER.id, helper_id: 'helper-1',
    business_id: null, status: 'active', archived_at: null,
    last_message_at: '2026-12-06T10:00:00.000Z', created_at: '2026-12-01T00:00:00.000Z',
    updated_at: '2026-12-06T10:00:00.000Z', other_user_name: 'Helper One',
    other_user_id: 'helper-1', job_title: 'Fix sink', last_message: 'Fix the leaking sink',
    last_message_sender_id: 'helper-1', helper_business_name: null,
    conversation_business_name: null, unread_count: '1', match_count: '2',
    has_files: true, has_unread_quote: true, has_unpaid_payment_request: false,
    _total_count: '1',
  };

  test('returns match counts and the has-files / needs-attention flags', async () => {
    mockQuery.mockResolvedValueOnce({ rows: [convRow] });
    const res = await request(buildSearchApp())
      .get('/api/messages/search/conversations?q=sink&has_files=true&needs_attention=true');
    expect(res.status).toBe(200);
    expect(res.body.total).toBe(1);
    const row = res.body.conversations[0];
    expect(row.match_count).toBe('2');
    expect(row.has_files).toBe(true);
    expect(row.has_unread_quote).toBe(true);
    expect(row.has_unpaid_payment_request).toBe(false);
    const [sql] = mockQuery.mock.calls[0];
    expect(sql).toContain('helper_quotes');
    expect(sql).toContain('chat_payment_requests');
    expect(sql).toContain("cpr.status = 'open'");
  });

  test('invalid sender is a 400', async () => {
    const res = await request(buildSearchApp())
      .get('/api/messages/search/conversations?sender=everyone');
    expect(res.status).toBe(400);
    expect(mockQuery).not.toHaveBeenCalled();
  });
});

describe('saved searches (item 65)', () => {
  test('lists the caller’s saved searches', async () => {
    mockQuery.mockResolvedValueOnce({ rows: [{ id: 's-1', name: 'Unpaid', query: 'invoice', filters: {}, created_at: '2026-12-06T00:00:00.000Z' }] });
    const res = await request(buildSearchApp()).get('/api/messages/saved-searches');
    expect(res.status).toBe(200);
    expect(res.body.savedSearches).toHaveLength(1);
    expect(mockQuery.mock.calls[0][1]).toEqual([USER.id]);
  });

  test('create requires a name and valid filters, and upserts on name', async () => {
    const empty = await request(buildSearchApp()).post('/api/messages/saved-searches').send({ name: '  ', query: 'x' });
    expect(empty.status).toBe(400);
    const badFilter = await request(buildSearchApp()).post('/api/messages/saved-searches').send({
      name: 'Bad', query: 'x', filters: { sender: 'everyone' },
    });
    expect(badFilter.status).toBe(400);
    const emptySearch = await request(buildSearchApp()).post('/api/messages/saved-searches').send({
      name: 'Empty', query: '', filters: {},
    });
    expect(emptySearch.status).toBe(400);

    mockQuery.mockResolvedValueOnce({ rows: [{ id: 's-2', name: 'Unpaid', query: 'invoice', filters: { needsAttention: true }, created_at: '2026-12-06T00:00:00.000Z' }] });
    const res = await request(buildSearchApp()).post('/api/messages/saved-searches').send({
      name: 'Unpaid', query: 'invoice', filters: { needsAttention: true },
    });
    expect(res.status).toBe(200);
    expect(res.body.savedSearch.name).toBe('Unpaid');
    const [sql] = mockQuery.mock.calls[0];
    expect(sql).toContain('ON CONFLICT (user_id, name) DO UPDATE');
  });

  test('delete is scoped to the caller and 404s when missing', async () => {
    mockQuery.mockResolvedValueOnce({ rows: [] });
    const missing = await request(buildSearchApp()).delete('/api/messages/saved-searches/s-9');
    expect(missing.status).toBe(404);
    mockQuery.mockResolvedValueOnce({ rows: [{ id: 's-1' }] });
    const res = await request(buildSearchApp()).delete('/api/messages/saved-searches/s-1');
    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(mockQuery.mock.calls[1][1]).toEqual([USER.id, 's-1']);
  });
});

describe('in-thread search filters (items 61, 63)', () => {
  function mockAccessGranted() {
    mockQuery.mockImplementation(async (sql) => {
      const text = String(sql);
      if (text.includes('FROM conversations c')) {
        return { rows: [{ customer_id: 'customer-1', helper_id: 'helper-1' }] };
      }
      if (text.includes('WITH filtered_messages')) return { rows: [] };
      return { rows: [] };
    });
  }

  test('date range and has-attachment reach the query', async () => {
    mockAccessGranted();
    const res = await request(buildThreadSearchApp())
      .get('/api/messages/conversations/conv-1/search?q=sink&date_from=2026-12-01&date_to=2026-12-06&has_attachment=true');
    expect(res.status).toBe(200);
    const searchCall = mockQuery.mock.calls.find(([sql]) => String(sql).includes('WITH filtered_messages'));
    expect(searchCall).toBeDefined();
    expect(searchCall[0]).toContain('m.created_at >=');
    expect(searchCall[0]).toContain("INTERVAL '1 day'");
    expect(searchCall[0]).toContain('jsonb_array_length(m.attachments)');
  });

  test('invalid date is a 400 before any access check', async () => {
    const res = await request(buildThreadSearchApp())
      .get('/api/messages/conversations/conv-1/search?date_from=2026-13-01');
    expect(res.status).toBe(400);
    expect(mockQuery).not.toHaveBeenCalled();
  });

  test('reversed date range is a 400', async () => {
    const res = await request(buildThreadSearchApp())
      .get('/api/messages/conversations/conv-1/search?date_from=2026-12-07&date_to=2026-12-01');
    expect(res.status).toBe(400);
  });

  test('a non-participant gets 403', async () => {
    mockQuery.mockResolvedValue({ rows: [] });
    const res = await request(buildThreadSearchApp())
      .get('/api/messages/conversations/conv-1/search?q=sink');
    expect(res.status).toBe(403);
  });
});

test.each(['/search', '/search/conversations'])('private search body keeps scoped filtering on %s', async path => {
  mockQuery.mockResolvedValue({ rows: [] });
  const res = await request(buildSearchApp()).post('/api/messages' + path).send({ q: 'fixture' });
  expect(res.status).toBe(200);
  const [sql, params] = mockQuery.mock.calls[0];
  expect(sql).toContain('c.customer_id = $1');
  expect(sql).toContain('FROM msg_conversation_leaves ml');
  expect(sql).toContain('ml.conversation_id = c.id AND ml.user_id = $1');
  expect(params[0]).toBe(USER.id);
  expect(params).toContain('%fixture%');
});

test('thread search with a private body still denies a non-participant', async () => {
  mockQuery.mockResolvedValue({ rows: [] });
  const response = await request(buildThreadSearchApp()).post('/api/messages/conversations/conv-1/search')
    .send({ q: 'fixture' });
  expect(response.status).toBe(403);
  expect(mockQuery.mock.calls.some(([sql]) => sql.includes('WITH filtered_messages'))).toBe(false);
});

test('a previously authorized participant who left cannot retrieve thread search results', async () => {
  mockQuery.mockImplementation(async sql => ({
    rows: sql.includes('FROM conversations c') && !sql.includes('msg_conversation_leaves')
      ? [{ customer_id: 'customer-1', helper_id: 'helper-1' }] : [],
  }));
  const response = await request(buildThreadSearchApp()).post('/api/messages/conversations/conv-1/search')
    .send({ q: 'fixture' });
  expect(response.status).toBe(403);
  expect(mockQuery.mock.calls.some(([sql]) => sql.includes('WITH filtered_messages'))).toBe(false);
});
