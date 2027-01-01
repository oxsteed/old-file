'use strict';

/**
 * P3-11-F04: the CCPA admin get-single and bulk-complete handlers must be
 * mounted, and the public intake must accept opt_out requests.
 */

const { mockQuery, resetMocks } = require('./setup');

jest.mock('../middleware/auth', () => ({
  authenticate: (req, res, next) => {
    req.user = {
      id: req.headers['x-test-user'] || 'user-1',
      role: req.headers['x-test-role'] || 'customer',
    };
    next();
  },
}));
jest.mock('../middleware/adminAuth', () => ({
  requireAdmin: (req, res, next) => {
    if (!['admin', 'super_admin'].includes(req.user?.role)) {
      return res.status(403).json({ error: 'Admin access required.' });
    }
    next();
  },
  requirePermission: () => (req, res, next) => next(),
}));

const express = require('express');
const request = require('supertest');
const crypto = require('crypto');
const legalRoutes = require('../routes/legalDocuments');

function buildApp() {
  const app = express();
  app.use(express.json());
  app.use('/api/legal', legalRoutes);
  app.use(require('../middleware/errorHandler').errorHandler);
  return app;
}

function userHeaders(userId, role) {
  const headers = {};
  if (userId) headers['x-test-user'] = userId;
  if (role) headers['x-test-role'] = role;
  return headers;
}

function applyHeaders(req, headers) {
  for (const [key, value] of Object.entries(headers)) req.set(key, value);
  return req;
}

beforeEach(resetMocks);

describe('CCPA request routes', () => {
  test('the get-single and bulk-complete routes are mounted', () => {
    const routes = legalRoutes.stack
      .filter((layer) => layer.route)
      .map((layer) => `${Object.keys(layer.route.methods).join(',').toUpperCase()} ${layer.route.path}`);
    expect(routes).toContain('GET /ccpa-requests/:requestId');
    expect(routes).toContain('GET /ccpa-requests/:requestId/download');
    expect(routes).toContain('GET /ccpa-erasure-review');
    expect(routes).toContain('POST /ccpa-requests/bulk/mark-completed');
  });

  test('GET /ccpa-requests/:requestId returns the owning user request', async () => {
    const row = {
      id: 7,
      user_id: 'user-1',
      request_type: 'opt_out',
      email: 'user@example.com',
      status: 'pending',
      submitted_at: new Date().toISOString(),
      due_at: new Date(Date.now() + 45 * 86400000).toISOString(),
      completed_at: null,
      fulfillment_date: null,
      data_provided: null,
      denial_reason: null,
      request_notes: null,
      admin_notes: null,
      fulfilled_by_id: null,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    };
    mockQuery.mockImplementation(async (text) => {
      if (String(text).includes('FROM ccpa_data_requests WHERE id = $1')) return { rows: [row] };
      return { rows: [], rowCount: 0 };
    });

    const response = await applyHeaders(
      request(buildApp()).get('/api/legal/ccpa-requests/7'),
      userHeaders('user-1', 'customer')
    );

    expect(response.status).toBe(200);
    expect(response.body.request).toMatchObject({ id: 7, requestType: 'opt_out' });
  });

  test('GET /ccpa-requests/:requestId forbids other users', async () => {
    const row = { id: 7, user_id: 'user-1', request_type: 'opt_out', due_at: new Date().toISOString() };
    mockQuery.mockImplementation(async (text) => {
      if (String(text).includes('FROM ccpa_data_requests WHERE id = $1')) return { rows: [row] };
      return { rows: [], rowCount: 0 };
    });

    const response = await applyHeaders(
      request(buildApp()).get('/api/legal/ccpa-requests/7'),
      userHeaders('user-2', 'customer')
    );

    expect(response.status).toBe(403);
  });

  test('POST /ccpa-requests/bulk/mark-completed completes requests as admin', async () => {
    mockQuery.mockImplementation(async (text, params) => {
      const sql = String(text);
      if (sql.includes('SELECT * FROM ccpa_data_requests WHERE id=$1 FOR UPDATE')) return { rows: [{ id: params[0], status: 'pending', request_type: 'access', email: 'fixture@example.invalid', data_provided: { delivery: { status: 'accepted', provider_reference: 'synthetic-receipt', accepted_at: '2026-10-25T00:00:00Z', sha256: 'a'.repeat(64) } } }] };
      if (sql.includes('UPDATE ccpa_data_requests')) return { rows: [{ id: 1 }, { id: 2 }] };
      if (sql.includes('INSERT INTO legal_audit_log')) return { rows: [] };
      return { rows: [], rowCount: 0 };
    });

    const response = await applyHeaders(
      request(buildApp())
        .post('/api/legal/ccpa-requests/bulk/mark-completed')
        .send({ requestIds: [1, 2] }),
      userHeaders('admin-1', 'super_admin')
    );

    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({ success: true, updatedCount: 2 });
    const updateCall = mockQuery.mock.calls.find(([sql]) => String(sql).includes('UPDATE ccpa_data_requests'));
    expect(String(updateCall[0])).toContain("SET status='completed'");
  });

  test('POST /ccpa-requests/bulk/mark-completed rejects non-admins', async () => {
    const response = await applyHeaders(
      request(buildApp())
        .post('/api/legal/ccpa-requests/bulk/mark-completed')
        .send({ requestIds: [1] }),
      userHeaders('user-1', 'customer')
    );

    expect(response.status).toBe(403);
  });

  test('POST /ccpa-requests accepts opt_out intake', async () => {
    mockQuery.mockImplementation(async (text, params) => {
      const sql = String(text);
      if (sql.includes('FROM ccpa_data_requests') && sql.includes('submitted_at >=')) return { rows: [] };
      if (sql.includes('INSERT INTO ccpa_data_requests')) {
        expect(params[1]).toBe('opt_out');
        return { rows: [{ id: 9, submitted_at: new Date().toISOString(), due_at: new Date().toISOString() }] };
      }
      if (sql.includes('INSERT INTO legal_audit_log')) return { rows: [] };
      return { rows: [], rowCount: 0 };
    });

    const response = await applyHeaders(
      request(buildApp())
        .post('/api/legal/ccpa-requests')
        .send({ requestType: 'opt_out', email: 'optout@example.com', requestNotes: 'Do not sell my data.' }),
      userHeaders('user-1', 'customer')
    );

    expect(response.status).toBe(201);
    expect(response.body).toMatchObject({ success: true, requestId: 9 });
  });
});

