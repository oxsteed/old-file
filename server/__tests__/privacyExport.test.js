'use strict';

const { mockQuery, resetMocks } = require('./setup');

// The careers section has its own real-database coverage
// (careers.db.test.js); here it is stubbed so the mocked query order of
// the core export stays stable.
jest.mock('../services/careers/privacy', () => ({
  exportData: jest.fn().mockResolvedValue({ careers: { applications: [] } }),
  erase: jest.fn().mockResolvedValue({}),
}));
// Customer 360 sections have real-database coverage (customer360Privacy.db.test.js).
jest.mock('../services/customer360Privacy', () => ({
  exportData: jest.fn().mockResolvedValue({ customer360_records: {} }),
  erase: jest.fn().mockResolvedValue({}),
  categories: jest.fn().mockResolvedValue([]),
}));
jest.mock('../services/access/privacy', () => ({
  exportData: jest.fn().mockResolvedValue({
    progressive_access_requests: [],
    progressive_access_grants: [],
    progressive_access_decisions: [],
  }),
  revokeForDeletion: jest.fn().mockResolvedValue({ revokedGrants: 0 }),
}));

// L3: export verification HMAC fails closed without a dedicated secret.
process.env.EXPORT_VERIFICATION_SECRET = 'test-export-verification-secret';

const express = require('express');
const request = require('supertest');
const jwt = require('jsonwebtoken');
const bcrypt = require('bcrypt');
const crypto = require('crypto');
const privacyRoutes = require('../routes/privacy');
const tokenRevocationService = require('../services/tokenRevocationService');
const { sendOTPEmail } = require('../utils/email');

const USER_ID = '7e3c0d42-54b8-4c0b-8c5c-1d8e9f0a1234';

function buildApp() {
  const app = express();
  app.use(express.json());
  app.use('/api/privacy', privacyRoutes);
  return app;
}

function authHeader() {
  const token = jwt.sign(
    { typ: 'access', sid: 'test-session',  id: USER_ID, email: 'export@example.com', role: 'customer' },
    process.env.JWT_SECRET,
    { algorithm: 'HS256' },
  );
  return `Bearer ${token}`;
}

function binaryParser(response, callback) {
  const chunks = [];
  response.on('data', (chunk) => chunks.push(Buffer.from(chunk)));
  response.on('end', () => callback(null, Buffer.concat(chunks)));
}

function zipEntry(buffer, filename) {
  const end = buffer.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  if (end < 0) throw new Error('Missing ZIP end record');
  let cursor = buffer.readUInt32LE(end + 16);
  for (let i = 0; i < buffer.readUInt16LE(end + 10); i += 1) {
    const method = buffer.readUInt16LE(cursor + 10);
    const size = buffer.readUInt32LE(cursor + 20);
    const nameLength = buffer.readUInt16LE(cursor + 28);
    const extraLength = buffer.readUInt16LE(cursor + 30);
    const commentLength = buffer.readUInt16LE(cursor + 32);
    const local = buffer.readUInt32LE(cursor + 42);
    const name = buffer.toString('utf8', cursor + 46, cursor + 46 + nameLength);
    if (name === filename) {
      const start = local + 30 + buffer.readUInt16LE(local + 26) + buffer.readUInt16LE(local + 28);
      const bytes = buffer.subarray(start, start + size);
      return (method === 8 ? require('node:zlib').inflateRawSync(bytes) : bytes).toString('utf8');
    }
    cursor += 46 + nameLength + extraLength + commentLength;
  }
  throw new Error(`Missing ZIP entry ${filename}`);
}

function hashVerificationValue(value) {
  // Mirrors the server's hashExportVerificationValue (L3: dedicated secret).
  return crypto.createHmac('sha256', process.env.EXPORT_VERIFICATION_SECRET).update(String(value)).digest('hex');
}

beforeEach(() => {
  resetMocks();
  tokenRevocationService.isRevoked.mockResolvedValue(false);
  sendOTPEmail.mockClear();
});

