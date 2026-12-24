'use strict';

// AI support chat review bug #5: the chat handoff must reach staff like the
// support form does, store the user's language, be idempotent across
// reloads, and return the ticket number for the chat.

const express = require('express');
const request = require('supertest');
const { mockQuery, resetMocks } = require('./setup');

jest.mock('../services/supportNotificationService', () => ({
  scheduleSupportMessageNotifications: jest.fn(),
  SUPPORT_STAFF_ALERT_LIMIT: 25,
}));
jest.mock('../controllers/customer360Controller', () => ({
  notifyWatchers: jest.fn().mockResolvedValue(undefined),
}));
jest.mock('../services/socketService', () => ({
  broadcastToAdmins: jest.fn(),
  broadcastToUser: jest.fn(),
}));
jest.mock('../middleware/adminAuth', () => ({
  hasGlobalGrant: jest.fn().mockResolvedValue(true),
}));

const { sendEmail } = require('../utils/email');
const { scheduleSupportMessageNotifications } = require('../services/supportNotificationService');
const socketService = require('../services/socketService');
const supportController = require('../controllers/supportController');
const { errorHandler } = require('../middleware/errorHandler');

const USER_ID = '00000000-0000-4000-8000-0000000000c1';
const OTHER_USER = '00000000-0000-4000-8000-0000000000c2';
const REQUEST_ID = '11111111-1111-4111-8111-111111111111';

function buildApp(userId = USER_ID) {
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => { req.user = { id: userId, role: 'customer' }; next(); });
  app.post('/chat-escalation', supportController.createChatEscalation);
  app.use(errorHandler);
  return app;
}

function routeQueries({ replayRow = null, insertCase = true } = {}) {
  const calls = [];
  mockQuery.mockImplementation(async (sql, params) => {
    calls.push({ sql: String(sql), params });
    if (/SELECT first_name, last_name, email FROM users/.test(sql)) {
      return { rows: [{ first_name: 'Ana', last_name: 'Ruiz', email: 'Ana@Example.com' }] };
    }
    // One Case (Phase 2): the handoff writes a case, not a ticket.
    if (/INSERT INTO support_conversations/.test(sql)) {
      return insertCase
        ? { rows: [{ id: 't-1', case_number: 1042, status: 'open', priority: 'high', created_at: 'now' }] }
        : { rows: [] };
    }
    if (/SELECT id, case_number, status, priority, created_at\s+FROM support_conversations/.test(sql)) {
      return { rows: replayRow ? [replayRow] : [] };
    }
    if (/SELECT customer_id FROM support_conversations/.test(sql)) {
      return { rows: replayRow ? [{ customer_id: replayRow.user_id }] : [] };
    }
    if (/INSERT INTO support_conversation_messages/.test(sql)) return { rows: [{ id: 'm-1' }] };
    if (/FROM users/.test(sql) && /role IN/.test(sql)) return { rows: [{ id: 'admin-1', role: 'admin', email: 'admin@example.com', first_name: 'Ad' }] };
    return { rows: [] };
  });
  return calls;
}

beforeEach(() => {
  resetMocks();
  jest.clearAllMocks();
});

const body = {
  subject: 'Chat escalation from /wallet',
  transcript: [{ role: 'user', content: 'Where is my payout?' }, { role: 'assistant', content: 'Check /wallet.' }],
  page: '/wallet',
  clientRequestId: REQUEST_ID,
  sender_language: 'ht',
};

test('creates the case, notifies staff, emails the user and returns the case number', async () => {
  const calls = routeQueries();
  const res = await request(buildApp()).post('/chat-escalation').send(body);
  expect(res.status).toBe(201);
  expect(res.body.ticket_number).toBe(1042);
  expect(res.body.case_number).toBe(1042);
  expect(res.body.case_id).toBe('t-1');

  const caseInsert = calls.find((c) => /INSERT INTO support_conversations/.test(c.sql));
  expect(caseInsert.sql).toMatch(/ON CONFLICT \(client_request_id\)/);
  expect(caseInsert.params).toContain(REQUEST_ID);
  // The user's language rides in the case metadata now, not a message column.
  expect(JSON.parse(caseInsert.params[11]).language).toBe('ht');
  const messageInsert = calls.find((c) => /INSERT INTO support_conversation_messages/.test(c.sql));
  expect(messageInsert).toBeTruthy();

  expect(scheduleSupportMessageNotifications).toHaveBeenCalledWith(expect.objectContaining({ ticketId: 't-1', messageId: 'm-1' }));
  // Item 10: the all-admin 'support:new_ticket' socket broadcast was
  // dropped as a duplicate channel; the scoped in-app notification above
  // is the surviving realtime leg for staff.
  expect(socketService.broadcastToAdmins).not.toHaveBeenCalledWith('support:new_ticket', expect.anything());
  await new Promise((r) => setImmediate(r));
  const recipients = sendEmail.mock.calls.map(([arg]) => arg.to);
  expect(recipients).toContain('ana@example.com');
  expect(recipients).toContain('admin@example.com');
});

test('unsupported languages fall back to English', async () => {
  const calls = routeQueries();
  await request(buildApp()).post('/chat-escalation').send({ ...body, sender_language: 'xx' });
  const caseInsert = calls.find((c) => /INSERT INTO support_conversations/.test(c.sql));
  expect(JSON.parse(caseInsert.params[11]).language).toBe('en');
});

test('a repeated handoff with the same clientRequestId returns the existing case without notifying again', async () => {
  routeQueries({ insertCase: false, replayRow: { id: 't-1', case_number: 1042, status: 'open', priority: 'high', created_at: 'now', user_id: USER_ID } });
  const res = await request(buildApp()).post('/chat-escalation').send(body);
  expect(res.status).toBe(200);
  expect(res.body).toMatchObject({ ticket_number: 1042, case_number: 1042, replayed: true });
  expect(scheduleSupportMessageNotifications).not.toHaveBeenCalled();
  expect(sendEmail).not.toHaveBeenCalled();
});

test('a replayed id owned by another user never reveals that case', async () => {
  routeQueries({ insertCase: false, replayRow: { id: 't-9', case_number: 9009, status: 'open', priority: 'high', created_at: 'now', user_id: OTHER_USER } });
  const res = await request(buildApp()).post('/chat-escalation').send(body);
  expect(res.status).toBe(409);
  expect(JSON.stringify(res.body)).not.toContain('9009');
});

test('a malformed clientRequestId is rejected', async () => {
  routeQueries();
  const res = await request(buildApp()).post('/chat-escalation').send({ ...body, clientRequestId: 'nope' });
  expect(res.status).toBe(400);
});
