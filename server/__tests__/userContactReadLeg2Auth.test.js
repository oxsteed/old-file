'use strict';

// Exact route entry points, all database/notification effects mocked by setup.
// This mock does not change the source activation gate or runtime environment.
jest.mock('../security/userContactReadActivation', () => ({ encryptedReads: true }));
const crypto = require('node:crypto');
const express = require('express');
const request = require('supertest');
const { mockQuery, resetMocks } = require('./setup');
const { userContactColumns, generateUserId } = require('../security/contactFields');
const { sendOTPEmail, sendPasswordResetEmail } = require('../utils/email');
const { sendOTPSMS } = require('../utils/sms');
const authRoutes = require('../routes/auth');
const { errorHandler } = require('../middleware/errorHandler');

const email = 'contact@example.test';
const phone = '+15550102222';
const makeRow = () => { const { email: _e, phone: _p, ...row } = userContactColumns(generateUserId(), { email, phone }); return { ...row, phone_verified: true, email_verified: true, phone_number: phone, preferred_language: 'en', role: 'customer', is_active: true, contact_credential_generation: '7' }; };
function app() { const a = express(); a.use(express.json()); a.use('/api/auth', authRoutes); a.use(errorHandler); return a; }
const post = (path, body) => request(app()).post(`/api/auth/${path}`).send(body);
function assertLookup(row, sql, params, { alias = '' } = {}) {
  const qualifier = alias ? `${alias}.` : '';
  expect(sql).toContain(`${qualifier}email_blind_index = $1`);
  expect(sql).toContain(`${qualifier}deleted_at IS NULL`);
  expect(sql).not.toMatch(/\b(?:u\.)?email\s*[=,]|\b(?:u\.)?phone\s*[=,]/i);
  expect(params).toEqual([row.email_blind_index]);
}
// The real scoped recovery guard must observe a new exact DB receipt,
// separate from a successful committed claim. Do not mock that guard itself.
function mockClaimAndRecheck(row, current = true) {
  mockQuery.mockResolvedValueOnce({ rows: [row] })
    .mockResolvedValueOnce({ rows: [{ id: row.id }] })
    .mockResolvedValueOnce({ rows: current ? [{ id: row.id }] : [] });
}
function assertRecheck(row, kind, deliveredOtp) {
  expect(mockQuery).toHaveBeenCalledTimes(3);
  const [claimSql, claim] = mockQuery.mock.calls[1];
  const [recheckSql, recheck] = mockQuery.mock.calls[2];
  expect(claimSql).toMatch(/UPDATE users/);
  expect(claimSql).toContain('contact_credential_generation = $'+(kind==='reset'?'4':'5'));
  expect(recheckSql).toMatch(/SELECT id FROM users WHERE id = \$1/);
  expect(recheckSql).toContain('contact_credential_generation = $2');
  expect(recheckSql).toContain('email_blind_index = $5 AND email_encrypted = $6');
  expect(recheckSql).toContain('is_active IS TRUE AND deleted_at IS NULL');
  expect(recheckSql).toContain('FOR SHARE');
  const expected=[row.id,row.contact_credential_generation,claim[0],claim[1],row.email_blind_index,row.email_encrypted];
  if(kind==='sms'){
    expect(recheckSql).toContain('phone_verified IS TRUE AND email_verified IS TRUE AND phone_number IS NOT DISTINCT FROM $9');
    expected.push(row.phone_blind_index,row.phone_encrypted,row.phone_number);
  }
  if(kind==='reset'){
    expect(recheckSql).toContain('reset_token = $3 AND reset_token_expires = $4::timestamptz');
    expect(recheckSql).toContain('reset_token_expires > clock_timestamp()');
    expect(claim[0]).toMatch(/^v1\.[0-9a-f]{64}$/);
  }else{
    expect(recheckSql).toContain('otp_code = $3 AND otp_expires_at = $4::timestamptz');
    expect(recheckSql).toContain('otp_expires_at > clock_timestamp()');
    expect(recheckSql).toContain('otp_locked_until IS NULL OR otp_locked_until <= clock_timestamp()');
    expect(claim[0]).toMatch(/^[0-9a-f]{64}$/);
    if(deliveredOtp) expect(claim[0]).toBe(crypto.createHmac('sha256',process.env.OTP_HMAC_SECRET||process.env.JWT_SECRET).update(deliveredOtp).digest('hex'));
  }
  expect(recheck).toEqual(expected);
}
beforeEach(() => {
  resetMocks();
  for(const provider of [sendOTPEmail,sendPasswordResetEmail,sendOTPSMS])provider.mockReset().mockResolvedValue({success:true});
});

test('OTP delivers only to actual current encrypted contact, never caller phone; verified SMS retained', async () => {
  const row = makeRow();
  mockClaimAndRecheck(row);
  const res = await post('request-otp', { email: email.toUpperCase(), phone: '+15559990000', channel: 'sms' });
  expect(res.status).toBe(200);
  assertLookup(row, ...mockQuery.mock.calls[0]);
  expect(mockQuery.mock.calls[0][0]).toContain('phone_encrypted');
  expect(sendOTPSMS).toHaveBeenCalledWith(phone, expect.stringMatching(/^\d{6}$/));
  expect(sendOTPSMS).toHaveBeenCalledTimes(1);
  assertRecheck(row,'sms',sendOTPSMS.mock.calls[0][1]);
  expect(sendOTPEmail).not.toHaveBeenCalled();
});

