'use strict';

const express = require('express');
const request = require('supertest');
const { mockQuery, resetMocks } = require('./setup');

jest.mock('../services/chatQuotes', () => ({
  QUOTE_KINDS: new Set(['business', 'helper']),
  RESPOND_ACTIONS: new Set(),
  normalizeLineItems: jest.fn(() => ({ items: [{ description: 'Fan install', quantity: 1, unit_price: 2900 }] })),
  calculateTotals: jest.fn(() => ({ subtotal: 2900, tax: 0, total: 2900 })),
  newQuoteToken: jest.fn(() => 'quote-token'),
  toPublicQuoteCard: jest.fn((kind, row) => ({ ...row, kind })),
  buildQuoteMarker: jest.fn(({ id }) => `[quote:${id}]`),
  buildShareMessageContent: jest.fn(({ marker }) => `Quote\n${marker}`),
  toChatStatus: jest.fn(() => 'sent'),
  canRespond: jest.fn(),
  isQuoteExpired: jest.fn(),
  toDbAcceptStatus: jest.fn(),
  buildRequestChangesMessage: jest.fn(),
}));

jest.mock('../services/chatAgreements', () => ({
  checkScheduleAgreementGate: jest.fn(),
}));

const socketService = require('../services/socketService');
const controller = require('../controllers/chatQuotesController');

const REQUEST_ID = '55555555-5555-4555-8555-555555555555';

function buildApp() {
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    req.user = { id: 'provider-1', first_name: 'Provider', last_name: 'One' };
    next();
  });
  app.post('/api/chat/quotes/share', controller.shareQuote);
  app.use((error, _req, res, _next) => res.status(error.status || 500).json({ error: error.message }));
  return app;
}

beforeEach(() => {
  resetMocks();
  jest.clearAllMocks();
});

test('replays a quick-built quote without creating another quote or message', async () => {
  const quote = {
    id: 'quote-1',
    helper_id: 'provider-1',
    conversation_id: 'conversation-1',
    guest_session_id: null,
    title: 'Service quote',
    total_cents: 2900,
    status: 'sent', currency_code:'USD',
    token: 'quote-token',
    version: 1,
  };
  const message = {
    id: 'message-1',
    conversation_id: 'conversation-1',
    client_message_id: REQUEST_ID,
    content: 'Quote\n[quote:quote-1]',
  };
  const share = {
    id: 'share-1',
    conversation_id: 'conversation-1',
    quote_kind: 'helper',
    quote_id: 'quote-1',
    message_id: 'message-1',
    shared_by: 'provider-1',
    client_request_id: REQUEST_ID,
  };

  mockQuery
    .mockResolvedValueOnce({ rows: [] }) // advisory lock
    .mockResolvedValueOnce({ rows: [{ id: 'conversation-1', customer_id: 'customer-1', helper_id: 'provider-1', business_id: null, job_id: null }] }) // first participant check
    .mockResolvedValueOnce({ rows: [] }) // first share-key lookup
    .mockResolvedValueOnce({ rows: [] }) // orphan probe
    .mockResolvedValueOnce({ rows: [] }) // quote-key lookup
    .mockResolvedValueOnce({ rows: [quote] }) // quote insert
    .mockResolvedValueOnce({ rows: [quote] }) // quote linkage update
    .mockResolvedValueOnce({ rows: [{ id: 'conversation-1', customer_id: 'customer-1', helper_id: 'provider-1', business_id: null, job_id: null }] }) // message participant check
    .mockResolvedValueOnce({ rows: [message] }) // message insert
    .mockResolvedValueOnce({ rows: [] }) // conversation timestamp
    .mockResolvedValueOnce({ rows: [] }) // digest prefs lookup (slice H, item 74)
    .mockResolvedValueOnce({ rows: [] }) // message notification outbox (inside message transaction)
    .mockResolvedValueOnce({ rows: [share] }) // share audit insert
    .mockResolvedValueOnce({ rows: [] }) // retry advisory lock
    .mockResolvedValueOnce({ rows: [{ id: 'conversation-1', customer_id: 'customer-1', helper_id: 'provider-1', business_id: null, job_id: null }] }) // retry participant check
    .mockResolvedValueOnce({ rows: [share] }) // retry share-key lookup
    .mockResolvedValueOnce({ rows: [quote] }); // retry quote load

  const app = buildApp();
  const body = {
    kind: 'helper',
    conversationId: 'conversation-1',
    helperId: 'provider-1',
    line_items: [{ description: 'Fan install', quantity: 1, unit_price: 29 }],
    clientRequestId: REQUEST_ID,
  };
  const first = await request(app).post('/api/chat/quotes/share').send(body);
  const retry = await request(app).post('/api/chat/quotes/share').send(body);


  expect(first.status).toBe(201);
  expect(first.body.idempotent).toBe(false);
  expect(retry.status).toBe(200);
  expect(retry.body.idempotent).toBe(true);
  expect(retry.body.quote).toEqual(expect.objectContaining({ id: 'quote-1' }));
  expect(mockQuery.mock.calls.filter(([sql]) => /INSERT INTO helper_quotes/.test(sql))).toHaveLength(1);
  expect(mockQuery.mock.calls.filter(([sql]) => /INSERT INTO messages/.test(sql))).toHaveLength(1);
  expect(socketService.broadcastToConversation).toHaveBeenCalledTimes(2);
});