describe('CCPA access export download (Dec 2 A11, D-1104)', () => {
  const TOKEN = 'a'.repeat(64);
  const TOKEN_HASH = crypto.createHash('sha256').update(TOKEN).digest('hex');
  const CONTENT = JSON.stringify({ profile: { email: 'user@example.com' } }, null, 2);

  function mockDownloadDb({ expiresAt, tokenHash = TOKEN_HASH, requestUserId = 'user-1' } = {}) {
    mockQuery.mockImplementation(async (text) => {
      const sql = String(text);
      if (sql.includes('FROM ccpa_data_requests WHERE id = $1')) {
        return { rows: [{ id: 7, user_id: requestUserId, request_type: 'access', email: 'user@example.com', status: 'completed' }] };
      }
      if (sql.includes('FROM ccpa_data_exports')) {
        return { rows: [{
          id: 'export-1', request_id: 7, user_id: 'user-1', token_hash: tokenHash,
          content: CONTENT,
          content_sha256: crypto.createHash('sha256').update(CONTENT).digest('hex'),
          expires_at: expiresAt,
        }] };
      }
      if (sql.includes('UPDATE ccpa_data_exports')) return { rows: [{ id: 'export-1' }], rowCount: 1 };
      return { rows: [], rowCount: 0 };
    });
  }

  test('a valid token downloads the exact stored bytes as an attachment and logs the download', async () => {
    mockDownloadDb({ expiresAt: new Date(Date.now() + 3600000).toISOString() });
    const response = await applyHeaders(
      request(buildApp()).get('/api/legal/ccpa-requests/7/download').query({ token: TOKEN }),
      userHeaders('user-1', 'customer')
    );
    expect(response.status).toBe(200);
    expect(response.headers['content-disposition']).toContain('attachment');
    expect(response.headers['content-disposition']).toContain('oxsteed-privacy-data-7.json');
    expect(response.text).toBe(CONTENT);
    const updateCall = mockQuery.mock.calls.find(([sql]) => String(sql).includes('UPDATE ccpa_data_exports'));
    expect(updateCall).toBeDefined();
    // Single-use claim: only the first download wins (spec 6.5).
    expect(String(updateCall[0])).toContain('download_count = 0');
  });

  test('a wrong token is refused without revealing expiry', async () => {
    mockDownloadDb({ expiresAt: new Date(Date.now() - 1000).toISOString() });
    const response = await applyHeaders(
      request(buildApp()).get('/api/legal/ccpa-requests/7/download').query({ token: 'b'.repeat(64) }),
      userHeaders('user-1', 'customer')
    );
    expect(response.status).toBe(403);
  });

  test('an access delivery emails only a notice + link and stores the export (Dec 2 A11)', async () => {
    const { sendEmail } = require('../utils/email');
    sendEmail.mockClear();
    mockQuery.mockImplementation(async (text) => {
      const sql = String(text);
      if (sql.includes('FROM ccpa_data_requests WHERE id = $1')) {
        return { rows: [{ id: 7, user_id: '11111111-1111-4111-8111-111111111111', request_type: 'access', email: 'user@example.com', status: 'pending' }] };
      }
      if (sql.includes('FROM users WHERE id = $1')) {
        return { rows: [{ id: '11111111-1111-4111-8111-111111111111', email: 'user@example.com', preferred_language: 'en' }] };
      }
      if (sql.includes('WITH candidates AS MATERIALIZED')) return { rows: [{ review_required:false,over_limit:false,rows:[] }] };
      if (sql.includes('FROM delivery_assignment_messages')) return { rows: [{present:false}] };
      if (sql.includes('FROM payments')) return { rows: [] };
      if (sql.includes('INSERT INTO ccpa_data_exports')) return { rows: [{ id: 'export-1' }] };
      if (sql.includes('UPDATE ccpa_data_requests SET data_provided')) return { rows: [] };
      return { rows: [], rowCount: 0 };
    });

    const response = await applyHeaders(
      request(buildApp())
        .post('/api/legal/ccpa-requests/7/send-notification')
        .send({ attachData: true }),
      userHeaders('admin-1', 'super_admin')
    );

    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({ success: true });
    expect(sendEmail).toHaveBeenCalledTimes(1);
    const emailArg = sendEmail.mock.calls[0][0];
    expect(emailArg.to).toBe('user@example.com');
    // No raw data in the body: neither the HTML nor the text carries the dump.
    expect(emailArg.html).toContain('privacy/data-download?request=7&amp;token=');
    expect(emailArg.html).not.toContain('"profile"');
    expect(emailArg.text).not.toContain('"profile"');
    // The export was stored server-side as v2 ciphertext with a hashed
    // token + 24h single-use expiry (spec 6.5); plaintext never persists.
    const exportInsert = mockQuery.mock.calls.find(([sql]) => String(sql).includes('INSERT INTO ccpa_data_exports'));
    expect(exportInsert).toBeDefined();
    expect(exportInsert[1][2]).toMatch(/^[a-f0-9]{64}$/); // token_hash
    expect(exportInsert[1][3]).toMatch(/^[a-f0-9]{64}$/); // content sha256
    expect(exportInsert[1][4]).toMatch(/^v2\./); // content ciphertext, not the dump
    expect(exportInsert[1][4]).not.toContain('user@example.com');
    const ttlMs = new Date(exportInsert[1][5]).getTime() - Date.now();
    expect(ttlMs).toBeGreaterThan(23 * 3600000);
    expect(ttlMs).toBeLessThanOrEqual(24 * 3600000);
    const deliveryUpdate = mockQuery.mock.calls.find(([sql]) => String(sql).includes('UPDATE ccpa_data_requests SET data_provided'));
    const delivery = JSON.parse(deliveryUpdate[1][1]);
    expect(delivery).toMatchObject({ status: 'accepted', provider_reference: 'email-test', export_id: 'export-1' });
    expect(delivery.download_expires_at).toBeTruthy();
  });

  test('ambiguous business message scope neither stores nor sends a partial access export', async () => {
    const {sendEmail}=require('../utils/email');
    sendEmail.mockClear();
    const subject='11111111-1111-4111-8111-111111111111';
    mockQuery.mockImplementation(async(text)=>{
      const sql=String(text);
      if(sql.includes('FROM ccpa_data_requests WHERE id = $1'))return {rows:[{id:7,user_id:subject,request_type:'access',email:'user@example.com',status:'pending'}]};
      if(sql.includes('FROM users WHERE id = $1'))return {rows:[{id:subject,email:'user@example.com',preferred_language:'en'}]};
      if(sql.includes('WITH candidates AS MATERIALIZED'))return {rows:[{review_required:true,over_limit:false,rows:[]}]};
      return {rows:[],rowCount:0};
    });
    const response=await applyHeaders(request(buildApp()).post('/api/legal/ccpa-requests/7/send-notification')
      .send({attachData:true}),userHeaders('admin-1','super_admin'));
    expect(response.status).toBe(409);
    expect(response.body).toMatchObject({code:'primary_message_export_scope_review_required'});
    expect(sendEmail).not.toHaveBeenCalled();
    expect(mockQuery.mock.calls.some(([sql])=>String(sql).includes('INSERT INTO ccpa_data_exports'))).toBe(false);
  });

  test('an expired link returns 410 for a valid token', async () => {
    mockDownloadDb({ expiresAt: new Date(Date.now() - 1000).toISOString() });
    const response = await applyHeaders(
      request(buildApp()).get('/api/legal/ccpa-requests/7/download').query({ token: TOKEN }),
      userHeaders('user-1', 'customer')
    );
    expect(response.status).toBe(410);
  });

  test('only the subject user can download their own export', async () => {
    mockDownloadDb({ expiresAt: new Date(Date.now() + 3600000).toISOString() });
    const response = await applyHeaders(
      request(buildApp()).get('/api/legal/ccpa-requests/7/download').query({ token: TOKEN }),
      userHeaders('user-2', 'customer')
    );
    expect(response.status).toBe(403);
  });
});

