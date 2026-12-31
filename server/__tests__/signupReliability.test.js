'use strict';
const { mockQuery, resetMocks } = require('./setup');
const settingsCache = require('../services/platformSettingsCache');
jest.spyOn(settingsCache, 'areNewUserRegistrationsEnabled').mockResolvedValue(true);
const crypto = require('crypto');
const bcrypt = require('bcrypt');
const controller = require('../controllers/authController');
const { isSignupPasswordValid } = require('../utils/signupValidation');
const { sendOTPEmail } = require('../utils/email');
const hash = jest.spyOn(bcrypt, 'hash');
const future = ms => new Date(Date.now() + ms).toISOString();
const valid = { email: 'synthetic@example.test', password: 'Synthetic1', firstName: 'Test', lastName: 'Person',
  phone: '+1 (937) 555-0100', country: 'US', addressLine1: '123 Test Street', city: 'Springfield',
  state: 'oh', zip: '45502', ageConfirmed: true, defaultMode: 'customer' };
function response() { const res = { statusCode: 200, cookie: jest.fn() }; res.status = jest.fn(code => { res.statusCode = code; return res; }); res.json = jest.fn(body => { res.body = body; return res; }); return res; }
async function call(method, body) { const res = response(); await controller[method]({ body, headers: {}, ip: '127.0.0.1' }, res); return res; }
function pending(extra = {}) { return { id: 1, email: valid.email, expires_at: future(1800000), otp_expires_at: future(900000), otp_attempts: 0, terms_accepted_at: future(-1000), terms_version: require('../constants/termsConfig').TERMS_CONFIG.terms_of_service.version,
  // Pentest fix: authController now HMACs OTPs with OTP_HMAC_SECRET (falling
  // back to JWT_SECRET), so the mock must store the HMAC, not unsalted SHA-256.
  otp_code: crypto.createHmac('sha256', process.env.OTP_HMAC_SECRET || process.env.JWT_SECRET).update('123456').digest('hex'), ...extra }; }
beforeEach(() => { resetMocks(); hash.mockResolvedValue('synthetic-hash'); sendOTPEmail.mockClear(); });