test('rejects malformed quote retry keys before database access', async () => {
  const response = await request(buildApp())
    .post('/api/chat/quotes/share')
    .send({ kind: 'helper', conversationId: 'conversation-1', clientRequestId: 'retry-1' });

  expect(response.status).toBe(400);
  expect(mockQuery).not.toHaveBeenCalled();
});

test('share audit ON CONFLICT predicate matches migration 547 partial index predicate', async () => {
  const fs = require('fs');
  const path = require('path');

  const quote = {
    id: 'quote-1',
    helper_id: 'provider-1',
    conversation_id: 'conversation-1',
    guest_session_id: null,
    title: 'Service quote',
    total_cents: 2900,
    status: 'sent', currency_code:'USD',
    token: 'quote-token',
    version: 1,
  };
  const message = {
    id: 'message-1',
    conversation_id: 'conversation-1',
    client_message_id: REQUEST_ID,
    content: 'Quote\n[quote:quote-1]',
  };
  const share = {
    id: 'share-1',
    conversation_id: 'conversation-1',
    quote_kind: 'helper',
    quote_id: 'quote-1',
    message_id: 'message-1',
    shared_by: 'provider-1',
    client_request_id: REQUEST_ID,
  };
  const conversation = { id: 'conversation-1', customer_id: 'customer-1', helper_id: 'provider-1', business_id: null, job_id: null };

  mockQuery
    .mockResolvedValueOnce({ rows: [] }) // advisory lock
    .mockResolvedValueOnce({ rows: [conversation] }) // participant check
    .mockResolvedValueOnce({ rows: [] }) // share-key lookup
    .mockResolvedValueOnce({ rows: [] }) // orphan probe
    .mockResolvedValueOnce({ rows: [] }) // quote-key lookup
    .mockResolvedValueOnce({ rows: [quote] }) // quote insert
    .mockResolvedValueOnce({ rows: [quote] }) // quote linkage update
    .mockResolvedValueOnce({ rows: [conversation] }) // message participant check
    .mockResolvedValueOnce({ rows: [message] }) // message insert
    .mockResolvedValueOnce({ rows: [] }) // conversation timestamp
    .mockResolvedValueOnce({ rows: [] }) // digest prefs lookup (slice H, item 74)
    .mockResolvedValueOnce({ rows: [] }) // message notification outbox (inside message transaction)
    .mockResolvedValueOnce({ rows: [share] }); // share audit insert

  const response = await request(buildApp())
    .post('/api/chat/quotes/share')
    .send({
      kind: 'helper',
      conversationId: 'conversation-1',
      helperId: 'provider-1',
      line_items: [{ description: 'Fan install', quantity: 1, unit_price: 29 }],
      clientRequestId: REQUEST_ID,
    });

  expect(response.status).toBe(201);

  const shareInsert = mockQuery.mock.calls.find(([sql]) => /INSERT INTO chat_quote_shares/.test(sql));
  expect(shareInsert).toBeDefined();
  const [insertSql] = shareInsert;
  const arbiter = insertSql.match(/ON CONFLICT\s*\(([^)]+)\)\s*WHERE\s*([\s\S]*?)\s*DO NOTHING/i);
  expect(arbiter).not.toBeNull();

  const migrationSql = fs.readFileSync(
    path.join(__dirname, '..', 'migrations', '547_chat_quote_share_idempotency.sql'),
    'utf8'
  );
  const indexDef = migrationSql.match(
    /CREATE UNIQUE INDEX[^;]*?idx_chat_quote_shares_client_request[^;]*?ON\s+chat_quote_shares\s*\(([^)]+)\)\s*WHERE\s*([^;]+);/i
  );
  expect(indexDef).not.toBeNull();

  const normalize = (s) => s.replace(/\s+/g, ' ').trim().toLowerCase();
  expect(normalize(arbiter[1])).toBe(normalize(indexDef[1]));
  expect(normalize(arbiter[2])).toBe(normalize(indexDef[2]));
});

const thread = { id: 'conversation-1', customer_id: 'customer-1', helper_id: 'provider-1', business_id: null };
const requestBody = { kind: 'helper', conversationId: thread.id, quoteId: 'q1', clientRequestId: REQUEST_ID };

test.each([
  ['customer with helper capability', { customer_id: 'provider-1', helper_id: 'other' }, { helperId: 'provider-1' }],
  ['booking site contact', { helper_id: 'other' }, { helperId: 'provider-1' }],
  ['another business', { business_id: 10 }, { kind: 'business', businessId: 11 }],
  ['business on a personal thread', {}, { kind: 'business', businessId: 11 }],
  ['personal quote on a business thread', { business_id: 10 }, {}],
])('rejects %s before accessing quotes', async (_, scope, supplied) => {
  mockQuery.mockResolvedValueOnce({ rows: [] }).mockResolvedValueOnce({ rows: [{ ...thread, ...scope }] });
  const res = await request(buildApp()).post('/api/chat/quotes/share').send({ ...requestBody, ...supplied });
  expect(res.status).toBe(403);
  expect(mockQuery).toHaveBeenCalledTimes(2);
});

