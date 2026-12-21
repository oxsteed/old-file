'use strict';

// Dec 1 audit batch (B20, D-1150): block/unblock verify the target user
// exists (404 otherwise) and write an audit row after the mutation.
const express = require('express');
const request = require('supertest');
const { mockQuery, resetMocks } = require('./setup');

jest.mock('../middleware/auth', () => ({
  authenticate: (req, _res, next) => {
    req.user = { id: 'user-1', role: 'customer' };
    next();
  },
}));

// Any limiter the messages router mounts passes through. Enumerating the
// exports here broke the suite when messageTriageLimiter was added
// (routes/messages.js:150 undefined callback); a Proxy cannot drift.
jest.mock('../middleware/rateLimiter', () => new Proxy({}, {
  get: () => (_req, _res, next) => next(),
}));

const messageRoutes = require('../routes/messages');

const EXISTING = '11111111-1111-4111-8111-111111111111';
const MISSING = '22222222-2222-4222-8222-222222222222';

function buildApp() {
  const app = express();
  app.use(express.json());
  app.use('/api/messages', messageRoutes);
  return app;
}

beforeEach(() => {
  resetMocks();
  jest.clearAllMocks();
  mockQuery.mockImplementation((sql, params) => {
    const text = String(sql);
    if (text.includes('FROM users WHERE id')) {
      return Promise.resolve({ rows: params[0] === EXISTING ? [{ id: EXISTING }] : [] });
    }
    if (text.includes('admin_user_action_log')) {
      return Promise.resolve({ rows: [{ id: 1, created_at: new Date() }] });
    }
    return Promise.resolve({ rows: [] });
  });
});

function auditCall(actionType) {
  return mockQuery.mock.calls.find(
    ([sql, params]) => String(sql).includes('admin_user_action_log') && params && params[2] === actionType,
  );
}

test('block of an existing user succeeds and audits user_blocked', async () => {
  const res = await request(buildApp()).post(`/api/messages/users/${EXISTING}/block`);
  expect(res.status).toBe(200);
  expect(res.body).toEqual({ success: true });
  expect(mockQuery.mock.calls.some(([sql]) => String(sql).includes('INSERT INTO user_blocks'))).toBe(true);
  const audit = auditCall('user_blocked');
  expect(audit).toBeDefined();
  expect(audit[1][0]).toBe('user-1');
  expect(audit[1][1]).toBe(EXISTING);
});

test('block of a nonexistent user 404s and writes nothing', async () => {
  const res = await request(buildApp()).post(`/api/messages/users/${MISSING}/block`);
  expect(res.status).toBe(404);
  expect(res.body.code).toBe('user_not_found');
  expect(mockQuery.mock.calls.some(([sql]) => String(sql).includes('INSERT INTO user_blocks'))).toBe(false);
  expect(auditCall('user_blocked')).toBeUndefined();
});

test('block of an invalid id 400s', async () => {
  const res = await request(buildApp()).post('/api/messages/users/not-a-user/block');
  expect(res.status).toBe(400);
});

test('unblock of an existing user succeeds and audits user_unblocked', async () => {
  const res = await request(buildApp()).delete(`/api/messages/users/${EXISTING}/block`);
  expect(res.status).toBe(200);
  expect(res.body).toEqual({ success: true });
  expect(mockQuery.mock.calls.some(([sql]) => String(sql).includes('DELETE FROM user_blocks'))).toBe(true);
  const audit = auditCall('user_unblocked');
  expect(audit).toBeDefined();
  expect(audit[1][1]).toBe(EXISTING);
});

test('unblock of a nonexistent user 404s and writes nothing', async () => {
  const res = await request(buildApp()).delete(`/api/messages/users/${MISSING}/block`);
  expect(res.status).toBe(404);
  expect(res.body.code).toBe('user_not_found');
  expect(mockQuery.mock.calls.some(([sql]) => String(sql).includes('DELETE FROM user_blocks'))).toBe(false);
  expect(auditCall('user_unblocked')).toBeUndefined();
});
