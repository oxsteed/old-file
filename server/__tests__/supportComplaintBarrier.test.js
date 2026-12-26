'use strict';

// Review P1-3-F08 / P1-17-F01: the complaint barrier on the support-ticket
// entry point. A 'dispute'-category support request about a job with a
// signed work agreement and no warranty claim is refused server-side (409
// warranty_claim_required) so the parties use the agreement first. Other
// categories, non-parties, and jobs with a claim pass through.

const express = require('express');
const request = require('supertest');
const { mockQuery, resetMocks } = require('./setup');
const { errorHandler } = require('../middleware/errorHandler');

jest.mock('../services/supportNotificationService', () => ({
  scheduleSupportMessageNotifications: jest.fn(),
}));

const supportController = require('../controllers/supportController');

const USER_ID = '00000000-0000-4000-8000-000000000111';
const JOB_ID = '00000000-0000-4000-8000-000000000222';
const AGREEMENT_ID = '00000000-0000-4000-8000-000000000333';

function buildApp() {
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    req.user = { id: USER_ID, role: 'customer', email: 'customer@example.com' };
    next();
  });
  app.post('/api/support/request', supportController.submitSupportRequest);
  app.use(errorHandler);
  return app;
}

const baseBody = (overrides = {}) => ({
  name: 'Test Customer',
  email: 'customer@example.com',
  subject: 'Work complaint',
  message: 'The helper did poor work on my kitchen repair.',
  category: 'dispute',
  job_id: JOB_ID,
  ...overrides,
});

// Authenticated user: no email-link lookup, so the first query is the gate.
// One Case (Phase 2): the door writes a case through createSupportCase.
function mockTicketInsert() {
  mockQuery
    .mockResolvedValueOnce({ rows: [] }) // BEGIN
    .mockResolvedValueOnce({
      rows: [{ id: 'case-1', case_number: 1001, status: 'open', priority: 'high', created_at: new Date().toISOString() }],
    })
    .mockResolvedValueOnce({ rows: [{ id: 'message-1' }] }) // first message on the case thread
    .mockResolvedValueOnce({ rows: [] }) // message-count update
    .mockResolvedValueOnce({ rows: [] }); // COMMIT
}

beforeEach(() => {
  resetMocks();
  jest.clearAllMocks();
});

const flush = async () => {
  for (let i = 0; i < 10; i += 1) await new Promise((resolve) => setImmediate(resolve));
};

test('new-ticket email orders on-call admins first before the cap (N4)', async () => {
  // N4: the 25-admin cap used to apply to an unordered set, so a busy
  // night could spend every slot on off-duty admins while the on-call
  // admin got no email. The ORDER BY must come before the LIMIT.
  mockQuery.mockResolvedValueOnce({ rows: [{ id: JOB_ID }] }); // G18-A17 job-link party check
  mockTicketInsert();

  const res = await request(buildApp()).post('/api/support/request').send(baseBody({ category: 'billing' }));

  expect(res.status).toBe(201);
  await flush(); // emailAdminsNewTicket is fire-and-forget
  const lookup = mockQuery.mock.calls.find(([sql]) => /FROM users u/.test(sql) && /admin_notification_prefs/.test(sql));
  expect(lookup).toBeTruthy();
  expect(lookup[0]).toContain('ORDER BY COALESCE(p.safety_on_call, FALSE) DESC, u.id');
  expect(lookup[0].indexOf('ORDER BY')).toBeLessThan(lookup[0].indexOf('LIMIT'));
});

test('dispute ticket is refused when a signed agreement has no warranty claim', async () => {
  mockQuery
    .mockResolvedValueOnce({ rows: [{ id: JOB_ID }] }) // G18-A17 job-link party check
    .mockResolvedValueOnce({ rows: [{ id: JOB_ID }] }) // barrier party check
    .mockResolvedValueOnce({ rows: [{ id: AGREEMENT_ID }] }) // signed agreement
    .mockResolvedValueOnce({ rows: [] }); // no warranty claim

  const res = await request(buildApp()).post('/api/support/request').send(baseBody());

  expect(res.status).toBe(409);
  expect(res.body.code).toBe('warranty_claim_required');
  expect(res.body.fields.agreement_id).toBe(AGREEMENT_ID);
  expect(mockQuery.mock.calls.some(([sql]) => /INSERT INTO support_conversations/.test(sql))).toBe(false);
});

test('dispute ticket is accepted once a warranty claim exists', async () => {
  mockQuery
    .mockResolvedValueOnce({ rows: [{ id: JOB_ID }] }) // G18-A17 job-link party check
    .mockResolvedValueOnce({ rows: [{ id: JOB_ID }] }) // barrier party check
    .mockResolvedValueOnce({ rows: [{ id: AGREEMENT_ID }] })
    .mockResolvedValueOnce({ rows: [{ id: 'claim-1' }] });
  mockTicketInsert();

  const res = await request(buildApp()).post('/api/support/request').send(baseBody());

  expect(res.status).toBe(201);
  expect(res.body.ticket_id).toBe('case-1');
  expect(res.body.case_id).toBe('case-1');
  const insertCall = mockQuery.mock.calls.find(([sql]) => /INSERT INTO support_conversations/.test(sql));
  expect(insertCall).toBeTruthy();
  // The job link is a first-class case link now, mirrored in metadata.
  expect(insertCall[1][9]).toBe('job');
  expect(insertCall[1][10]).toBe(JOB_ID);
  expect(JSON.parse(insertCall[1][11]).job_id).toBe(JOB_ID);
});

test('non-dispute categories pass through and still record the job link', async () => {
  // The complaint gate only runs for the 'dispute' category; billing
  // questions about the job are legitimate support traffic. G18-A17: the
  // job link itself is party-checked in every category, and this caller
  // is a party, so the link is recorded.
  mockQuery.mockResolvedValueOnce({ rows: [{ id: JOB_ID }] }); // job-link party check
  mockTicketInsert();

  const res = await request(buildApp())
    .post('/api/support/request')
    .send(baseBody({ category: 'billing' }));

  expect(res.status).toBe(201);
  expect(res.body.job_linked).toBe(true);
  const insertCall = mockQuery.mock.calls.find(([sql]) => /INSERT INTO support_conversations/.test(sql));
  expect(JSON.parse(insertCall[1][11]).job_id).toBe(JOB_ID);
});

test('tickets from non-parties are not gated and carry no job link', async () => {
  mockQuery
    .mockResolvedValueOnce({ rows: [] }) // G18-A17: not a party, link dropped
    .mockResolvedValueOnce({ rows: [] }); // barrier party check
  mockTicketInsert();

  const res = await request(buildApp()).post('/api/support/request').send(baseBody());

  expect(res.status).toBe(201);
  expect(res.body.job_linked).toBe(false);
  expect(mockQuery.mock.calls.some(([sql]) => /FROM work_agreements/.test(sql))).toBe(false);
  const insertCall = mockQuery.mock.calls.find(([sql]) => /INSERT INTO support_conversations/.test(sql));
  expect(insertCall[1][9]).toBeNull();
  expect(JSON.parse(insertCall[1][11]).job_id).toBeUndefined();
});

test('tickets without a job link are unaffected', async () => {
  mockTicketInsert();

  const res = await request(buildApp())
    .post('/api/support/request')
    .send(baseBody({ job_id: undefined, category: 'dispute' }));

  expect(res.status).toBe(201);
  expect(mockQuery.mock.calls.some(([sql]) => /FROM work_agreements/.test(sql))).toBe(false);
});
