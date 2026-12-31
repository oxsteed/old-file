'use strict';

// The common setup replaces transactions with direct callbacks. Exercise
// the real BEGIN/COMMIT/ROLLBACK wrapper for eligibility and lock proofs.
jest.unmock('../utils/transaction');

// All DB, email/SMS and Redis revocation effects use the existing isolated
// unit mocks. These cases prove the guards and ordering, not network delivery.
const { mockQuery, resetMocks } = require('./setup');
const { sendOTPEmail, sendPasswordResetEmail } = require('../utils/email');
const { sendOTPSMS } = require('../utils/sms');
const revocation = require('../services/tokenRevocationService');
const auth = require('../controllers/authController');
const { userContactColumns } = require('../security/contactFields');
const { bearerTokenCandidates } = require('../security/bearerTokens');
jest.mock('bcrypt', () => ({ compare: jest.fn(), hash: jest.fn().mockResolvedValue('synthetic-password-hash') }));

const email = 'reserved@example.invalid';
const id = '00000000-0000-4000-8000-000000000001';
const generic = { message: 'If that email exists, a reset link has been sent.' };
const invalidReset = { error: 'Reset link is invalid or expired.' };
const invalidOtp = { error: 'Invalid or expired OTP' };
const strictContact=()=>{const {email:_email,phone:_phone,...pair}=userContactColumns(id,{email,phone:null});return pair;};
const result = rows => ({ rows, rowCount: rows.length });
const request = body => ({ body, headers: {}, ip: '127.0.0.1' });
const response = () => {
  const res = {};
  res.status = jest.fn().mockReturnValue(res);
  res.json = jest.fn().mockReturnValue(res);
  return res;
};
const sqls = () => mockQuery.mock.calls.map(([sql]) => String(sql));
const eligibility = sql => {
  expect(sql).toMatch(/\bis_active IS TRUE\b/i);
  expect(sql).toMatch(/\bdeleted_at IS NULL\b/i);
};

beforeEach(() => {
  resetMocks();
  sendPasswordResetEmail.mockClear();
  sendOTPEmail.mockClear();
  sendOTPSMS.mockClear();
  revocation.revokeAllUserTokens.mockReset().mockResolvedValue(undefined);
});

test.each(['inactive', 'deleted', 'missing'])('forgot-password: %s indistinguishable, no token claim/email', async () => {
  mockQuery.mockImplementation(async sql => {
    eligibility(sql);
    expect(sql).toMatch(/^SELECT /i);
    return result([]);
  });
  const res = response();
  await auth.forgotPassword(request({ email }), res);
  expect(res.json).toHaveBeenCalledWith(generic);
  expect(mockQuery).toHaveBeenCalledTimes(1);
  expect(sendPasswordResetEmail).not.toHaveBeenCalled();
});

test.each(['deactivation', 'deletion', 'contact change'])('forgot-password: %s winning between read and claim results in no delivery', async () => {
  mockQuery.mockResolvedValueOnce(result([{ id, ...strictContact(), preferred_language: 'en', contact_credential_generation: '7' }])).mockResolvedValueOnce(result([]));
  const res = response();
  await auth.forgotPassword(request({ email }), res);
  for (const sql of sqls()) eligibility(sql);
  expect(sqls()[1]).toMatch(/RETURNING id/);
  expect(sqls()[1]).toMatch(/contact_credential_generation = \$4/);
  expect(mockQuery.mock.calls[1][1][3]).toBe('7');
  expect(res.json).toHaveBeenCalledWith(generic);
  expect(sendPasswordResetEmail).not.toHaveBeenCalled();
});