test('scoped CCPA access delivery verifies exact current subject email before opening any message bodies',async()=>{
 const personal=require('../security/personalDirectStrictCohort'),{sendEmail}=require('../utils/email');
 expect(personal.STAGE_PERSONAL_DIRECT_STRICT_COHORT).toBe(false);sendEmail.mockClear();
 personal.STAGE_PERSONAL_DIRECT_STRICT_COHORT=true;
 try{
  const subject='11111111-1111-4111-8111-111111111111';
  mockQuery.mockImplementation(async(text)=>{
   const sql=String(text);
   if(sql.includes('FROM ccpa_data_requests WHERE id = $1'))return {rows:[{id:7,user_id:subject,request_type:'access',email:'old@example.invalid',status:'pending'}]};
   if(sql.includes('FROM users WHERE id = $1'))return {rows:[{id:subject,email:'current@example.invalid',preferred_language:'en'}]};
   return {rows:[],rowCount:0};
  });
  const response=await applyHeaders(request(buildApp()).post('/api/legal/ccpa-requests/7/send-notification').send({attachData:true}),userHeaders('admin-1','super_admin'));
  expect(response.status).toBe(409);expect(response.body.code).toBe('ccpa_subject_required');
  expect(mockQuery.mock.calls.some(([sql])=>String(sql).includes('WITH candidates AS MATERIALIZED')||String(sql).includes('INSERT INTO ccpa_data_exports'))).toBe(false);
  expect(sendEmail).not.toHaveBeenCalled();
 }finally{personal.STAGE_PERSONAL_DIRECT_STRICT_COHORT=false;}
});
