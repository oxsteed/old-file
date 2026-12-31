'use strict';

// Exact route entry points, all database/notification effects mocked by setup.
// This mock does not change the source activation gate or runtime environment.
jest.mock('../security/userContactReadActivation', () => ({ encryptedReads: true }));
const express = require('express');
const request = require('supertest');
const { mockQuery, resetMocks } = require('./setup');
const { userContactColumns, generateUserId } = require('../security/contactFields');
const { sendOTPEmail, sendPasswordResetEmail } = require('../utils/email');
const { sendOTPSMS } = require('../utils/sms');
const authRoutes = require('../routes/auth');
const { errorHandler } = require('../middleware/errorHandler');

const email = 'contact@example.test';
const phone = '+15550100';
const makeRow = () => { const { email: _e, phone: _p, ...row } = userContactColumns(generateUserId(), { email, phone }); return { ...row, phone_verified: true, email_verified: true, phone_number: phone, preferred_language: 'en', role: 'customer', is_active: true }; };
function app() { const a = express(); a.use(express.json()); a.use('/api/auth', authRoutes); a.use(errorHandler); return a; }
const post = (path, body) => request(app()).post(`/api/auth/${path}`).send(body);
function assertLookup(row, sql, params, { alias = '' } = {}) {
  const qualifier = alias ? `${alias}.` : '';
  expect(sql).toContain(`${qualifier}email_blind_index = $1`);
  expect(sql).toContain(`${qualifier}deleted_at IS NULL`);
  expect(sql).not.toMatch(/\b(?:u\.)?email\s*[=,]|\b(?:u\.)?phone\s*[=,]/i);
  expect(params).toEqual([row.email_blind_index]);
}
beforeEach(() => { resetMocks(); sendOTPEmail.mockClear(); sendPasswordResetEmail.mockClear(); sendOTPSMS.mockClear(); });

test('OTP delivers only to actual current encrypted contact, never caller phone; verified SMS retained', async () => {
  const row = makeRow();
  mockQuery.mockResolvedValueOnce({ rows: [row] }).mockResolvedValueOnce({ rows: [{ id: row.id }] });
  const res = await post('request-otp', { email: email.toUpperCase(), phone: '+15559999', channel: 'sms' });
  expect(res.status).toBe(200);
  assertLookup(row, ...mockQuery.mock.calls[0]);
  expect(mockQuery.mock.calls[0][0]).toContain('phone_encrypted');
  expect(sendOTPSMS).toHaveBeenCalledWith(phone, expect.stringMatching(/^\d{6}$/));
  expect(sendOTPEmail).not.toHaveBeenCalled();
});

test('SMS cannot verify an unverified email in strict mode', async () => {
  const row = { ...makeRow(), email_verified: false };
  mockQuery.mockResolvedValueOnce({ rows: [row] }).mockResolvedValueOnce({ rows: [{ id: row.id }] });
  const result = await post('request-otp', { email, channel: 'sms' });
  expect(result.status).toBe(200);
  expect(sendOTPSMS).not.toHaveBeenCalled();
  expect(sendOTPEmail).toHaveBeenCalledWith(email, expect.stringMatching(/^\d{6}$/), 'en');
});

test('verified number differs from canonical phone: actual account email used, no SMS', async () => {
  const row = { ...makeRow(), phone_number: '+15550101' };
  mockQuery.mockResolvedValueOnce({ rows: [row] }).mockResolvedValueOnce({ rows: [{ id: row.id }] });
  const res = await post('request-otp', { email, channel: 'sms' });
  expect(res.status).toBe(200);
  expect(sendOTPSMS).not.toHaveBeenCalled();
  expect(sendOTPEmail).toHaveBeenCalledWith(email, expect.stringMatching(/^\d{6}$/), 'en');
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
  mockQuery.mockResolvedValueOnce({ rows: [row] }).mockResolvedValueOnce({ rows: [{ id: row.id }] });
  const res = await post('forgot-password', { email });
  expect(res.status).toBe(200);
  assertLookup(row, ...mockQuery.mock.calls[0]);
  expect(sendPasswordResetEmail).toHaveBeenCalledWith(email, expect.stringContaining('/reset-password/'), 'en');
  expect(JSON.stringify(res.body)).not.toContain(row.email_blind_index);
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