test('forgot-password: eligible account receives only the link for a successfully stored bearer hash', async () => {
  mockQuery.mockResolvedValueOnce(result([{ id, ...strictContact(), preferred_language: 'en', contact_credential_generation: '7' }])).mockResolvedValueOnce(result([{ id }])).mockResolvedValueOnce(result([{ id }]));
  const res = response();
  await auth.forgotPassword(request({ email }), res);
  expect(sendPasswordResetEmail).toHaveBeenCalledTimes(1);
  expect(sqls()[2]).toMatch(/FOR SHARE/);
  expect(mockQuery.mock.calls[2][1][2]).toBe(mockQuery.mock.calls[1][1][0]);
  const [destination, link, language] = sendPasswordResetEmail.mock.calls[0];
  expect(destination).toBe(email);
  expect(language).toBe('en');
  const raw = link.split('/reset-password/')[1];
  expect(raw).toBeTruthy();
  expect(mockQuery.mock.calls[1][1][0]).not.toBe(raw);
  expect(bearerTokenCandidates(raw, { legacyPlaintext: false })).toContain(mockQuery.mock.calls[1][1][0]);
  expect(res.json).toHaveBeenCalledWith(generic);
});

test.each(['inactive', 'deleted', 'missing', 'deactivation won row lock', 'deletion won row lock'])('reset-password: %s never revokes, updates or reveals account', async () => {
  mockQuery.mockImplementation(async sql => {
    if (/^(BEGIN|COMMIT)$/i.test(sql)) return result([]);
    eligibility(sql);
    expect(sql).toMatch(/FOR UPDATE/i);
    return result([]);
  });
  const res = response();
  await auth.resetPassword(request({ token: 'synthetic-reset', password: 'NewPass123!' }), res);
  expect(res.status).toHaveBeenCalledWith(400);
  expect(res.json).toHaveBeenCalledWith(invalidReset);
  expect(revocation.revokeAllUserTokens).not.toHaveBeenCalled();
  expect(sqls().some(s => /^UPDATE /i.test(s))).toBe(false);
});

test('reset-password: lock then revocation then credential rotation, no role bypass, prior TOTP kept', async () => {
  mockQuery.mockImplementation(async sql => {
    if (/^SELECT id FROM users/i.test(sql)) { eligibility(sql); expect(sql).toMatch(/FOR UPDATE/); return result([{ id }]); }
    if (/^UPDATE users/i.test(sql)) { eligibility(sql); return result([{ id }]); }
    return result([]);
  });
  const res = response();
  await auth.resetPassword(request({ token: 'synthetic-reset', password: 'NewPass123!' }), res);
  const select = sqls().findIndex(s => /SELECT id FROM users/i.test(s));
  const update = sqls().findIndex(s => /^UPDATE users/i.test(s));
  const revocationOrder = revocation.revokeAllUserTokens.mock.invocationCallOrder[0];
  expect(mockQuery.mock.invocationCallOrder[select]).toBeLessThan(revocationOrder);
  expect(mockQuery.mock.invocationCallOrder[update]).toBeGreaterThan(revocationOrder);
  expect(sqls()[update]).not.toMatch(/totp_secret|backup_codes/);
  expect(sqls().filter(s => /UPDATE (sessions|user_passkeys|admin_passkeys)/i.test(s))).toHaveLength(3);
  expect(res.json).toHaveBeenCalledWith({ message: 'Password reset successful.' });
});

test('reset-password: unavailable revocation rolls back without changing credentials', async () => {
  mockQuery.mockImplementation(async sql => /^SELECT id FROM users/i.test(sql) ? result([{ id }]) : result([]));
  revocation.revokeAllUserTokens.mockRejectedValueOnce(Object.assign(Error('synthetic unavailable'), { code: 'token_revocation_unavailable' }));
  const res = response();
  await auth.resetPassword(request({ token: 'synthetic-reset', password: 'NewPass123!' }), res);
  expect(sqls()).toContain('ROLLBACK');
  expect(sqls().some(s => /^UPDATE /i.test(s))).toBe(false);
  expect(res.status).toHaveBeenCalledWith(503);
  expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ code: 'token_revocation_unavailable', retryable: true }));
});

