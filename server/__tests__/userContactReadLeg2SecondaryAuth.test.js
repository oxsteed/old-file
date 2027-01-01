'use strict';

jest.mock('../security/userContactReadActivation', () => ({ encryptedReads: true }));
// This fixture exercises historical broad leg-2 reads without the independent
// self-profile writer prerequisite. Select mobile's exact legacy rollback
// path; the actual profile guard must refuse the incomplete combination.
let mockMobileStrict=false;
jest.mock('../security/mobileProfileContactCohort',()=>{
  const actual=jest.requireActual('../security/mobileProfileContactCohort');
  return {...actual,enabled:()=>mockMobileStrict&&actual.enabled()};
});
jest.mock('@simplewebauthn/server', () => ({
  generateRegistrationOptions: jest.fn().mockResolvedValue({ challenge: 'registration-challenge' }),
  verifyRegistrationResponse: jest.fn(),
  generateAuthenticationOptions: jest.fn().mockResolvedValue({ challenge: 'authentication-challenge' }),
  verifyAuthenticationResponse: jest.fn(),
}));
jest.mock('../services/awsSmsProviderService', () => ({
  isEnabled: jest.fn().mockReturnValue(true),
  getConfiguration: jest.fn().mockReturnValue({ region: 'test', originationIdentity: 'test-only' }),
  sendVerificationCode: jest.fn().mockResolvedValue({ provider: 'test', messageId: 'test-only' }),
}));
jest.mock('../services/auditService', () => ({ logAdminAction: jest.fn().mockResolvedValue(undefined) }));
const { mockQuery, resetMocks } = require('./setup');
const express = require('express');
const request = require('supertest');
const { userContactColumns, generateUserId } = require('../security/contactFields');
const { generateTokens } = require('../middleware/auth');
const { requireSuperAdmin } = require('../middleware/adminAuth');
const authRoutes = require('../routes/auth');
const mobileRoutes = require('../routes/mobile');
const userPasskeyRoutes = require('../routes/userPasskeys');
const internal = require('../controllers/logisticsInternalAccessController');
const { errorHandler } = require('../middleware/errorHandler');
const sms = require('../services/awsSmsProviderService');
const adminPhone = require('../services/adminPhoneVerificationService');
const { checkAndAlertNewLogin } = require('../services/loginAlertService');
const emailService = require('../utils/email');
emailService.sendSecurityAlertEmail = jest.fn().mockResolvedValue(true);
const email = 'secondary@example.test';
const phone = '+15550100000';
function row(overrides = {}, id = generateUserId()) {
  const { email: _e, phone: _p, ...stored } = userContactColumns(id, { email, phone });
  return { ...stored, first_name: 'Synthetic', last_name: 'Contact', role: 'customer', is_active: true, email_verified: true, default_mode: 'customer', ...overrides };
}
function app() {
  const a = express(); a.use(express.json());
  a.use('/api/auth', authRoutes); a.use('/api/mobile', mobileRoutes); a.use('/api/passkeys', userPasskeyRoutes);
  a.get('/api/admin/super/logistics-internal-access', requireSuperAdmin, internal.listInternalAccessRecords);
  a.use(errorHandler); return a;
}
function authHeader(user) { return `Bearer ${generateTokens({ id: user.id, role: user.role, email }).accessToken}`; }
beforeEach(() => { resetMocks(); sms.sendVerificationCode.mockClear(); emailService.sendSecurityAlertEmail.mockClear(); });

test('passkey options use exact active blind-index lookup and do not expose contact metadata', async () => {
  const user = row();
  mockQuery.mockResolvedValueOnce({ rows: [user] }).mockResolvedValueOnce({ rows: [{ credential_id: 'fixture-key', transports: ['internal'] }] });
  const result = await request(app()).post('/api/passkeys/authentication/options').send({ email });
  expect(result.status).toBe(200);
  expect(mockQuery.mock.calls[0][0]).toContain('email_blind_index = $1 AND deleted_at IS NULL');
  expect(mockQuery.mock.calls[0][0]).not.toContain('LOWER(email)');
  expect(mockQuery.mock.calls[0][1]).toEqual([user.email_blind_index]);
  expect(result.body.options.challenge).toBe('authentication-challenge');
  expect(JSON.stringify(result.body)).not.toContain(user.email_encrypted);
  resetMocks();
  mockQuery.mockResolvedValueOnce({ rows: [{ ...user, email_encrypted: 'corrupt' }] });
  const failed = await request(app()).post('/api/passkeys/authentication/options').send({ email });
  expect(failed.status).toBe(404);
  expect(failed.body.error).toBe('No passkey sign-in available for this email.');
  expect(mockQuery).toHaveBeenCalledTimes(1);
});

test('super-admin list hydrates user_id (not credential id) and uses deterministic non-contact tie', async () => {
  const admin = row({ role: 'super_admin', totp_enabled: true });
  const employee = row({ role: 'employee' });
  mockQuery.mockResolvedValueOnce({ rows: [admin] }).mockResolvedValueOnce({ rows: [{ ...employee, user_id: employee.id, id: 'different-credential-id' }] });
  const result = await request(app()).get('/api/admin/super/logistics-internal-access').set('Authorization', authHeader(admin));
  expect(result.status).toBe(200);
  expect(result.body.records[0]).toEqual(expect.objectContaining({ user_id: employee.id, id: 'different-credential-id', email }));
  expect(result.body.records[0]).not.toHaveProperty('email_encrypted');
  expect(result.body.records[0]).not.toHaveProperty('email_blind_index');
  expect(mockQuery.mock.calls[1][0]).toContain('u.deleted_at IS NULL AND (u.role');
  expect(mockQuery.mock.calls[1][0]).toContain('LOWER(u.last_name),\n         u.id');
  expect(mockQuery.mock.calls[1][0]).not.toContain('LOWER(u.email)');
});

