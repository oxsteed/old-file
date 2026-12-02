'use strict';

// Dec 1 audit batch (B2, D-1133): conversation message search escapes LIKE
// wildcards in the keyword.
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
    req.user = { id: 'customer-1' };
    next();
  });
  app.get('/api/messages/conversations/:conversationId/search', messageController.searchMessages);
  app.use((error, _req, res, _next) => {
    res.status(error.status || 500).json({ error: error.message, code: error.code });
  });
  return app;
}

beforeEach(() => {
  resetMocks();
  jest.clearAllMocks();
});

test('search keyword is LIKE-escaped', async () => {
  mockQuery.mockImplementation(async (sql) => {
    const text = String(sql);
    if (text.includes('FROM conversations c')) {
      return { rows: [{ customer_id: 'customer-1', helper_id: 'helper-1' }] };
    }
    if (text.includes('WITH filtered_messages')) return { rows: [] };
    return { rows: [] };
  });

  const res = await request(buildApp())
    .get('/api/messages/conversations/conv-1/search?q=100%25_x');
  expect(res.status).toBe(200);
  const searchCall = mockQuery.mock.calls.find(([sql]) =>
    String(sql).includes('WITH filtered_messages'));
  expect(searchCall).toBeDefined();
  expect(searchCall[0]).toContain("m.content ILIKE $2 ESCAPE '\\'");
  expect(searchCall[1][1]).toBe('%100\\%\\_x%');
});

test('B8 (Dec 1 batch): search admits the booking site contact and the business owner', async () => {
  mockQuery.mockImplementation(async (sql) => {
    const text = String(sql);
    if (text.includes('FROM conversations c')) {
      return { rows: [{ customer_id: 'customer-1', helper_id: 'helper-1' }] };
    }
    if (text.includes('WITH filtered_messages')) return { rows: [] };
    return { rows: [] };
  });

  const res = await request(buildApp())
    .get('/api/messages/conversations/conv-1/search?q=hello');
  expect(res.status).toBe(200);
  const convCall = mockQuery.mock.calls.find(([sql]) =>
    String(sql).includes('SELECT c.customer_id, c.helper_id FROM conversations c'));
  expect(convCall).toBeDefined();
  expect(convCall[0]).toContain('site_contact_user_id');
  expect(convCall[0]).toContain('FROM businesses b');
});