test.each(['inactive', 'deleted', 'missing'])('OTP issue/verify: %s indistinguishable, no code, send, mutation or grants', async () => {
  mockQuery.mockImplementation(async sql => { eligibility(sql); expect(sql).toMatch(/^SELECT /i); return result([]); });
  const issued = response();
  await auth.requestOTP(request({ email }), issued);
  expect(issued.json).toHaveBeenCalledWith({ message: 'OTP sent' });
  const verified = response();
  await auth.verifyOTP(request({ email, otp: '123456' }), verified);
  expect(verified.status).toHaveBeenCalledWith(400);
  expect(verified.json).toHaveBeenCalledWith(invalidOtp);
  expect(sendOTPEmail).not.toHaveBeenCalled();
  expect(sendOTPSMS).not.toHaveBeenCalled();
  expect(mockQuery).toHaveBeenCalledTimes(2);
});

test('OTP issue: a deactivation winning between lookup and claim prevents delivery', async () => {
  mockQuery.mockResolvedValueOnce(result([{ id, ...strictContact(), preferred_language: 'en', contact_credential_generation: '7' }])).mockResolvedValueOnce(result([]));
  const res = response();
  await auth.requestOTP(request({ email }), res);
  for (const sql of sqls()) eligibility(sql);
  expect(sendOTPEmail).not.toHaveBeenCalled();
  expect(sendOTPSMS).not.toHaveBeenCalled();
  expect(res.json).toHaveBeenCalledWith({ message: 'OTP sent' });
});

const otpRow = () => ({
  id, ...strictContact(), contact_credential_generation: '7', role: 'customer', country: 'US', otp_code: require('node:crypto')
    .createHmac('sha256', process.env.OTP_HMAC_SECRET || process.env.JWT_SECRET).update('123456').digest('hex'),
  otp_expires_at: new Date(Date.now() + 60 * 1000), otp_attempts: 0,
});
test('OTP verify: deactivation winning before correct code consume blocks verification and grants', async () => {
  mockQuery.mockImplementation(async sql => {
    if (/^SELECT id,/i.test(sql)) { eligibility(sql); return result([otpRow()]); }
    if (/^UPDATE users/i.test(sql)) { eligibility(sql); return result([]); }
    return result([]);
  });
  const res = response();
  await auth.verifyOTP(request({ email, otp: '123456' }), res);
  expect(res.status).toHaveBeenCalledWith(400);
  expect(res.json).toHaveBeenCalledWith(invalidOtp);
  const writes = sqls().filter(s => /^(UPDATE|INSERT|DELETE) /i.test(s));
  expect(writes).toHaveLength(1);
  expect(writes[0]).toMatch(/otp_code = \$2/);
  expect(writes[0]).toMatch(/contact_credential_generation = \$3/);
});

test('OTP verify: deactivation winning before wrong-code bump is not reported as an account lockout', async () => {
  mockQuery.mockImplementation(async sql => {
    eligibility(sql);
    return /^SELECT id,/i.test(sql) ? result([otpRow()]) : result([]);
  });
  const res = response();
  await auth.verifyOTP(request({ email, otp: '654321' }), res);
  expect(res.status).toHaveBeenCalledWith(400);
  expect(res.json).toHaveBeenCalledWith(invalidOtp);
  expect(sqls()[1]).toMatch(/otp_attempts = COALESCE/);
});

test('OTP verify: a still-active account that concurrently reaches lockout keeps existing 429', async () => {
  mockQuery.mockImplementation(async sql => {
    eligibility(sql);
    if (/^SELECT id,/i.test(sql)) return result([otpRow()]);
    if (/^SELECT id FROM users/i.test(sql)) return result([{ id }]);
    return result([]);
  });
  const res = response();
  await auth.verifyOTP(request({ email, otp: '654321' }), res);
  expect(res.status).toHaveBeenCalledWith(429);
});
