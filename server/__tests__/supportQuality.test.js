'use strict';

const express = require('express');
const request = require('supertest');
const { mockQuery, resetMocks } = require('./setup');
const { errorHandler } = require('../middleware/errorHandler');
const { generateTokens } = require('../middleware/auth');

jest.mock('../services/auditService', () => ({
  logAdminAction: jest.fn().mockResolvedValue(undefined),
}));

const supportRoutes = require('../routes/support');
const { logAdminAction } = require('../services/auditService');

const ADMIN_ID = '00000000-0000-4000-8000-000000000889';

function buildApp() {
  const app = express();
  app.use(express.json());
  app.use('/api/support', supportRoutes);
  app.use(errorHandler);
  return app;
}

function adminAuthHeader() {
  const { accessToken } = generateTokens({ id: ADMIN_ID, email: 'admin@example.com', role: 'super_admin' });
  return `Bearer ${accessToken}`;
}

beforeEach(() => resetMocks());

describe('support QA review routes', () => {
  test('lists pending completed conversations without QA reviews', async () => {
    mockQuery
      .mockResolvedValueOnce({ rows: [{ id: ADMIN_ID, email: 'admin@example.com', role: 'super_admin', is_active: true }] })
      .mockResolvedValueOnce({ rows: [{ id: 'conversation-1', status: 'resolved', subject: 'Refund question' }] });

    const res = await request(buildApp())
      .get('/api/support/qa/reviews?status=pending')
      .set('Authorization', adminAuthHeader());

    expect(res.status).toBe(200);
    expect(res.body.reviews).toHaveLength(1);
    expect(mockQuery.mock.calls.find(([sql]) => String(sql).includes('qa.id IS NULL'))).toBeTruthy();
    // G18-B7: the list query must not select the customer's email at all.
    const listSql = mockQuery.mock.calls.map(([sql]) => String(sql))
      .find((sql) => sql.includes('qa.id IS NULL'));
    expect(listSql).not.toContain('customer_email');
    expect(listSql).not.toContain('cu.email');
    expect(listSql).not.toContain('guest_email');
  });

  test('rejects invalid QA scores before loading a conversation', async () => {
    mockQuery.mockResolvedValueOnce({ rows: [{ id: ADMIN_ID, email: 'admin@example.com', role: 'super_admin', is_active: true }] });

    const res = await request(buildApp())
      .post('/api/support/qa/reviews/conversation-1')
      .set('Authorization', adminAuthHeader())
      .send({ score: 101 });

    expect(res.status).toBe(400);
    expect(res.body.fields.score).toContain('0 to 100');
    expect(mockQuery.mock.calls.some(([sql]) => String(sql).includes('FROM support_conversations'))).toBe(false);
  });

  test('saves an audited QA review for a completed conversation', async () => {
    mockQuery
      .mockResolvedValueOnce({ rows: [{ id: ADMIN_ID, email: 'admin@example.com', role: 'super_admin', is_active: true }] })
      .mockResolvedValueOnce({ rows: [{ id: 'conversation-1', business_id: null, status: 'closed', subject: 'Refund question' }] })
      .mockResolvedValueOnce({ rows: [{ status: 'closed' }] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [{ id: 'qa-1', conversation_id: 'conversation-1', reviewer_id: ADMIN_ID, score: 92, notes: 'Clear and accurate.' }] });

    const res = await request(buildApp())
      .post('/api/support/qa/reviews/conversation-1')
      .set('Authorization', adminAuthHeader())
      .send({ score: 92, notes: 'Clear and accurate.' });

    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({ score: 92, notes: 'Clear and accurate.' });
    expect(logAdminAction).toHaveBeenCalledWith(expect.objectContaining({
      action: 'support_conversation_qa_review_saved',
      targetId: 'conversation-1',
      after: { score: 92, notesProvided: true },
    }));
  });

  test('G18-B7: an agent cannot QA score their own conversation', async () => {
    mockQuery
      .mockResolvedValueOnce({ rows: [{ id: ADMIN_ID, email: 'admin@example.com', role: 'super_admin', is_active: true }] })
      .mockResolvedValueOnce({ rows: [{ id: 'conversation-1', business_id: null, status: 'closed', subject: 'Refund', agent_user_id: ADMIN_ID }] });

    const res = await request(buildApp())
      .post('/api/support/qa/reviews/conversation-1')
      .set('Authorization', adminAuthHeader())
      .send({ score: 100 });

    expect(res.status).toBe(409);
    expect(mockQuery.mock.calls.some(([sql]) => String(sql).includes('INSERT INTO support_conversation_qa_reviews'))).toBe(false);
  });

  test('G18-B7: reviewer can open the completed conversation transcript', async () => {
    mockQuery
      .mockResolvedValueOnce({ rows: [{ id: ADMIN_ID, email: 'admin@example.com', role: 'super_admin', is_active: true }] })
      .mockResolvedValueOnce({ rows: [{ id: 'conversation-1', business_id: null, status: 'closed', subject: 'Refund question' }] })
      .mockResolvedValueOnce({ rows: [
        { id: 'm1', message_type: 'message', content: 'Where is my refund?', is_agent: false, sender_name: 'Casey' },
        { id: 'm2', message_type: 'message', content: 'It lands Friday.', is_agent: true, sender_name: 'Alex' },
      ] });

    const res = await request(buildApp())
      .get('/api/support/qa/reviews/conversation-1/conversation')
      .set('Authorization', adminAuthHeader());

    expect(res.status).toBe(200);
    expect(res.body.conversation).toMatchObject({ id: 'conversation-1', status: 'closed' });
    expect(res.body.messages).toHaveLength(2);
    expect(JSON.stringify(res.body)).not.toContain('@example.com');
  });

  test('G18-B7: transcript leg refuses a conversation that is not completed', async () => {
    mockQuery
      .mockResolvedValueOnce({ rows: [{ id: ADMIN_ID, email: 'admin@example.com', role: 'super_admin', is_active: true }] })
      .mockResolvedValueOnce({ rows: [{ id: 'conversation-2', business_id: null, status: 'open', subject: 'Live chat' }] });

    const res = await request(buildApp())
      .get('/api/support/qa/reviews/conversation-2/conversation')
      .set('Authorization', adminAuthHeader());

    expect(res.status).toBe(409);
    expect(mockQuery.mock.calls.some(([sql]) => String(sql).includes('support_conversation_messages'))).toBe(false);
  });
});