describe('privacy export verification', () => {
  test('requires the current password before sending a code', async () => {
    mockQuery.mockResolvedValueOnce({ rows: [{
      id: USER_ID,
      first_name: 'Export',
      last_name: 'Tester',
      email: 'export@example.com',
      role: 'customer',
      is_active: true,
      email_verified: true,
    }] });

    const response = await request(buildApp())
      .post('/api/privacy/export/verification/request')
      .set('Authorization', authHeader())
      .send({ password: 'wrong-password' });

    expect(response.status).toBe(401);
    expect(response.body).toMatchObject({ code: 'EXPORT_PASSWORD_INVALID' });
    expect(sendOTPEmail).not.toHaveBeenCalled();
  });

  test('issues a challenge and exchanges the emailed code for one-use export authorization', async () => {
    const passwordHash = await bcrypt.hash('correct-password', 4);
    mockQuery
      // authenticate, password lookup, remove older challenge, insert challenge
      .mockResolvedValueOnce({ rows: [{ id: USER_ID, email: 'export@example.com', role: 'customer', is_active: true }] })
      .mockResolvedValueOnce({ rows: [{ email: 'export@example.com', password_hash: passwordHash, preferred_language: 'en' }] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] });

    const start = await request(buildApp())
      .post('/api/privacy/export/verification/request')
      .set('Authorization', authHeader())
      .send({ password: 'correct-password' });

    expect(start.status).toBe(200);
    expect(start.body.challengeToken).toMatch(/^[a-f0-9]{64}$/);
    expect(start.body.emailHint).toBe('ex***@example.com');
    expect(sendOTPEmail).toHaveBeenCalledWith('export@example.com', expect.stringMatching(/^\d{6}$/), 'en');

    const code = sendOTPEmail.mock.calls[0][1];
    mockQuery
      // authenticate, challenge lookup, mark challenge verified
      .mockResolvedValueOnce({ rows: [{ id: USER_ID, email: 'export@example.com', role: 'customer', is_active: true }] })
      .mockResolvedValueOnce({ rows: [{
        id: 'challenge-1',
        code_hash: hashVerificationValue(code),
        expires_at: new Date(Date.now() + 5 * 60 * 1000),
        attempts: 0,
        locked_until: null,
        verified_at: null,
        consumed_at: null,
      }] })
      .mockResolvedValueOnce({ rows: [{ id: 'challenge-1' }] }); // lock/expiry claim UPDATE ... RETURNING

    const verify = await request(buildApp())
      .post('/api/privacy/export/verification/verify')
      .set('Authorization', authHeader())
      .send({ challengeToken: start.body.challengeToken, code });

    expect(verify.status).toBe(200);
    expect(verify.body.exportToken).toMatch(/^[a-f0-9]{64}$/);
    expect(verify.body.exportToken).not.toBe(start.body.challengeToken);
    const claimCall = mockQuery.mock.calls.find(([sql]) =>
      /UPDATE privacy_export_verifications/.test(sql) && /export_token_hash/.test(sql));
    expect(claimCall[0]).toMatch(/locked_until IS NULL OR locked_until <= NOW\(\)/);
    expect(claimCall[0]).toMatch(/expires_at > NOW\(\)/);
  });

  test('rejects direct export requests without a verified export token', async () => {
    mockQuery.mockResolvedValueOnce({ rows: [{
      id: USER_ID,
      first_name: 'Export',
      last_name: 'Tester',
      email: 'export@example.com',
      role: 'customer',
      is_active: true,
      email_verified: true,
    }] });

    const response = await request(buildApp())
      .get('/api/privacy/export')
      .set('Authorization', authHeader());

    expect(response.status).toBe(403);
    expect(response.body).toMatchObject({ code: 'EXPORT_VERIFICATION_REQUIRED' });
    expect(mockQuery.mock.calls.some(([sql]) => sql.includes('job_creation_requests'))).toBe(false);
  });
});