test('mobile profile receives known canonical contact from middleware and explicit returning projection', async () => {
  const user = row();
  const changed = row({ preferred_language: 'fr' }, user.id);
  mockQuery.mockResolvedValueOnce({ rows: [user] }).mockResolvedValueOnce({ rows: [] }).mockResolvedValueOnce({ rows: [changed] }).mockResolvedValueOnce({ rows: [] });
  const result = await request(app()).patch('/api/mobile/profile').set('Authorization', authHeader(user)).send({ preferredLanguage: 'fr' });
  expect(result.status).toBe(200);
  expect(result.body.data.profile).toEqual(expect.objectContaining({ email, phone }));
  expect(JSON.stringify(result.body)).not.toContain(user.email_encrypted);
  const sql = mockQuery.mock.calls.find(([q]) => /UPDATE users/.test(q))[0];
  expect(sql).not.toContain('RETURNING *');
  expect(sql.split('RETURNING')[1]).not.toMatch(/\b(?:email|phone)\s*,/);
});

test('strict mobile profile refuses a broad leg-2-only configuration without the independent writer prerequisite', async () => {
  const user=row();
  expect(jest.requireActual('../security/userContactRead').selfProfileContactRead.encrypted).toBe(false);
  expect(jest.requireActual('../security/mobileProfileContactCohort').enabled()).toBe(true);
  try {
    mockMobileStrict=true;
    mockQuery.mockResolvedValueOnce({rows:[user]});
    const result=await request(app()).patch('/api/mobile/profile').set('Authorization',authHeader(user)).send({preferredLanguage:'fr'});
    expect(result.status).toBe(503);
    expect(result.body.code).toBe('profile_contact_unavailable');
    expect(result.body.data?.profile).toBeUndefined();
    expect(mockQuery.mock.calls.some(([sql])=>/UPDATE users/.test(sql))).toBe(false);
  }finally{mockMobileStrict=false;}
});

test('admin assisted verification preserves last verified destination, uses authenticated canonical fallback only when absent', async () => {
  const user = row({ phone_number: null });
  mockQuery.mockResolvedValueOnce({ rows: [user] }).mockResolvedValueOnce({ rows: [] }).mockResolvedValueOnce({ rows: [{ id: 'fixture-challenge', expires_at: new Date() }] });
  await expect(adminPhone.issueChallenge({ userId: user.id, adminId: 'admin-fixture', reason: 'Synthetic support verification' })).resolves.toEqual(expect.objectContaining({ challengeId: 'fixture-challenge' }));
  expect(sms.sendVerificationCode).toHaveBeenCalledWith({ phoneNumber: phone, code: expect.stringMatching(/^\d{6}$/) });
  expect(mockQuery.mock.calls[0][0]).toContain('phone_number, phone_encrypted, phone_blind_index');
  resetMocks(); sms.sendVerificationCode.mockClear();
  mockQuery.mockResolvedValueOnce({ rows: [{ ...user, phone_encrypted: 'corrupt' }] });
  await expect(adminPhone.issueChallenge({ userId: user.id, adminId: 'admin-fixture', reason: 'Synthetic support verification' })).rejects.toMatchObject({ code: 'user_contact_read_unavailable' });
  expect(sms.sendVerificationCode).not.toHaveBeenCalled();
  expect(mockQuery).toHaveBeenCalledTimes(1);
});

test('new-login alert uses actual encrypted contact and skips failed AAD/key reads', async () => {
  const user = row();
  mockQuery.mockResolvedValueOnce({ rows: [] }).mockResolvedValueOnce({ rows: [user] });
  await checkAndAlertNewLogin(user.id, '192.0.2.1', 'synthetic');
  expect(emailService.sendSecurityAlertEmail).toHaveBeenCalledWith(email, expect.any(String), expect.any(String), 'en');
  expect(mockQuery.mock.calls[1][0]).toContain('email_encrypted, email_blind_index');
  expect(mockQuery.mock.calls[1][0]).toContain('deleted_at IS NULL');
  resetMocks(); emailService.sendSecurityAlertEmail.mockClear();
  mockQuery.mockResolvedValueOnce({ rows: [] }).mockResolvedValueOnce({ rows: [{ ...user, email_encrypted: 'bad' }] });
  await checkAndAlertNewLogin(user.id, '192.0.2.1', 'synthetic');
  expect(emailService.sendSecurityAlertEmail).not.toHaveBeenCalled();
});

test('admin passkey options preserve MFA-token and role gate with encrypted identity projection', async () => {
  const admin = row({ role: 'admin', totp_enabled: true });
  const mfaToken = require('jsonwebtoken').sign({ id: admin.id, isMfaToken: true }, process.env.JWT_SECRET, { expiresIn: '15m' });
  mockQuery.mockResolvedValueOnce({ rows: [admin] }).mockResolvedValueOnce({ rows: [{ credential_id: 'admin-fixture-key', transports: ['internal'] }] });
  const result = await request(app()).post('/api/auth/login/passkey/options').send({ mfaToken });
  expect(result.status).toBe(200);
  expect(result.body.options.challenge).toBe('authentication-challenge');
  expect(mockQuery.mock.calls[0][0]).toContain("role IN ('admin', 'super_admin')");
  expect(mockQuery.mock.calls[0][0]).toContain('email_encrypted, email_blind_index');
  expect(JSON.stringify(result.body)).not.toContain(admin.email_encrypted);
});
