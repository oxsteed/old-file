'use strict';

// Dec 1 audit batch (B6): GET /api/messages/users/blocked returns id +
// name only — a blocked user's email must not leak to the blocker.
const express = require('express');
const request = require('supertest');
const { mockQuery, resetMocks } = require('./setup');

jest.mock('../middleware/auth', () => ({
  authenticate: (req, _res, next) => {
    req.user = { id: 'user-1', role: 'customer' };
    next();
  },
}));

const messageRoutes = require('../routes/messages');

function buildApp() {
  const app = express();
  app.use(express.json());
  app.use('/api/messages', messageRoutes);
  return app;
}

beforeEach(() => {
  resetMocks();
  jest.clearAllMocks();
});

test('blocked list returns id + name only, no email', async () => {
  mockQuery.mockResolvedValue({
    rows: [{ id: 'u2', first_name: 'Bo', last_name: 'B', blocked_at: '2026-01-01T00:00:00.000Z' }],
  });
  const res = await request(buildApp()).get('/api/messages/users/blocked');
  expect(res.status).toBe(200);
  const call = mockQuery.mock.calls.find(([sql]) => String(sql).includes('FROM user_blocks'));
  expect(call).toBeDefined();
  expect(call[0]).not.toContain('u.email');
  expect(res.body.blockedUsers[0]).not.toHaveProperty('email');
  expect(res.body.blockedUsers[0]).toEqual(
    expect.objectContaining({ id: 'u2', first_name: 'Bo', last_name: 'B' }),
  );
});