describe('GET /api/privacy/export', () => {
  test('exports data using the current users and jobs schema', async () => {
    mockQuery
      // authenticate
      .mockResolvedValueOnce({ rows: [{
        id: USER_ID,
        first_name: 'Export',
        last_name: 'Tester',
        email: 'export@example.com',
        role: 'customer',
        is_active: true,
        email_verified: false,
      }] })
      // verified export authorization
      .mockResolvedValueOnce({ rows: [{ id: 'verification-1' }] })
      // export sections
      .mockResolvedValueOnce({ rows: [{ id: USER_ID, first_name: 'Export', last_name: 'Tester' }] })
      .mockResolvedValueOnce({ rows: [{ id: 'job-1', client_id: USER_ID }] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] })
      // consume export authorization
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [{ job_id: 'job-1', created_at: '2026-12-25T00:00:00Z', match_count: 3, notify_count: null,
        client_request_id: 'do-not-export', request_hash: 'do-not-export' }] })
      .mockResolvedValueOnce({ rows: [] }) // buyer parcel export
      .mockResolvedValueOnce({ rows: [] }) // buyer parcel quantities
      .mockResolvedValueOnce({ rows: [] }) // subject-only actor evidence
      .mockResolvedValueOnce({ rows: [] }) // subject-only seller acceptance
      .mockResolvedValueOnce({ rows: [{ started: false }] })
      .mockResolvedValueOnce({ rows: [{ id: 'verification-1' }] });

    const response = await request(buildApp())
      .get('/api/privacy/export')
      .set('Authorization', authHeader())
      .set('X-Export-Verification-Token', 'a'.repeat(64))
      .buffer(true)
      .parse(binaryParser);

    expect(response.status).toBe(200);
    expect(response.headers['content-type']).toMatch(/application\/zip/);
    expect(response.headers['content-disposition']).toMatch(/oxsteed-data-export-.*\.zip/);
    expect(Buffer.isBuffer(response.body)).toBe(true);
    expect(response.body.subarray(0, 2).toString()).toBe('PK');

    const data = JSON.parse(zipEntry(response.body, 'data.json'));
    expect(data.job_creation_requests).toEqual([{ job_id: 'job-1', created_at: '2026-12-25T00:00:00Z', match_count: 3, notify_count: null }]);
    const ledgerCsv = zipEntry(response.body, 'job_creation_requests.csv');
    expect(ledgerCsv).toContain('"job_id","created_at","match_count","notify_count"');
    expect(ledgerCsv).toContain('"job-1"');
    expect(ledgerCsv).not.toContain('do-not-export');
    const ledgerQuery = mockQuery.mock.calls.find(([sql]) => sql.includes('FROM job_creation_requests'));
    expect(ledgerQuery[0]).toContain('WHERE client_id=$1');
    expect(ledgerQuery[1]).toEqual([USER_ID]);
    expect(ledgerQuery[0]).not.toMatch(/client_request_id|request_hash/);

    const exportSql = mockQuery.mock.calls.slice(2).map(([sql]) => sql).join('\n');
    expect(exportSql).toContain('first_name');
    expect(exportSql).toContain('client_id');
    expect(exportSql).toContain('assigned_helper_id');
    expect(exportSql).not.toContain('customer_id = $1');
    expect(exportSql).not.toContain('FROM users WHERE id = $1');
  });

  test('returns a stable error code and request ID when export storage fails', async () => {
    mockQuery
      .mockResolvedValueOnce({ rows: [{
        id: USER_ID,
        first_name: 'Export',
        last_name: 'Tester',
        email: 'export@example.com',
        role: 'customer',
        is_active: true,
        email_verified: false,
      }] })
      .mockResolvedValueOnce({ rows: [{ id: 'verification-1' }] })
      .mockRejectedValueOnce(Object.assign(new Error('column "name" does not exist'), { code: '42703' }));

    const response = await request(buildApp())
      .get('/api/privacy/export')
      .set('Authorization', authHeader())
      .set('X-Export-Verification-Token', 'a'.repeat(64))
      .set('X-Request-ID', 'export-test-request');

    expect(response.status).toBe(500);
    expect(response.body).toMatchObject({
      code: 'DATA_EXPORT_FAILED',
      error: 'Failed to export data. Please try again.',
      requestId: 'export-test-request',
    });
  });
});

describe('GET /api/privacy/export (extended sections)', () => {
  test('includes credit, food, subscription, business, helper, and notification sections', async () => {
    const savedEnv = process.env.NODE_ENV;
    process.env.NODE_ENV = 'production';
    try {
      mockQuery
        .mockResolvedValueOnce({ rows: [{ id: USER_ID, first_name: 'Export', last_name: 'Tester', email: 'export@example.com', role: 'customer', is_active: true, email_verified: false }] })
        .mockResolvedValueOnce({ rows: [{ id: 'verification-1' }] })
        .mockResolvedValueOnce({ rows: [{ id: USER_ID, first_name: 'Export' }] })
        .mockResolvedValueOnce({ rows: [] })
        .mockResolvedValueOnce({ rows: [] })
        .mockResolvedValueOnce({ rows: [] })
        .mockResolvedValueOnce({ rows: [] })
        .mockResolvedValueOnce({ rows: [{ review_required:false,over_limit:false,rows:[] }] })
        .mockResolvedValueOnce({ rows: [] })
        .mockResolvedValueOnce({ rows: [] })
        .mockResolvedValueOnce({ rows: [{ id: 1, account_type: 'customer_wallet' }] })
        .mockResolvedValueOnce({ rows: [{ id: 'tx-1', transaction_type: 'load' }] })
        .mockResolvedValueOnce({ rows: [{ id: 5, status: 'completed' }] })
        .mockResolvedValueOnce({ rows: [{ id: 'sub-1', status: 'active' }] })
        .mockResolvedValueOnce({ rows: [{ id: 7, business_name: 'Acme' }] })
        .mockResolvedValueOnce({ rows: [{ id: 9, tier: 'pro' }] })
        .mockResolvedValueOnce({ rows: [{ id: 11, type: 'test' }] })
        .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] }) // buyer parcel export
      .mockResolvedValueOnce({ rows: [] }) // buyer parcel quantities
      .mockResolvedValueOnce({ rows: [] }) // subject-only actor evidence
      .mockResolvedValueOnce({ rows: [] }) // subject-only seller acceptance
      .mockResolvedValueOnce({ rows: [{ started: false }] })
        .mockResolvedValueOnce({ rows: [{ id: 'verification-1' }] });

      const response = await request(buildApp())
        .get('/api/privacy/export')
        .set('Authorization', authHeader())
        .set('X-Export-Verification-Token', 'a'.repeat(64))
        .buffer(true)
        .parse(binaryParser);

      expect(response.status).toBe(200);
      expect(response.headers['content-type']).toMatch(/application\/zip/);

      const exportSql = mockQuery.mock.calls.map(([sql]) => String(sql)).join('\n');
      expect(exportSql).toContain('FROM oxsteed_credit_accounts');
      expect(exportSql).toContain('FROM oxsteed_credit_transactions');
      expect(exportSql).toContain('FROM food_orders');
      expect(exportSql).toContain('FROM subscriptions');
      expect(exportSql).toContain('FROM businesses');
      expect(exportSql).toContain('FROM helper_profiles');
      expect(exportSql).toContain('FROM notifications');
      // Provider secrets and tax identifiers stay out of the export.
      expect(exportSql).not.toContain('stripe_subscription_id');
      expect(exportSql).not.toContain('stripe_customer_id');
    } finally {
      process.env.NODE_ENV = savedEnv;
    }
  });
});

