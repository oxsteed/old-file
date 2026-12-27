'use strict';
jest.mock('../security/userContactReadActivation', () => ({ encryptedReads: true }));
jest.mock('../services/webPushService', () => ({ isConfigured: jest.fn().mockReturnValue(false), sendToUser: jest.fn() }));
jest.mock('../services/mobilePushService', () => ({ isConfigured: jest.fn().mockReturnValue(false), sendToUser: jest.fn() }));
jest.mock('expo-server-sdk', () => { const Expo = jest.fn(); Expo.isExpoPushToken = jest.fn().mockReturnValue(false); return { Expo }; });
jest.mock('../utils/emailTemplate', () => ({ renderOxSteedEmail: jest.fn(() => ({ html: '<p>synthetic</p>', text: 'synthetic' })) }));
const { mockQuery, resetMocks } = require('./setup');
const { userContactColumns, generateUserId } = require('../security/contactFields');
const { sendEmail } = require('../utils/email');
const { sendNotification } = require('../services/notificationService');
const { processSingleUserDigest } = require('../jobs/emailDigestBatch');
const { privacyInvoiceExportQuery } = require('../services/privacyInvoiceExportQuery');
const email = 'notice@example.test';
function row() { const { email: _e, phone: _p, ...data } = userContactColumns(generateUserId(), { email, phone: null }); return { ...data, preferred_language: 'en', first_name: 'Synthetic', in_app_payment_failed: true, email_payment_failed: true, web_push_enabled: false }; }
beforeEach(() => { resetMocks(); sendEmail.mockClear(); sendEmail.mockResolvedValue({ success: true, id: 'fixture' }); });
function notification(userId, extra = {}) { return sendNotification({ userId, type: 'payment_failed', title: 'Fixture payment failure', body: 'Synthetic notice', idempotencyKey: 'fixture-key', pushChannel: false, ...extra }); }

test('central notification sends only the authenticated encrypted destination; no storage metadata in result', async () => {
  const user = row();
  mockQuery.mockResolvedValueOnce({ rows: [user] }).mockResolvedValueOnce({ rows: [{ id: 'notif-fixture' }] });
  const result = await notification(user.id);
  expect(result.success).toBe(true);
  expect(result.delivered.email).toBe(true);
  expect(sendEmail).toHaveBeenCalledWith(expect.objectContaining({ to: email }));
  expect(mockQuery.mock.calls[0][0]).toContain('u.email_encrypted, u.email_blind_index');
  expect(JSON.stringify(result)).not.toContain(user.email_blind_index);
});

test('corrupt email leaves durable in-app notification, eligible email failure and retry, not false sent', async () => {
  const user = { ...row(), email_encrypted: 'bad', email: 'stale@example.test' };
  mockQuery.mockResolvedValueOnce({ rows: [user] }).mockResolvedValueOnce({ rows: [{ id: 'notif-fixture' }] });
  const result = await notification(user.id);
  expect(result).toEqual(expect.objectContaining({ success: false, error: 'User contact read unavailable', notificationId: 'notif-fixture', delivered: expect.objectContaining({ inApp: true, email: false }) }));
  expect(sendEmail).not.toHaveBeenCalled();
  expect(mockQuery.mock.calls.some(([q]) => q.includes('SET is_email_sent = true'))).toBe(false);
  resetMocks();
  mockQuery.mockResolvedValueOnce({ rows: [user] }).mockResolvedValueOnce({ rows: [{ id: 'notif-fixture' }] });
  const inAppOnly = await notification(user.id, { emailChannel: false });
  expect(inAppOnly.success).toBe(true);
  expect(inAppOnly.delivered).toEqual(expect.objectContaining({ inApp: true, email: false }));
  expect(sendEmail).not.toHaveBeenCalled();
});

test('digest sends exact encrypted canonical address; corrupt row does not send, purge or mark queued items delivered', async () => {
  const user = row();
  mockQuery.mockResolvedValueOnce({ rows: [user] }).mockResolvedValueOnce({ rows: [{ id: 4, title: 'Fixture', body: 'Fixture', created_at: new Date().toISOString() }] });
  expect(await processSingleUserDigest(user.id, 'daily')).toBe(true);
  expect(sendEmail).toHaveBeenCalledWith(expect.objectContaining({ to: email }));
  resetMocks(); sendEmail.mockClear();
  mockQuery.mockResolvedValueOnce({ rows: [{ ...user, email_encrypted: 'bad', email: 'stale@example.test' }] });
  expect(await processSingleUserDigest(user.id, 'daily')).toBe(false);
  expect(sendEmail).not.toHaveBeenCalled();
  expect(mockQuery).toHaveBeenCalledTimes(1);
});

test('privacy invoice export uses one legacy binding and two strict bindings with verified identity only', () => {
  const legacy = privacyInvoiceExportQuery('fixture-id', null, false);
  expect(legacy.params).toEqual(['fixture-id']);
  expect(legacy.sql).toContain('user_id::text = $1 OR lower(client_email) = lower((SELECT email FROM users WHERE id::text = $1))');
  const strict = privacyInvoiceExportQuery('fixture-id', { email }, true);
  expect(strict.params).toEqual(['fixture-id', email]);
  expect(strict.sql).toContain('user_id::text = $1 OR lower(client_email) = lower($2)');
  expect(strict.sql).not.toContain('FROM users');
});

test('privacy password/code verification uses actual account encrypted destination before writes', async () => {
  process.env.EXPORT_VERIFICATION_SECRET = 'synthetic-export-verification-secret';
  const express = require('express');
  const request = require('supertest');
  const bcrypt = require('bcrypt');
  const { generateTokens } = require('../middleware/auth');
  const { sendOTPEmail } = require('../utils/email');
  const user = { ...row(), role: 'customer', is_active: true };
  const password_hash = await bcrypt.hash('fixture-password', 4);
  const a = express(); a.use(express.json()); a.use('/api/privacy', require('../routes/privacy'));
  const token = generateTokens({ id: user.id, role: user.role, email }).accessToken;
  sendOTPEmail.mockClear();
  mockQuery.mockResolvedValueOnce({ rows: [user] }).mockResolvedValueOnce({ rows: [{ ...user, password_hash }] });
  const result = await request(a).post('/api/privacy/export/verification/request').set('Authorization', `Bearer ${token}`).send({ password: 'fixture-password' });
  expect(result.status).toBe(200);
  expect(sendOTPEmail).toHaveBeenCalledWith(email, expect.stringMatching(/^\d{6}$/), 'en');
  expect(mockQuery.mock.calls[1][0]).toContain('email_encrypted, email_blind_index');
  expect(result.body.emailHint).not.toBe(email);
  resetMocks(); sendOTPEmail.mockClear();
  mockQuery.mockResolvedValueOnce({ rows: [user] }).mockResolvedValueOnce({ rows: [{ ...user, password_hash, email_encrypted: 'bad' }] });
  const failed = await request(a).post('/api/privacy/export/verification/request').set('Authorization', `Bearer ${token}`).send({ password: 'fixture-password' });
  expect(failed.status).toBe(500);
  expect(mockQuery).toHaveBeenCalledTimes(2);
  expect(sendOTPEmail).not.toHaveBeenCalled();
});