test('SMS cannot verify an unverified email in strict mode', async () => {
  const row = { ...makeRow(), email_verified: false };
  mockClaimAndRecheck(row);
  const result = await post('request-otp', { email, channel: 'sms' });
  expect(result.status).toBe(200);
  expect(sendOTPSMS).not.toHaveBeenCalled();
  expect(sendOTPEmail).toHaveBeenCalledWith(email, expect.stringMatching(/^\d{6}$/), 'en');
  expect(sendOTPEmail).toHaveBeenCalledTimes(1);
  assertRecheck(row,'email',sendOTPEmail.mock.calls[0][1]);
});

test('verified number differs from canonical phone: actual account email used, no SMS', async () => {
  const row = { ...makeRow(), phone_number: '+15550103333' };
  mockClaimAndRecheck(row);
  const res = await post('request-otp', { email, channel: 'sms' });
  expect(res.status).toBe(200);
  expect(sendOTPSMS).not.toHaveBeenCalled();
  expect(sendOTPEmail).toHaveBeenCalledWith(email, expect.stringMatching(/^\d{6}$/), 'en');
  expect(sendOTPEmail).toHaveBeenCalledTimes(1);
  assertRecheck(row,'email',sendOTPEmail.mock.calls[0][1]);
});

test('corrupt encrypted OTP/reset contact returns neutral response before claiming or mailing', async () => {
  const row = { ...makeRow(), email_encrypted: 'bad', email: 'plaintext@example.test' };
  mockQuery.mockResolvedValueOnce({ rows: [row] });
  const otp = await post('request-otp', { email });
  expect(otp.status).toBe(200);
  expect(otp.body).toEqual({ message: 'OTP sent' });
  expect(mockQuery).toHaveBeenCalledTimes(1);
  expect(sendOTPEmail).not.toHaveBeenCalled();
  resetMocks();
  mockQuery.mockResolvedValueOnce({ rows: [row] });
  const reset = await post('forgot-password', { email });
  expect(reset.status).toBe(200);
  expect(mockQuery).toHaveBeenCalledTimes(1);
  expect(sendPasswordResetEmail).not.toHaveBeenCalled();
});

test('reset reads exact encrypted email and sends existing link after scoped lookup', async () => {
  const row = makeRow();
  mockClaimAndRecheck(row);
  const res = await post('forgot-password', { email });
  expect(res.status).toBe(200);
  assertLookup(row, ...mockQuery.mock.calls[0]);
  expect(sendPasswordResetEmail).toHaveBeenCalledWith(email, expect.stringContaining('/reset-password/'), 'en');
  expect(sendPasswordResetEmail).toHaveBeenCalledTimes(1);
  assertRecheck(row,'reset');
  const raw = sendPasswordResetEmail.mock.calls[0][1].split('/reset-password/')[1];
  expect(mockQuery.mock.calls[1][1][0]).toBe(require('../security/bearerTokens').bearerTokenCandidates(raw,{legacyPlaintext:false})[0]);
  expect(JSON.stringify(res.body)).not.toContain(row.email_blind_index);
});

test.each([['request-otp','email'],['forgot-password','reset']])('lost committed-claim recheck on %s keeps neutral response and does not deliver',async(path,kind)=>{
  const row=makeRow();
  mockClaimAndRecheck(row,false);
  const res=await post(path,{email});
  expect(res.status).toBe(200);
  expect(res.body).toEqual(kind==='reset'?{message:'If that email exists, a reset link has been sent.'}:{message:'OTP sent'});
  assertRecheck(row,kind);
  expect(sendOTPEmail).not.toHaveBeenCalled();
  expect(sendOTPSMS).not.toHaveBeenCalled();
  expect(sendPasswordResetEmail).not.toHaveBeenCalled();
});

test('login rejects corrupted or wrong-row contact before password/session writes, no plaintext or metadata response', async () => {
  const row = { ...makeRow(), id: generateUserId(), email: 'plaintext@example.test' };
  mockQuery.mockResolvedValueOnce({ rows: [{ role: 'customer' }] }).mockResolvedValueOnce({ rows: [row] });
  const res = await post('login', { email, password: 'password' });
  expect(res.status).toBe(401);
  expect(res.body.code).toBe('auth_failed');
  assertLookup(row, ...mockQuery.mock.calls[0]);
  assertLookup(row, ...mockQuery.mock.calls[1], { alias: 'u' });
  expect(mockQuery).toHaveBeenCalledTimes(2);
  expect(JSON.stringify(res.body)).not.toContain(row.email_encrypted);
  expect(JSON.stringify(res.body)).not.toContain('plaintext@example.test');
});

test('authenticated /me returns exact contact DTO, never contact storage metadata; missing account fails', async () => {
  const row = makeRow();
  const { generateTokens } = require('../middleware/auth');
  const { accessToken } = generateTokens({ id: row.id, email, role: row.role });
  mockQuery.mockResolvedValueOnce({ rows: [row] });
  const result = await request(app()).get('/api/auth/me').set('Authorization', `Bearer ${accessToken}`);
  expect(result.status).toBe(200);
  expect(result.body.user).toEqual(expect.objectContaining({ id: row.id, email, phone }));
  expect(result.body.user).not.toHaveProperty('email_encrypted');
  expect(result.body.user).not.toHaveProperty('email_blind_index');
  expect(result.body.user).not.toHaveProperty('phone_encrypted');
  expect(result.body.user).not.toHaveProperty('phone_blind_index');
  expect(mockQuery.mock.calls[0][0]).toContain('u.deleted_at IS NULL');
  expect(mockQuery.mock.calls[0][0]).toContain('u.email_encrypted, u.email_blind_index');
  expect(mockQuery.mock.calls[0][0]).not.toMatch(/u\.(?:email|phone)\s*,/);
  resetMocks();
  const deleted = await request(app()).get('/api/auth/me').set('Authorization', `Bearer ${accessToken}`);
  expect(deleted.status).toBe(401);
});
