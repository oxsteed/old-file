'use strict';

const express = require('express');
const request = require('supertest');
const { mockQuery, resetMocks } = require('./setup');
const messageController = require('../controllers/messageController');

function buildApp() {
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    req.user = { id: 'user-123' };
    next();
  });
  app.post('/api/messages/conversations', messageController.getOrCreateConversation);
  return app;
}

beforeEach(() => resetMocks());

describe('getOrCreateConversation', () => {
  test('accepts userId as an alias for helperId', async () => {
    mockQuery
      .mockResolvedValueOnce({ rows: [{ id: 'helper-1' }] })
      .mockResolvedValueOnce({ rows: [] }) // no block either way
      .mockResolvedValueOnce({
        rows: [{ id: 'conv-9', customer_id: 'user-123', helper_id: 'helper-1' }],
      });

    const res = await request(buildApp())
      .post('/api/messages/conversations')
      .send({ userId: 'helper-1' });

    expect(res.status).toBe(200);
    expect(res.body.id).toBe('conv-9');
    expect(mockQuery.mock.calls[0][1]).toEqual(['helper-1']);
    expect(mockQuery.mock.calls[2][1][1]).toBe('helper-1');
  });

  test('accepts ownerId as an alias for helperId', async () => {
    mockQuery
      .mockResolvedValueOnce({ rows: [{ id: 'owner-1' }] })
      .mockResolvedValueOnce({ rows: [] }) // no block either way
      .mockResolvedValueOnce({
        rows: [{ id: 'conv-10', customer_id: 'user-123', helper_id: 'owner-1' }],
      });

    const res = await request(buildApp())
      .post('/api/messages/conversations')
      .send({ ownerId: 'owner-1' });

    expect(res.status).toBe(200);
    expect(res.body.id).toBe('conv-10');
  });

  test('rejects missing counterpart id', async () => {
    const res = await request(buildApp())
      .post('/api/messages/conversations')
      .send({});

    expect(res.status).toBe(400);
    expect(res.body.error).toBe('Helper ID is required');
    expect(mockQuery).not.toHaveBeenCalled();
  });

  test('A10 (Dec 1 batch): refuses creation when a block exists in either direction', async () => {
    mockQuery
      .mockResolvedValueOnce({ rows: [{ id: 'helper-1' }] })
      .mockResolvedValueOnce({ rows: [{ '1': 1 }] }); // blocked

    const res = await request(buildApp())
      .post('/api/messages/conversations')
      .send({ helperId: 'helper-1' });

    expect(res.status).toBe(403);
    expect(res.body.code).toBe('conversation_blocked');
    expect(mockQuery.mock.calls[1][0]).toMatch(/FROM user_blocks/);
  });

  test('A10 (Dec 1 batch): removed business member cannot bind a chat', async () => {
    mockQuery
      .mockResolvedValueOnce({ rows: [{ id: 'helper-1' }] })
      .mockResolvedValueOnce({ rows: [] }) // no ACTIVE membership
      .mockResolvedValueOnce({ rows: [] }); // not the business owner either

    const res = await request(buildApp())
      .post('/api/messages/conversations')
      .send({ helperId: 'helper-1', businessId: 7 });

    expect(res.status).toBe(403);
    expect(res.body.error).toBe('Helper is not a member of this business');
    expect(mockQuery.mock.calls[1][0]).toMatch(/status = 'active'/);
  });

  test('A10 (Dec 1 batch): active business member can bind a chat', async () => {
    mockQuery
      .mockResolvedValueOnce({ rows: [{ id: 'helper-1' }] })
      .mockResolvedValueOnce({ rows: [{ '1': 1 }] }) // active membership
      .mockResolvedValueOnce({ rows: [] }) // no block either way
      .mockResolvedValueOnce({
        rows: [{ id: 'conv-11', customer_id: 'user-123', helper_id: 'helper-1', business_id: 7 }],
      });

    const res = await request(buildApp())
      .post('/api/messages/conversations')
      .send({ helperId: 'helper-1', businessId: 7 });

    expect(res.status).toBe(200);
    expect(res.body.id).toBe('conv-11');
  });
});