test('ambiguous primary message scope refuses export and does not consume verified token', async () => {
 const savedEnv=process.env.NODE_ENV;
 process.env.NODE_ENV='production';
 try {
  mockQuery.mockImplementation(async(sql)=>{
   if(sql.includes('FROM users u')&&sql.includes('LEFT JOIN businesses'))return {rows:[{id:USER_ID,email:'export@example.com',role:'customer',is_active:true,email_verified:false}]};
   if(sql.includes('FROM privacy_export_verifications'))return {rows:[{id:'verification-1'}]};
   if(sql.includes('WITH candidates AS MATERIALIZED'))return {rows:[{review_required:true,over_limit:false,rows:[]}]};
   if(sql.includes('FROM users WHERE'))return {rows:[{id:USER_ID,first_name:'Export'}]};
   return {rows:[]};
  });
  const response=await request(buildApp()).get('/api/privacy/export')
   .set('Authorization',authHeader()).set('X-Export-Verification-Token','a'.repeat(64));
  expect(response.status).toBe(409);
  expect(response.body).toMatchObject({code:'PRIMARY_MESSAGE_EXPORT_SCOPE_REVIEW_REQUIRED'});
  expect(mockQuery.mock.calls.some(([sql])=>sql.includes('UPDATE privacy_export_verifications')&&sql.includes('consumed_at'))).toBe(false);
 }finally{process.env.NODE_ENV=savedEnv;}
});

test('enrolled subject export without separately approved reader refuses before body selection and does not consume verified token',async()=>{
 const personal=require('../security/personalDirectStrictCohort');
 expect(personal.STAGE_PERSONAL_DIRECT_STRICT_COHORT).toBe(false);
 const savedEnv=process.env.NODE_ENV;process.env.NODE_ENV='production';personal.STAGE_PERSONAL_DIRECT_STRICT_COHORT=true;
 try{
  const cid='11111111-1111-4111-8111-111111111111',mid='22222222-2222-4222-8222-222222222222';
  mockQuery.mockImplementation(async(sql)=>{
   if(sql.includes('FROM users u')&&sql.includes('LEFT JOIN businesses'))return {rows:[{id:USER_ID,email:'export@example.com',role:'customer',is_active:true,email_verified:false}]};
   if(sql.includes('FROM privacy_export_verifications'))return {rows:[{id:'verification-1'}]};
   if(sql.includes('WITH candidates AS MATERIALIZED'))return {rows:[{review_required:false,over_limit:false,rows:[{id:mid,conversation_id:cid,content:null,_marked:true}]}]};
   if(sql.includes('FROM users WHERE'))return {rows:[{id:USER_ID,first_name:'Export'}]};
   return {rows:[]};
  });
  const response=await request(buildApp()).get('/api/privacy/export').set('Authorization',authHeader()).set('X-Export-Verification-Token','a'.repeat(64));
  expect(response.status).toBe(409);expect(response.body.code).toBe('PRIMARY_MESSAGE_EXPORT_SCOPE_REVIEW_REQUIRED');
  const queries=mockQuery.mock.calls.map(([sql])=>sql);
  const candidate=queries.filter(sql=>sql.includes('WITH candidates AS MATERIALIZED'));
  expect(candidate).toHaveLength(1);expect(candidate[0]).toContain('NULL::text AS content');
  expect(candidate[0]).not.toMatch(/\bm\.content\b/);
  expect(queries.some(sql=>sql.includes('UPDATE privacy_export_verifications')&&sql.includes('consumed_at'))).toBe(false);
 }finally{personal.STAGE_PERSONAL_DIRECT_STRICT_COHORT=false;process.env.NODE_ENV=savedEnv;}
});
