'use strict';

const express = require('express');
const request = require('supertest');
const { mockQuery, resetMocks } = require('./setup');
const { errorHandler } = require('../middleware/errorHandler');
const { submitAppReport } = require('../controllers/settingsPrivacyController');

function buildApp() {
  const app = express();
  app.use(express.json());
  app.post('/api/settings/app-report', (req, _res, next) => {
    req.id = 'test-request-id';
    req.user = {
      id: 'user-123',
      first_name: 'Emile',
      last_name: 'Philippe',
      email: 'emile@example.com',
      preferred_language: 'en',
    };
    next();
  }, submitAppReport);
  app.use(errorHandler);
  return app;
}

beforeEach(() => {
  resetMocks();
});

describe('settings app report endpoint', () => {
  test('creates a support case with mobile trace metadata', async () => {
    // One Case: BEGIN, case insert, first-message insert, count
    // update, COMMIT (createSupportCase inside the transaction).
    mockQuery
      .mockResolvedValueOnce({ rows: [], rowCount: 0 })
      .mockResolvedValueOnce({ rows: [{ id: 'case-1', case_number: 100, status: 'open', priority: 'normal', created_at: new Date() }], rowCount: 1 })
      .mockResolvedValueOnce({ rows: [{ id: 'message-1' }], rowCount: 1 })
      .mockResolvedValueOnce({ rows: [], rowCount: 1 })
      .mockResolvedValueOnce({ rows: [], rowCount: 0 });

    const res = await request(buildApp())
      .post('/api/settings/app-report')
      .set('X-OxSteed-App-Version', '1.0.0')
      .set('X-OxSteed-Build', '122')
      .set('X-OxSteed-Git-SHA', 'abc123')
      .send({ details: 'The Settings export button failed.', platform: 'ios' });

    expect(res.status).toBe(201);
    expect(res.body.ticket_id).toBe('case-1');
    expect(res.body.ticket_number).toBe('100');

    const caseInsert = mockQuery.mock.calls[1];
    expect(caseInsert[0]).toMatch(/INSERT INTO support_conversations/);
    expect(caseInsert[1][1]).toBe('user-123');
    expect(caseInsert[1][4]).toBe('iOS Settings Report - build 122');
    expect(caseInsert[1][5]).toBe('technical');
    const metadata = JSON.parse(caseInsert[1][11]);
    expect(metadata.source).toBe('ios_settings');
    expect(metadata.reporter_email).toBe('emile@example.com');

    const messageInsert = mockQuery.mock.calls[2];
    expect(messageInsert[0]).toMatch(/INSERT INTO support_conversation_messages/);
    expect(messageInsert[1][4]).toContain('The Settings export button failed.');
    expect(messageInsert[1][4]).toContain('app_version: 1.0.0');
    expect(messageInsert[1][4]).toContain('build_number: 122');
    expect(messageInsert[1][4]).toContain('git_sha: abc123');
  });

  test('rejects empty reports', async () => {
    const res = await request(buildApp())
      .post('/api/settings/app-report')
      .send({ details: '   ' });

    expect(res.status).toBe(400);
    expect(res.body.fields.details).toBe('Required');
  });

  test('replays a report without creating a second case or message', async () => {
    const clientRequestId = '11111111-1111-4111-8111-111111111111';
    mockQuery
      .mockResolvedValueOnce({ rows: [], rowCount: 0 })
      .mockResolvedValueOnce({ rows: [], rowCount: 0 })
      .mockResolvedValueOnce({ rows: [{ id: 'case-1', case_number: 100, status: 'open', priority: 'normal', created_at: new Date() }], rowCount: 1 })
      .mockResolvedValueOnce({ rows: [], rowCount: 0 });

    const res = await request(buildApp())
      .post('/api/settings/app-report')
      .set('Idempotency-Key', clientRequestId)
      .send({ details: 'The Settings export button failed.' });

    expect(res.status).toBe(200);
    expect(res.body.idempotent).toBe(true);
    expect(res.body.ticket_id).toBe('case-1');
    expect(mockQuery.mock.calls.filter(([sql]) => /INSERT INTO support_conversation_messages/.test(sql))).toHaveLength(0);
    expect(mockQuery.mock.calls.filter(([sql]) => /INSERT INTO support_conversations/.test(sql))).toHaveLength(1);
  });

  test('rejects an invalid report idempotency key', async () => {
    const res = await request(buildApp())
      .post('/api/settings/app-report')
      .set('Idempotency-Key', 'not-a-uuid')
      .send({ details: 'The Settings export button failed.' });

    expect(res.status).toBe(400);
    expect(res.body.code).toBe('validation_failed');
  });
});