describe('new registration validation', () => {
  test.each([undefined, false, 'true', 1, null])('age must be the actual boolean true: %p', async ageConfirmed => {
    const res = await call('startRegistration', { ...valid, ageConfirmed });
    expect(res.statusCode).toBe(400); expect(res.body.fields.ageConfirmed).toBeTruthy(); expect(mockQuery).not.toHaveBeenCalled();
  });
  test.each([
    ['abcdefgh', false], ['Abcdefgh', false], ['abcdefg1', false], ['abcdefg!', false],
    ['Abcdefg1', true], ['Abcdefg!', true], ['abcdef1!', true], ['Abcdef1!', true],
    ['A1aaaaa', false], ['A1aaaaaa', true], ['A1' + 'a'.repeat(126), true], ['A1' + 'a'.repeat(127), false],
  ])('password policy %s -> %s at helper and direct API', async (password, allowed) => {
    expect(isSignupPasswordValid(password)).toBe(allowed);
    mockQuery.mockResolvedValueOnce({ rows: [] }).mockResolvedValueOnce({ rows: [{ id: 1, expires_at: future(1800000) }] });
    const res = await call('startRegistration', { ...valid, password });
    expect(res.statusCode).toBe(allowed ? 200 : 400);
    if (allowed) expect(hash).toHaveBeenCalledWith(password, expect.any(Number));
    else expect(mockQuery).not.toHaveBeenCalled();
  });
  test.each([
    ['customer', 'find_help'],
    ['helper', 'offer_services'],
    ['business_owner', 'run_business'],
  ])('preserves signup intent, referral and explicit consent: %s', async (defaultMode, intent) => {
    const expires = future(1800000);
    mockQuery.mockResolvedValueOnce({ rows: [{ id: 'referrer' }] }).mockResolvedValueOnce({ rows: [] }).mockResolvedValueOnce({ rows: [{ id: 1, expires_at: expires }] });
    const res = await call('startRegistration', { ...valid, defaultMode, ref: 'REFTEST', password: ' A1aaaaa ' });
    expect(res.body.registrationExpiresAt).toBe(expires);
    expect(hash).toHaveBeenCalledWith(' A1aaaaa ', expect.any(Number));
    const args = mockQuery.mock.calls[2][1]; expect(args[11]).toBe(true); expect(args[13]).toBe('REFTEST');
    // WP-104: the pending row is always a customer; the signup choice is
    // stored apart from authority as an intent, never as a mode/role.
    expect(args[14]).toBe('customer');
    expect(args[15]).toBe(intent);
    expect(mockQuery.mock.calls[2][0]).toMatch(/expires_at = NOW\(\) \+ interval '30 minutes'/);
    expect(mockQuery.mock.calls[2][0]).not.toMatch(/otp_locked_until\s*=/);
  });
  test.each([
    ['FR', 'Île-de-France', '75001', '+33123456789', 'Île-de-France'],
    ['GB', 'England', 'SW1A 1AA', '+442071234567', 'England'],
    ['CA', 'on', 'K1A 0B1', '+16135550100', 'ON'],
    ['HT', '', '', '+50937000000', null], ['HK', '', '', '+85255550100', null],
  ])('country-aware region/postal handling %s', async (country, state, zip, phone, storedRegion) => {
    mockQuery.mockResolvedValueOnce({ rows: [] }).mockResolvedValueOnce({ rows: [{ id: 1 }] });
    const res = await call('startRegistration', { ...valid, country, state, zip, phone });
    expect(res.statusCode).toBe(200); expect(mockQuery.mock.calls[1][1][9]).toBe(storedRegion);
  });
  test.each(['1234567', '+123456789012', '937abc5550100', '++19375550100'])('rejects invalid US phone %s as a field error', async phone => {
    const res = await call('startRegistration', { ...valid, phone }); expect(res.statusCode).toBe(400); expect(res.body.fields.phone).toBeTruthy();
  });
  test('duplicate email returns a generic success-shaped response (no enumeration oracle)', async () => {
    mockQuery.mockResolvedValueOnce({ rows: [{ id: 1 }] }); const res = await call('startRegistration', valid);
    expect(res.statusCode).toBe(200);
    expect(res.body.token).toBeTruthy();
    expect(res.body.message).toBe('Basic info validated');
    expect(res.body.registrationExpiresAt).toBeTruthy();
    // No pending registration is created for an existing email: the only
    // query is the existence check.
    expect(mockQuery).toHaveBeenCalledTimes(1);
  });
});
describe('existing-email decoy registration token', () => {
  // Nov 16 live dead end (test2): startRegistration answered an
  // already-registered email with a random token that matched no pending
  // row, so accept-terms 404d with registration_expired before any code
  // step existed, and every retry repeated the same dead end. The token
  // must now be a signed decoy that accept-terms recognises with a 409.
  const taken = { ...valid, email: 'taken@example.test' };
  async function startAsExisting() {
    mockQuery.mockResolvedValueOnce({ rows: [{ id: 'existing-user' }] });
    const res = await call('startRegistration', taken);
    expect(res.statusCode).toBe(200);
    // Indistinguishable from a real token: uniform 64 hex characters, so
    // the step-1 response cannot be used as an enumeration oracle.
    expect(res.body.token).toMatch(/^[0-9a-f]{64}$/);
    expect(res.body.message).toBe('Basic info validated');
    return res.body.token;
  }
  test('acceptTerms answers an existing email with already-registered, not expired', async () => {
    const token = await startAsExisting();
    mockQuery.mockClear();
    const res = await call('acceptTerms', { token, email: taken.email });
    expect(res.statusCode).toBe(409);
    expect(res.body.code).toBe('email_already_registered');
    // No pending row exists for a decoy, so acceptTerms must not query and
    // must never send a code for it.
    expect(mockQuery).not.toHaveBeenCalled();
    expect(sendOTPEmail).not.toHaveBeenCalled();
  });
  test.each(['verifyRegistrationOTP', 'resendRegistrationOTP'])('%s answers a decoy with already-registered', async (method) => {
    const token = await startAsExisting();
    mockQuery.mockClear();
    const res = await call(method, { token, otp: '123456', email: taken.email });
    expect(res.statusCode).toBe(409);
    expect(res.body.code).toBe('email_already_registered');
    expect(mockQuery).not.toHaveBeenCalled();
  });
  test('a forged decoy still reads as an expired registration', async () => {
    const token = await startAsExisting();
    const forged = token.slice(0, -1) + (token.endsWith('0') ? '1' : '0');
    const res = await call('acceptTerms', { token: forged, email: taken.email });
    expect(res.statusCode).toBe(404);
    expect(res.body.code).toBe('registration_expired');
  });
  test('a stale-bucket decoy still reads as an expired registration', async () => {
    const secret = process.env.OTP_HMAC_SECRET || process.env.JWT_SECRET;
    const staleBucket = Math.floor((Date.now() - 61 * 60 * 1000) / (30 * 60 * 1000));
    const stale = crypto.createHmac('sha256', secret)
      .update(`registration-decoy:${taken.email}:${staleBucket}`).digest('hex');
    const res = await call('acceptTerms', { token: stale, email: taken.email });
    expect(res.statusCode).toBe(404);
    expect(res.body.code).toBe('registration_expired');
  });
  test('a decoy without the email falls back to the expired response (older clients)', async () => {
    const token = await startAsExisting();
    const res = await call('acceptTerms', { token });
    expect(res.statusCode).toBe(404);
    expect(res.body.code).toBe('registration_expired');
  });
});
describe('verification metadata and recovery', () => {
  test.each([['FR','Île-de-France'],['GB','England'],['US','oh']])('verified account preserves correct region casing %s', async (country,state) => {
    mockQuery.mockImplementation(async sql => {
      if (sql.startsWith('SELECT * FROM pending_registrations')) return {rows:[pending({...valid,country,state,first_name:'Test',last_name:'Person',age_confirmed:true})]};
      if (sql.includes('INSERT INTO users')) return {rows:[{id:1,email:valid.email,role:'customer',country,email_verified:true}]};
      return {rows:[]};
    });
    const res = await call('verifyRegistrationOTP', { token:'synthetic',otp:'123456' });
    expect(res.statusCode).toBe(201);
    const insertion = mockQuery.mock.calls.find(([sql])=>sql.includes('INSERT INTO users'));
    expect(insertion[1][7]).toBe(country==='US'?'OH':state);
  });
  test.each(['acceptTerms', 'verifyRegistrationOTP', 'resendRegistrationOTP'])('%s distinguishes expired registration', async method => {
    mockQuery.mockResolvedValueOnce({ rows: [] }); const res = await call(method, { token: 'synthetic', otp: '123456' });
    expect(res.statusCode).toBe(404); expect(res.body.code).toBe('registration_expired');
  });
  test.each(['acceptTerms', 'resendRegistrationOTP'])('%s supplies authoritative cooldown timestamps', async method => {
    mockQuery.mockResolvedValueOnce({ rows: [pending()] }).mockResolvedValueOnce({ rows: [{ id: 1 }] }).mockResolvedValueOnce({ rows: [{ id: 1 }] });
    const before = Date.now(); const res = await call(method, { token: 'synthetic' });
    expect(res.statusCode).toBe(200); expect(Date.parse(res.body.resendAvailableAt)).toBeGreaterThanOrEqual(before + 60000);
    expect(Date.parse(res.body.otpExpiresAt)).toBeGreaterThan(before + 800000); expect(res.body.registrationExpiresAt).toBeTruthy();
    expect(sendOTPEmail).toHaveBeenCalledTimes(1);
  });
  test.each(['acceptTerms', 'resendRegistrationOTP'])('%s cannot bypass resend cooldown', async method => {
    mockQuery.mockResolvedValueOnce({ rows: [pending({ otp_last_sent_at: future(-1000) })] });
    const res = await call(method, { token: 'synthetic' }); expect(res.statusCode).toBe(429);
    expect(res.body.code).toBe('resend_cooldown'); expect(res.body.retryAfterMs).toBeGreaterThan(58000); expect(res.body.resendAvailableAt).toBeTruthy();
    expect(mockQuery).toHaveBeenCalledTimes(1); expect(sendOTPEmail).not.toHaveBeenCalled();
  });
  test('P3-3-F16: resendRegistrationOTP does not start the cooldown when the send fails', async () => {
    mockQuery.mockResolvedValueOnce({ rows: [pending()] }).mockResolvedValueOnce({ rows: [{ id: 1 }] });
    sendOTPEmail.mockResolvedValueOnce({ success: false, error: 'Resend outage' });
    const res = await call('resendRegistrationOTP', { token: 'synthetic' });
    expect(res.statusCode).toBe(503);
    expect(res.body.code).toBe('otp_send_failed');
    // A failed delivery must not replace the last delivered OTP or stamp cooldown.
    const cooldownWrite = mockQuery.mock.calls.find(([sql]) => /SET\s+otp_last_sent_at\s*=/.test(sql));
    expect(cooldownWrite).toBeUndefined();
    expect(mockQuery.mock.calls.some(([sql])=>/SET\s+otp_code\s*=/.test(sql))).toBe(false);
  });
  test.each(['acceptTerms', 'resendRegistrationOTP', 'verifyRegistrationOTP'])('%s preserves active lockouts', async method => {
    const lock = future(3600000); mockQuery.mockResolvedValueOnce({ rows: [pending({ otp_locked_until: lock })] });
    const res = await call(method, { token: 'synthetic', otp: '123456' }); expect(res.statusCode).toBe(429);
    expect(res.body.code).toBe('otp_locked'); expect(res.body.lockoutUntil).toBe(lock); expect(res.body.retryAfterMs).toBeGreaterThan(3500000);
    expect(mockQuery).toHaveBeenCalledTimes(1); expect(sendOTPEmail).not.toHaveBeenCalled();
  });
  test.each([['000000', 900000, 'otp_invalid'], ['123456', -1, 'otp_expired']])('distinguishes wrong versus expired OTP %s', async (otp, expiry, code) => {
    mockQuery.mockResolvedValueOnce({ rows: [pending({ otp_expires_at: future(expiry) })] }).mockResolvedValueOnce({ rows: [{ otp_attempts: 1, otp_locked_until: null }] });
    const res = await call('verifyRegistrationOTP', { token: 'synthetic', otp }); expect(res.statusCode).toBe(400);
    expect(res.body.code).toBe(code); expect(res.body.attemptsRemaining).toBe(2);
  });
  test('third incorrect attempt returns the new lockout deadline', async () => {
    const lock = future(3600000); mockQuery.mockResolvedValueOnce({ rows: [pending({ otp_attempts: 2 })] }).mockResolvedValueOnce({ rows: [{ otp_attempts: 3, otp_locked_until: lock }] });
    const res = await call('verifyRegistrationOTP', { token: 'synthetic', otp: '000000' });
    expect(res.statusCode).toBe(429); expect(res.body.code).toBe('otp_locked'); expect(res.body.lockoutUntil).toBe(lock);
  });
});

