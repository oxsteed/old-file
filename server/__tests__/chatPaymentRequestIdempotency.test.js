'use strict';

const express = require('express');
const request = require('supertest');
const { mockQuery, resetMocks } = require('./setup');

jest.mock('../services/chatThreadAccess', () => ({
  // Keep the shared SQL predicate real; only route membership calls are stubbed.
  conversationParticipantSql: jest.requireActual('../services/chatThreadAccess').conversationParticipantSql,
  assertConversationParticipant: jest.fn().mockResolvedValue({
    id: 'conversation-1',
    customer_id: 'customer-1',
    helper_id: 'provider-1',
    business_id: null,
  }),
  assertGuestInquiryAccess: jest.fn(),
  assertBusinessAccess: jest.fn(),
  isProviderOnConversation: jest.fn().mockReturnValue(true),
  isCustomerOnConversation: jest.fn().mockReturnValue(false),
}));

jest.mock('../services/oxsteedCreditService', () => ({}));

jest.mock('../services/chatOxsteedCreditPayment', () => ({
  // Fix12 B: scoped-key helpers are pure; use the real ones so the
  // controller's stored/message keys are exercised, not stubbed.
  ...jest.requireActual('../services/chatOxsteedCreditPayment'),
  normalizePaymentRequestPayload: jest.fn((body) => ({
    conversationId: body.conversationId,
    guestSessionId: body.guestSessionId || null,
    amountCents: body.amountCents,
    currency: body.currency || 'USD',
    memo: body.memo || null,
    quoteKind: null,
    quoteId: null,
    preface: null,
    idempotencyKey: body.idempotencyKey || null,
  })),
  buildPaymentRequestMarker: jest.fn(({ id }) => `[payment_req:${id}]`),
  buildPaymentRequestShareContent: jest.fn(({ marker }) => `Payment request\n${marker}`),
  toPublicPaymentRequestCard: jest.fn((row) => row),
}));

const socketService = require('../services/socketService');
const controller = require('../controllers/chatOxsteedCreditPaymentController');

const REQUEST_ID = '33333333-3333-4333-8333-333333333333';

function buildApp() {
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    req.user = { id: 'provider-1', first_name: 'Provider', last_name: 'One' };
    next();
  });
  app.post('/api/chat/payments/request', controller.requestPayment);
  app.use((error, _req, res, _next) => res.status(error.status || 500).json({ error: error.message }));
  return app;
}

beforeEach(() => {
  resetMocks();
  jest.clearAllMocks();
});

test('repairs a payment-request message on replay without creating another card', async () => {
  const payReq = {
    id: 'payment-request-1',
    conversation_id: 'conversation-1',
    guest_session_id: null,
    business_id: null,
    helper_id: 'provider-1',
    amount_cents: 2900,
    currency: 'USD',
    memo: 'Fan installation',
    status: 'open',
    requested_by: 'provider-1',
    idempotency_key: REQUEST_ID,
    message_id: null,
  };
  const message = {
    id: 'message-1',
    conversation_id: 'conversation-1',
    content: 'Payment request\n[payment_req:payment-request-1]',
  };

  mockQuery
    .mockResolvedValueOnce({ rows: [] }) // first request-key lookup
    .mockResolvedValueOnce({ rows: [payReq] }) // payment-request insert
    .mockResolvedValueOnce({ rows: [message] }) // message insert
    .mockResolvedValueOnce({ rows: [] }) // conversation timestamp
    .mockResolvedValueOnce({ rows: [] }) // payment-request message link
    .mockResolvedValueOnce({ rows: [] }) // digest prefs lookup (slice H, item 74)
    .mockResolvedValueOnce({ rows: [] }) // message notification outbox
    .mockResolvedValueOnce({ rows: [payReq] }) // retry sees committed card without message
    .mockResolvedValueOnce({ rows: [] }) // message conflict
    .mockResolvedValueOnce({ rows: [message] }) // original message
    .mockResolvedValueOnce({ rows: [] }); // repaired payment-request message link

  const app = buildApp();
  const body = {
    conversationId: 'conversation-1',
    amountCents: 2900,
    currency: 'USD',
    memo: 'Fan installation',
    idempotencyKey: REQUEST_ID,
  };
  const first = await request(app).post('/api/chat/payments/request').send(body);
  const retry = await request(app).post('/api/chat/payments/request').send(body);

  expect(first.status).toBe(201);
  expect(first.body.replayed).toBe(false);
  expect(retry.status).toBe(200);
  expect(retry.body.replayed).toBe(true);
  expect(retry.body.message).toEqual(expect.objectContaining(message));
  expect(mockQuery.mock.calls.filter(([sql]) => /INSERT INTO chat_payment_requests/.test(sql))).toHaveLength(1);
  expect(socketService.broadcastToConversation).toHaveBeenCalledTimes(2);
});

test('a client-supplied businessId naming another business is ignored', async () => {
  const payReq = {
    id: 'payment-request-2',
    conversation_id: 'conversation-1',
    guest_session_id: null,
    business_id: null,
    helper_id: 'provider-1',
    amount_cents: 2900,
    currency: 'USD',
    memo: 'Fan installation',
    status: 'open',
    requested_by: 'provider-1',
    idempotency_key: REQUEST_ID,
    message_id: null,
  };
  const message = {
    id: 'message-2',
    conversation_id: 'conversation-1',
    content: 'Payment request\n[payment_req:payment-request-2]',
  };

  mockQuery
    .mockResolvedValueOnce({ rows: [] }) // request-key lookup
    .mockResolvedValueOnce({ rows: [payReq] }) // payment-request insert
    .mockResolvedValueOnce({ rows: [message] }) // message insert
    .mockResolvedValueOnce({ rows: [] }) // conversation timestamp
    .mockResolvedValueOnce({ rows: [] }) // payment-request message link
    .mockResolvedValueOnce({ rows: [] }) // digest prefs lookup (slice H, item 74)
    .mockResolvedValueOnce({ rows: [] }); // message notification outbox

  const app = buildApp();
  const res = await request(app).post('/api/chat/payments/request').send({
    conversationId: 'conversation-1',
    amountCents: 2900,
    currency: 'USD',
    memo: 'Fan installation',
    idempotencyKey: REQUEST_ID,
    businessId: '22222222-2222-4222-8222-222222222222',
  });

  expect(res.status).toBe(201);
  const insert = mockQuery.mock.calls.find(([sql]) => /INSERT INTO chat_payment_requests/.test(sql));
  expect(insert).toBeDefined();
  // params: conversation_id, guest_session_id, business_id, helper_id, ...
  // The conversation's business (null here) is stored, never the
  // client-supplied one (Dec 1 batch A3, decision 3).
  expect(insert[1][2]).toBeNull();
  expect(insert[1][3]).toBe('provider-1');
});

test('a read-only guest inquiry grant cannot create payment requests', async () => {
  const { assertGuestInquiryAccess } = require('../services/chatThreadAccess');
  assertGuestInquiryAccess.mockResolvedValueOnce(null);
  const res = await request(buildApp()).post('/api/chat/payments/request')
    .send({ guestSessionId: 'inquiry', amountCents: 1200 });
  expect(res.status).toBe(403);
  expect(assertGuestInquiryAccess).toHaveBeenCalledWith('provider-1', 'inquiry', 'reply');
  expect(mockQuery).not.toHaveBeenCalled();
});