test('requires a single destination', async () => {
  const res = await request(buildApp()).post('/api/chat/quotes/share').send({ ...requestBody, guestSessionId: 'g1' });
  expect(res.status).toBe(400);
  expect(mockQuery).not.toHaveBeenCalled();
});

test.each([
  { conversation_id: 'other' }, { guest_session_id: 'g1' }, { quote_kind: 'business' }, { quote_id: 'q2' },
])('rejects an incompatible retry before returning a card %j', async mismatch => {
  mockQuery.mockResolvedValueOnce({ rows: [] }).mockResolvedValueOnce({ rows: [thread] }).mockResolvedValueOnce({ rows: [{
    conversation_id: thread.id, quote_kind: 'helper', quote_id: 'q1', ...mismatch,
  }] });
  const res = await request(buildApp()).post('/api/chat/quotes/share').send(requestBody);
  expect(res.status).toBe(409);
  expect(mockQuery).toHaveBeenCalledTimes(3);
});

test.each([{ conversation_id: 'other' }, { guest_session_id: 'g1' }, { client_user_id: 'other' }])(
  'cannot relink a quote belonging to another recipient %j', async mismatch => {
    mockQuery.mockResolvedValueOnce({ rows: [] }).mockResolvedValueOnce({ rows: [thread] }).mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] }).mockResolvedValueOnce({ rows: [{ id: 'q1', helper_id: 'provider-1', ...mismatch }] });
    const res = await request(buildApp()).post('/api/chat/quotes/share').send(requestBody);
    expect(res.status).toBe(409);
    expect(mockQuery).toHaveBeenCalledTimes(5);
  });

test.each([
  ['different sender', false, { sender_id: 'customer-1' }, 409],
  ['unrelated text', false, { content: 'ordinary message' }, 409],
  ['deleted message', false, { deleted_at: '2026-12-29' }, 409],
  ['guest reply', true, { sender_type: 'guest' }, 409],
  ['another guest quote', true, { message: 'Quote\n[quote:q2]' }, 409],
  ['matching guest message (legacy orphan)', true, {}, 409],
  ['matching registered message (legacy orphan)', false, {}, 409],
])('partial share with a prior message: %s', async (_, guest, changes, expected) => {
  const destination = guest ? { guest_session_id: 'g1' } : { conversation_id: thread.id };
  const quote = { ...destination, id: 'q1', helper_id: 'provider-1', status: 'sent', currency_code:'USD', token: 'fixture' };
  const text = 'Quote\n[quote:q1]';
  const prior = guest ? { sender_type: 'helper', message: text } : { sender_id: 'provider-1', content: text };
  mockQuery.mockResolvedValueOnce({ rows: [] }).mockResolvedValueOnce({ rows: [guest ? { id: 'g1', helper_id: 'provider-1' } : thread] })
    .mockResolvedValueOnce({ rows: [] }).mockResolvedValueOnce({ rows: [] })
    .mockResolvedValueOnce({ rows: [quote] })
    .mockResolvedValueOnce({ rows: [quote] });
  if (!guest) mockQuery.mockResolvedValueOnce({ rows: [thread] });
  mockQuery.mockResolvedValueOnce({ rows: [] })
    .mockResolvedValueOnce({ rows: [{ id: 'm1', ...prior, ...changes }] })
    .mockResolvedValueOnce({ rows: [{ id: 'share1' }] });
  const body = guest ? { ...requestBody, conversationId: null, guestSessionId: 'g1' } : requestBody;
  const response = await request(buildApp()).post('/api/chat/quotes/share').send(body);
  expect(response.status).toBe(expected);
  expect(mockQuery.mock.calls.some(([sql]) => sql.includes('INSERT INTO chat_quote_shares'))).toBe(expected === 201);
  expect(socketService.broadcastToConversation).not.toHaveBeenCalled();
});

test.each([['m1', 409], ['other', 409]])('refuses legacy bypass winner with message %s', async (messageId, expected) => {
  const quote = { id: 'q1', helper_id: 'provider-1', conversation_id: thread.id, status: 'sent', currency_code:'USD', token: 'fixture' };
  const existing = { id: 'm1', sender_id: 'provider-1', content: 'Quote\n[quote:q1]' };
  const winner = { conversation_id: thread.id, quote_kind: 'helper', quote_id: 'q1', message_id: messageId };
  for (const row of [null, thread, null, null, quote, quote, thread, {id:'fresh'}, null, null, null, null, winner]) {
    mockQuery.mockResolvedValueOnce({ rows: row ? [row] : [] });
  }
  const response = await request(buildApp()).post('/api/chat/quotes/share').send(requestBody);
  expect(response.status).toBe(expected);
  expect(socketService.broadcastToConversation).not.toHaveBeenCalled();
});