test('registration requires current terms acceptance before resend or verification', async () => {
  for (const method of ['resendRegistrationOTP','verifyRegistrationOTP']) {
    mockQuery.mockResolvedValueOnce({ rows: [pending({ terms_accepted_at: null, terms_version: null })] });
    const result = await call(method, {token:'synthetic',otp:'123456'});
    expect(result.statusCode).toBe(409);
    expect(result.body.code).toBe('terms_required');
  }
  expect(sendOTPEmail).not.toHaveBeenCalled();
});
test('overlapping registration issuance reserves only one provider delivery', async () => {
  let claimed = false, finish;
  const delayed = new Promise(resolve => { finish=resolve; });
  sendOTPEmail.mockImplementationOnce(()=>delayed);
  mockQuery.mockImplementation(async sql => {
    if (sql.startsWith('SELECT')) return {rows:[pending()]};
    if (sql.includes('SET otp_delivery_claim =')) {
      if (claimed) return {rows:[]};
      claimed=true; return {rows:[{id:1}]};
    }
    if (sql.includes('SET otp_code=')) return {rows:[{id:1}]};
    return {rows:[]};
  });
  const first = call('resendRegistrationOTP',{token:'synthetic'});
  await new Promise(resolve=>setImmediate(resolve));
  const second = await call('resendRegistrationOTP',{token:'synthetic'});
  expect(second.statusCode).toBe(429);
  finish({success:true});
  expect((await first).statusCode).toBe(200);
  expect(sendOTPEmail).toHaveBeenCalledTimes(1);
});
