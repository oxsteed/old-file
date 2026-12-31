/**
 * __tests__/auth.test.js
 *
 * Unit tests for authentication endpoints:
 *   POST /api/auth/register
 *   POST /api/auth/login
 *   POST /api/auth/refresh
 *   POST /api/auth/logout
 *
 * All DB and external service calls are mocked via __tests__/setup.js.
 */

'use strict';

const { mockQuery, resetMocks } = require('./setup');
const settingsCache = require('../services/platformSettingsCache');

jest.mock('@otplib/v12-adapter', () => ({
  authenticator: {
    options: {},
    verify: jest.fn().mockReturnValue(true),
    generateSecret: jest.fn().mockReturnValue('TESTSECRET'),
    keyuri: jest.fn().mockReturnValue('otpauth://totp/OxSteed:test@example.com?secret=TESTSECRET'),
  },
}));

// Load after mocks are set up
const express = require('express');
const request = require('supertest');
const jwt     = require('jsonwebtoken');
const bcrypt  = require('bcrypt');
const { encrypt } = require('../utils/encryption');
const { userContactColumns } = require('../security/contactFields');
const authRoutes = require('../routes/auth');

// These primary-session fixtures represent actual strict SELECT projections.
// Legacy OTP/register/logout rows are intentionally left alone. Each fixture
// invokes the real contact writer; no global query mock or gate override.
function sessionRow(row, emailOnly = false) {
  const { email, phone = null, ...rest } = row;
  const contact = userContactColumns(row.id, emailOnly ? { email } : { email, phone });
  delete contact.email; delete contact.phone;
  return { ...rest, ...contact };
}

function buildApp() {
  const app = express();
  app.use(express.json());
  app.use('/api/auth', authRoutes);
  return app;
}

// Valid JWT used by logout when only access token is provided.
const TEST_TOKEN = jwt.sign(
  { id: 1, email: 'test@example.com', role: 'customer', typ: 'access', sid: 'fixture-session', jti: 'fixture-logout' },
  process.env.JWT_SECRET, { algorithm: 'HS256', expiresIn: '15m' }
);

beforeEach(() => {
  resetMocks();
  // Review P3-7-F07: the registration gate reads platform_settings first;
  // clear the TTL cache so each test's mock sequence starts fresh.
  settingsCache._clearCacheForTests();
});

// The registration gate (assertRegistrationsOpen) issues the first query:
// SELECT value FROM platform_settings WHERE key = 'new_user_registrations'.
const registrationsOpenMock = () =>
  mockQuery.mockResolvedValueOnce({ rows: [{ value: 'true' }] });

// ── Helpers ──────────────────────────────────────────────────────────────────

// ── POST /api/auth/register/accept-terms ─────────────────────────────────────
describe('POST /api/auth/register/accept-terms', () => {
  test('stores a DB-safe hashed IP length and sends OTP', async () => {
    mockQuery
      .mockResolvedValueOnce({
        rows: [{ email: 'test@example.com' }], // SELECT pending registration
      })
      .mockResolvedValueOnce({ rows: [{ otp_locked_until: null }] }) // lock/cooldown claim UPDATE ... RETURNING
      .mockResolvedValueOnce({ rows: [{ id: 1 }] }) // finalize after provider success
      .mockResolvedValueOnce({ rows: [], rowCount: 0 }); // release claim

    const res = await request(buildApp())
      .post('/api/auth/register/accept-terms')
      .send({ token: 'pending-token' });

    expect(res.status).toBe(200);
    expect(res.body.message).toMatch(/terms accepted/i);

    // The claim must refuse a lock/cooldown that landed after the read.
    expect(mockQuery.mock.calls[1][0]).toMatch(/otp_locked_until IS NULL OR otp_locked_until <= NOW\(\)/);
    expect(mockQuery.mock.calls[1][0]).toMatch(/otp_last_sent_at IS NULL/);
    const updateArgs = mockQuery.mock.calls[1][1];
    expect(updateArgs[6]).toBe(60000);
    expect(mockQuery.mock.calls[2][0]).toContain('otp_delivery_claim=$4');
    expect(mockQuery.mock.calls[2][1][3]).toBe(updateArgs[4]);
    expect(require('../utils/email').sendOTPEmail).toHaveBeenCalledWith('test@example.com', expect.any(String), expect.any(String));
    expect(typeof updateArgs[2]).toBe('string');
    expect(updateArgs[2].length).toBeLessThanOrEqual(45);
  });
});

// ── POST /api/auth/check-zip ──────────────────────────────────────────────────
describe('POST /api/auth/check-zip', () => {
  test('is non-blocking for international signup compatibility', async () => {
    const res = await request(buildApp())
      .post('/api/auth/check-zip')
      .send({ zip: '' });

    expect(res.status).toBe(200);
    expect(res.body).toEqual(expect.objectContaining({
      inMarket: true,
      supported: true,
      available: true,
      zip: null,
    }));
  });
});

// ── POST /api/auth/register/start ─────────────────────────────────────────────
describe('POST /api/auth/register/start', () => {
  test('requires postal code when the selected country uses postal codes', async () => {
    const res = await request(buildApp())
      .post('/api/auth/register/start')
      .send({
        email: 'no-zip@example.com',
        password: 'SecurePass123!',
        firstName: 'No',
        lastName: 'Zip',
        phone: '+15551112222',
        addressLine1: '123 Main St',
        city: 'Springfield',
        state: 'OH',
        country: 'US',
        zip: '',
        ageConfirmed: true,
      });

    expect(res.status).toBe(400);
    expect(res.body).toEqual(expect.objectContaining({
      error: 'validation_failed',
      fields: expect.objectContaining({ zip: expect.anything() }),
    }));
    expect(mockQuery).not.toHaveBeenCalled();
  });

  test('normalizes and stores trimmed registration fields', async () => {
    registrationsOpenMock();
    mockQuery
      .mockResolvedValueOnce({ rows: [] }) // check existing email
      .mockResolvedValueOnce({ rows: [{ id: 123 }] }); // insert/update pending registration

    const res = await request(buildApp())
      .post('/api/auth/register/start')
      .send({
        email: '  CUSTOMER@Example.com ',
        password: 'SecurePass123!',
        firstName: '  Customer ',
        lastName: ' User  ',
        phone: ' +1 (555) 111-2222 ',
        addressLine1: '  123 Main St  ',
        city: ' Springfield ',
        state: 'oh',
        zip: '12345',
        ageConfirmed: true,
      });

    expect(res.status).toBe(200);
    const insertArgs = mockQuery.mock.calls.find(([sql]) => /INSERT INTO pending_registrations/.test(sql))[1];
    expect(insertArgs[1]).toBe('customer@example.com');
    expect(insertArgs[3]).toBe('Customer');
    expect(insertArgs[4]).toBe('User');
    expect(insertArgs[7]).toBe('123 Main St');
    expect(insertArgs[8]).toBe('Springfield');
    expect(insertArgs[9]).toBe('OH');
  });

  test('rejects an unknown referral code instead of failing silently (P2-6-F08)', async () => {
    mockQuery.mockResolvedValueOnce({ rows: [] }); // referral code lookup: no match

    const res = await request(buildApp())
      .post('/api/auth/register/start')
      .send({
        email: 'ref-bad@example.com',
        password: 'Str0ng!Pass',
        firstName: 'Ref',
        lastName: 'Bad',
        phone: '+15551112222',
        addressLine1: '123 Main St',
        city: 'Springfield',
        state: 'OH',
        country: 'US',
        zip: '12345',
        ageConfirmed: true,
        ref: 'typo-code',
      });

    expect(res.status).toBe(400);
    expect(res.body).toEqual(expect.objectContaining({ code: 'invalid_referral_code' }));
  });

  test('rejects malformed attribution parameters before persistence', async () => {
    mockQuery.mockResolvedValueOnce({ rows: [] });

    const res = await request(buildApp())
      .post('/api/auth/register/start')
      .send({
        email: 'ref-malformed@example.com',
        password: 'Str0ng!Pass',
        firstName: 'Ref',
        lastName: 'Malformed',
        phone: '+15551112222',
        addressLine1: '123 Main St',
        city: 'Springfield',
        state: 'OH',
        country: 'US',
        zip: '12345',
        ageConfirmed: true,
        ref: 'good-code&approval=approved',
      });

    expect(res.status).toBe(400);
    expect(res.body).toEqual(expect.objectContaining({ code: 'validation_failed' }));
    expect(mockQuery).not.toHaveBeenCalled();
  });

  test('accepts a known referral code and stores it', async () => {
    mockQuery
      .mockResolvedValueOnce({ rows: [{ id: 'referrer-1' }] }) // referral code lookup
      .mockResolvedValueOnce({ rows: [{ value: 'true' }] }) // registration kill switch
      .mockResolvedValueOnce({ rows: [] }) // check existing email
      .mockResolvedValueOnce({ rows: [{ id: 125 }] }); // insert/update pending registration

    const res = await request(buildApp())
      .post('/api/auth/register/start')
      .send({
        email: 'ref-good@example.com',
        password: 'Str0ng!Pass',
        firstName: 'Ref',
        lastName: 'Good',
        phone: '+15551112222',
        addressLine1: '123 Main St',
        city: 'Springfield',
        state: 'OH',
        country: 'US',
        zip: '12345',
        ageConfirmed: true,
        ref: 'good-code',
      });

    expect(res.status).toBe(200);
    const insertArgs = mockQuery.mock.calls.find(([sql]) => /INSERT INTO pending_registrations/.test(sql))[1];
    expect(insertArgs[13]).toBe('good-code');
  });

  test('accepts exact-cased predefined region names', async () => {
    registrationsOpenMock();
    mockQuery
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [{ id: 124 }] });

    const res = await request(buildApp())
      .post('/api/auth/register/start')
      .send({
        email: 'fr-customer@example.com',
        password: 'SecurePass123!',
        firstName: 'French',
        lastName: 'Customer',
        phone: '+33123456789',
        addressLine1: '10 Rue Example',
        city: 'Paris',
        country: 'FR',
        state: 'Île-de-France',
        zip: '75001',
        ageConfirmed: true,
        defaultMode: 'restaurant_staff',
      });

    expect(res.status).toBe(200);
    const insertArgs = mockQuery.mock.calls.find(([sql]) => /INSERT INTO pending_registrations/.test(sql))[1];
    expect(insertArgs[9]).toBe('Île-de-France');
    // WP-104: the pending row is always a customer; a legacy mode with no
    // intent mapping collapses to find_help, stored apart from authority.
    expect(insertArgs[14]).toBe('customer');
    expect(insertArgs[15]).toBe('find_help');
  });

  test('allows empty postal code when the selected country does not require one', async () => {
    registrationsOpenMock();
    mockQuery
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [{ id: 125 }] });

    const res = await request(buildApp())
      .post('/api/auth/register/start')
      .send({
        email: 'haiti-customer@example.com',
        password: 'SecurePass123!',
        firstName: 'Haiti',
        lastName: 'Customer',
        phone: '+50937000000',
        addressLine1: '1 Rue Example',
        city: 'Port-au-Prince',
        country: 'HT',
        state: '',
        zip: '',
        ageConfirmed: true,
      });

    expect(res.status).toBe(200);
    const insertArgs = mockQuery.mock.calls.find(([sql]) => /INSERT INTO pending_registrations/.test(sql))[1];
    expect(insertArgs[6]).toBeNull();
    expect(insertArgs[9]).toBeNull();
    expect(insertArgs[10]).toBe('HT');
  });

  test('returns 400 for DB field length overflow instead of 500', async () => {
    registrationsOpenMock();
    mockQuery
      .mockResolvedValueOnce({ rows: [] }) // check existing email
      .mockRejectedValueOnce({ code: '22001' }); // insert pending registration

    const res = await request(buildApp())
      .post('/api/auth/register/start')
      .send({
        email: 'customer@example.com',
        password: 'SecurePass123!',
        firstName: 'Customer',
        lastName: 'User',
        phone: '+15551112222',
        addressLine1: '1 Main',
        city: 'Dayton',
        state: 'OH',
        zip: '12345',
        ageConfirmed: true,
      });

    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/too long/i);
  });
});

// ── POST /api/auth/login ──────────────────────────────────────────────────────
describe('POST /api/auth/login', () => {
  test('returns 400 when termsAgreed is missing for non-admin users', async () => {
    // Domain 6 #13: the terms check now runs after password verification,
    // so the mock must carry a password that verifies; the 400 still fires
    // for a correct password without terms.
    const passwordHash = await bcrypt.hash('SecurePass123!', 4);
    mockQuery
      .mockResolvedValueOnce({ rows: [{ role: 'customer' }] })
      .mockResolvedValueOnce({ rows: [sessionRow({
        id: 1,
        first_name: 'Jane',
        last_name: 'Doe',
        email: 'user@example.com',
        password_hash: passwordHash,
        is_active: true,
        totp_enabled: false,
        role: 'customer',
      })] });

    const res = await request(buildApp())
      .post('/api/auth/login')
      .send({ email: 'user@example.com', password: 'SecurePass123!' });

    expect(res.status).toBe(400);
    expect(res.body.code).toBe('validation_failed');
    expect(res.body.fields?.termsAgreed).toBeTruthy();
  });

  test('Domain 6 #13: wrong password returns the identical 401 for admin and non-admin emails', async () => {
    // Repro for the role-enumeration leak: before the fix, a non-admin
    // email without termsAgreed got a 400 terms error before the password
    // was ever checked, while an admin email got the generic 401. Both
    // must now be indistinguishable without a valid password.
    const wrongPasswordHash = await bcrypt.hash('DifferentPassword123!', 4);
    const attempt = async (role) => {
      resetMocks();
      mockQuery
        .mockResolvedValueOnce({ rows: [{ role }] })
        .mockResolvedValueOnce({ rows: [sessionRow({
          id: 1,
          first_name: 'Jane',
          last_name: 'Doe',
          email: 'user@example.com',
          password_hash: wrongPasswordHash,
          is_active: true,
          totp_enabled: false,
          role,
        })] });
      const res = await request(buildApp())
        .post('/api/auth/login')
        .send({ email: 'user@example.com', password: 'WrongPassword!' });
      expect(mockQuery.mock.calls.some(([sql]) => String(sql).includes('UPDATE users SET failed_login_attempts'))).toBe(true);
      return res;
    };

    const customerRes = await attempt('customer');
    const adminRes = await attempt('admin');
    expect(customerRes.status).toBe(401);
    expect(adminRes.status).toBe(401);
    // The error handler stamps a per-response timestamp; everything else
    // (message, code, status) must be identical.
    const { timestamp: _ct, ...customerBody } = customerRes.body;
    const { timestamp: _at, ...adminBody } = adminRes.body;
    expect(customerBody).toEqual(adminBody);
  });

  test('returns 400 when fields are missing', async () => {
    const res = await request(buildApp())
      .post('/api/auth/login')
      .send({ email: '', password: '' });
    expect(res.status).toBe(400);
  });

  test('returns 401 when user not found', async () => {
    mockQuery
      .mockResolvedValueOnce({ rows: [] }) // pre-check role
      .mockResolvedValueOnce({ rows: [] }); // user lookup
    const res = await request(buildApp())
      .post('/api/auth/login')
      .send({
        email: 'nobody@example.com',
        password: 'SomePass123',
        termsAgreed: true,
        agreementName: 'Jane Doe',
      });
    expect(res.status).toBe(401);
    const userLookupSql = mockQuery.mock.calls[1][0];
    expect(userLookupSql).toMatch(/SELECT\s+u\.id/i);
    expect(userLookupSql).toMatch(/FROM users u/i);
    expect(userLookupSql).toMatch(/LEFT JOIN connect_accounts ca ON ca\.user_id = u\.id/i);
  });

  test('returns 401 when password is wrong', async () => {
    // bcrypt.compare will fail because the stored hash won't match
    const wrongPasswordHash = await bcrypt.hash('DifferentPassword123!', 4);
    mockQuery
      .mockResolvedValueOnce({ rows: [{ role: 'customer' }] }) // pre-check role
      .mockResolvedValueOnce({ rows: [sessionRow({
        id: 1, email: 'test@example.com',
        password_hash: wrongPasswordHash,
        is_active: true, totp_enabled: false, role: 'customer',
      })] });

    const res = await request(buildApp())
      .post('/api/auth/login')
      .send({
        email: 'test@example.com',
        password: 'WrongPassword!',
        termsAgreed: true,
        agreementName: 'Jane Doe',
      });
    expect(res.status).toBe(401);
    expect(mockQuery.mock.calls.some(([sql]) => String(sql).includes('UPDATE users SET failed_login_attempts'))).toBe(true);
  });

  test('normalizes email and preserves remember-me in an MFA challenge', async () => {
    const passwordHash = await bcrypt.hash('SecurePass123!', 4);
    mockQuery
      .mockResolvedValueOnce({ rows: [{ role: 'customer' }] })
      .mockResolvedValueOnce({ rows: [sessionRow({
        id: 7,
        first_name: 'Jane',
        last_name: 'Doe',
        email: 'jane@example.com',
        password_hash: passwordHash,
        is_active: true,
        totp_enabled: true,
        role: 'customer',
      })] });

    const res = await request(buildApp())
      .post('/api/auth/login')
      .send({
        email: '  Jane@Example.COM ',
        password: 'SecurePass123!',
        termsAgreed: true,
        agreementName: 'Jane Doe',
        rememberMe: true,
      });

    expect(res.status).toBe(200);
    expect(res.body.requiresTwoFactor).toBe(true);
    // The activated primary-session cohort must use only the exact current blind index.
    const { userEmailBlindIndex } = require('../security/contactFields');
    expect(mockQuery.mock.calls[0][1]).toEqual([userEmailBlindIndex('jane@example.com')]);
    expect(mockQuery.mock.calls[1][1]).toEqual([userEmailBlindIndex('jane@example.com')]);
    expect(mockQuery.mock.calls[0][0]).toContain('email_blind_index = $1 AND deleted_at IS NULL');
    expect(mockQuery.mock.calls[1][0]).toContain('u.email_blind_index = $1 AND u.deleted_at IS NULL');
    expect(mockQuery.mock.calls[1][0]).not.toContain(' OR u.email = ');
    expect(jwt.verify(res.body.mfaToken, process.env.JWT_SECRET)).toMatchObject({
      id: 7,
      isMfaToken: true,
      rememberMe: true,
      agreementName: 'Jane Doe',
    });
  });
});

// ── POST /api/auth/login/2fa ─────────────────────────────────────────────────
describe('POST /api/auth/login/2fa', () => {
  test.each([
    [{ mfaToken: 'invalid-token', token: '123456', isBackupCode: false }],
    [{ mfa_token: 'invalid-token', token: '123456', is_backup_code: false }],
  ])('accepts camelCase and snake_case request field names', async (body) => {
    const res = await request(buildApp())
      .post('/api/auth/login/2fa')
      .send(body);

    expect(res.status).toBe(401);
    expect(res.body.error).toMatch(/invalid or expired MFA token/i);
  });

  test('uses a 30-day session and returns the full user contract after remembered MFA', async () => {
    const mfaToken = jwt.sign(
      { id: 8, isMfaToken: true, rememberMe: true },
      process.env.JWT_SECRET,
      { expiresIn: '15m' },
    );
    const fullUser = {
      id: 8,
      first_name: 'Maya',
      last_name: 'Chen',
      email: 'maya@example.com',
      role: 'helper',
      email_verified: true,
      is_verified: true,
      default_mode: 'helper',
      connect_onboarding_complete: false,
    };

    mockQuery.mockImplementation(async (sql) => {
      const text = String(sql);
      if (text.includes('COUNT(*) FROM two_factor_audit_log')) return { rows: [{ count: '0' }] };
      // Domain 6 #7: the replay guard's atomic upsert returns a row when
      // the step counter is fresh.
      if (text.includes('INSERT INTO totp_used_counters')) return { rows: [{ max_counter: 1 }] };
      if (text.includes('SELECT id, email_encrypted, email_blind_index, role, is_active, totp_secret')) {
        return { rows: [sessionRow({
          id: 8,
          email: 'maya@example.com',
          role: 'helper',
          is_active: true,
          totp_secret: encrypt('TESTSECRET', { purpose: 'tokens', table: 'users', column: 'totp_secret', rowId: 8 }),
          totp_enabled: true,
          backup_codes: [],
        }, true)] };
      }
      if (text.includes('SELECT u.id, u.first_name')) return { rows: [sessionRow(fullUser)] };
      return { rows: [], rowCount: 0 };
    });

    const res = await request(buildApp())
      .post('/api/auth/login/2fa')
      .send({ mfaToken, token: '123456', isBackupCode: false });

    expect(res.status).toBe(200);
    expect(res.body.user).toMatchObject({ id: 8, email: 'maya@example.com', default_mode: 'helper' });
    const sessionInsert = mockQuery.mock.calls.find(([sql]) => String(sql).includes('INSERT INTO sessions'));
    // D-2760: expiry is a computed timestamp parameter (~30 days for
    // remember-me) with the remember_me flag persisted alongside it.
    expect(new Date(sessionInsert[1][3]).getTime()).toBeGreaterThan(Date.now() + 29 * 86400000);
    expect(sessionInsert[1][5]).toBe(true);
    const fullUserSql = mockQuery.mock.calls.find(([sql]) => String(sql).includes('SELECT u.id, u.first_name'))?.[0];
    expect(fullUserSql).toMatch(/u\.default_mode/i);
    expect(fullUserSql).toMatch(/LEFT JOIN connect_accounts ca/i);
  });

  test('writes login_agreements and user_consents on 2FA completion when the MFA token carries the signature (P1-1-F05)', async () => {
    const mfaToken = jwt.sign(
      { id: 9, isMfaToken: true, agreementName: 'Maya Chen' },
      process.env.JWT_SECRET,
      { expiresIn: '15m' },
    );
    const fullUser = {
      id: 9,
      first_name: 'Maya',
      last_name: 'Chen',
      email: 'maya@example.com',
      role: 'helper',
      email_verified: true,
      is_verified: true,
      default_mode: 'helper',
      connect_onboarding_complete: false,
    };

    mockQuery.mockImplementation(async (sql) => {
      const text = String(sql);
      if (text.includes('COUNT(*) FROM two_factor_audit_log')) return { rows: [{ count: '0' }] };
      // Domain 6 #7: the replay guard's atomic upsert returns a row when
      // the step counter is fresh.
      if (text.includes('INSERT INTO totp_used_counters')) return { rows: [{ max_counter: 1 }] };
      if (text.includes('SELECT id, email_encrypted, email_blind_index, role, is_active, totp_secret')) {
        return { rows: [sessionRow({
          id: 9,
          email: 'maya@example.com',
          role: 'helper',
          is_active: true,
          totp_secret: encrypt('TESTSECRET', { purpose: 'tokens', table: 'users', column: 'totp_secret', rowId: 9 }),
          totp_enabled: true,
          backup_codes: [],
        }, true)] };
      }
      if (text.includes('SELECT u.id, u.first_name')) return { rows: [sessionRow(fullUser)] };
      return { rows: [], rowCount: 0 };
    });

    const res = await request(buildApp())
      .post('/api/auth/login/2fa')
      .send({ mfaToken, token: '123456', isBackupCode: false });

    expect(res.status).toBe(200);
    const agreementCall = mockQuery.mock.calls.find(([sql]) => String(sql).includes('INSERT INTO login_agreements'));
    expect(agreementCall).toBeTruthy();
    expect(agreementCall[1][0]).toBe(9);
    expect(agreementCall[1][1]).toBe('Maya Chen');
    const consentCalls = mockQuery.mock.calls.filter(([sql]) => String(sql).includes('INSERT INTO user_consents'));
    expect(consentCalls).toHaveLength(2);
    expect(consentCalls.map((call) => call[1][1]).sort()).toEqual(['privacy_policy', 'terms_of_service']);
  });

  test('skips the signature/consent records on 2FA completion when the MFA token carries no signature name', async () => {
    const mfaToken = jwt.sign(
      { id: 10, isMfaToken: true },
      process.env.JWT_SECRET,
      { expiresIn: '15m' },
    );

    mockQuery.mockImplementation(async (sql) => {
      const text = String(sql);
      if (text.includes('COUNT(*) FROM two_factor_audit_log')) return { rows: [{ count: '0' }] };
      // Domain 6 #7: the replay guard's atomic upsert returns a row when
      // the step counter is fresh.
      if (text.includes('INSERT INTO totp_used_counters')) return { rows: [{ max_counter: 1 }] };
      if (text.includes('SELECT id, email_encrypted, email_blind_index, role, is_active, totp_secret')) {
        return { rows: [sessionRow({
          id: 10,
          email: 'admin@example.com',
          role: 'admin',
          is_active: true,
          totp_secret: encrypt('TESTSECRET', { purpose: 'tokens', table: 'users', column: 'totp_secret', rowId: 10 }),
          totp_enabled: true,
          backup_codes: [],
        }, true)] };
      }
      if (text.includes('SELECT u.id, u.first_name')) {
        return { rows: [sessionRow({ id: 10, first_name: 'Admin', last_name: 'User', email: 'admin@example.com', role: 'admin' })] };
      }
      return { rows: [], rowCount: 0 };
    });

    const res = await request(buildApp())
      .post('/api/auth/login/2fa')
      .send({ mfaToken, token: '123456', isBackupCode: false });

    expect(res.status).toBe(200);
    expect(mockQuery.mock.calls.some(([sql]) => String(sql).includes('INSERT INTO login_agreements'))).toBe(false);
    expect(mockQuery.mock.calls.some(([sql]) => String(sql).includes('INSERT INTO user_consents'))).toBe(false);
  });
});

// ── POST /api/auth/refresh ────────────────────────────────────────────────────
describe('POST /api/auth/refresh', () => {
  test('returns 401 when refresh token is invalid', async () => {
    mockQuery.mockResolvedValueOnce({ rows: [] }); // no valid session

    const res = await request(buildApp())
      .post('/api/auth/refresh')
      .send({ refreshToken: 'invalid-token' });
    expect(res.status).toBe(401);
  });

  test('rejects a session whose server-side expires_at has passed', async () => {
    mockQuery.mockReset();
    const token = jwt.sign({ id: 3, type: 'refresh' }, process.env.JWT_SECRET, { expiresIn: '7d' });
    mockQuery.mockResolvedValueOnce({ rows: [{ user_id: 3, is_valid: true, is_revoked: false, expires_at: new Date(Date.now() - 1000).toISOString() }] });
    const res = await request(buildApp()).post('/api/auth/refresh').send({ refreshToken: token });
    expect(res.status).toBe(401);
    const consumed = mockQuery.mock.calls.some(([sql]) => /UPDATE sessions SET is_valid = false/.test(String(sql)));
    expect(consumed).toBe(false);
  });

  test('atomic rotation consume also requires an unexpired session (D-2761)', async () => {
    mockQuery.mockReset();
    const token = jwt.sign({ id: 3, type: 'refresh' }, process.env.JWT_SECRET, { expiresIn: '7d' });
    mockQuery.mockImplementation(async (sql) => {
      const t = String(sql);
      if (t.includes('FROM sessions s WHERE')) return { rows: [{ id: 17, user_id: 3, is_valid: true, is_revoked: false, expires_at: new Date(Date.now() + 86400000).toISOString() }] };
      if (t.includes('FROM users WHERE id')) return { rows: [sessionRow({ id: 3, email: 'a@b.c', role: 'customer' })] };
      // The atomic consume+insert found no live row to consume.
      return { rows: [] };
    });
    const res = await request(buildApp()).post('/api/auth/refresh').send({ refreshToken: token });
    expect(res.status).toBe(401);
    expect(res.body.code).toBe('token_reuse');
    const rotateSql = mockQuery.mock.calls.find(([sql]) => /WITH consumed AS/.test(String(sql)))?.[0];
    expect(rotateSql).toMatch(/expires_at > NOW\(\)/);
    expect(rotateSql).toMatch(/INSERT INTO sessions/);
  });

  test('rejects a session family past its absolute deadline', async () => {
    mockQuery.mockReset();
    mockQuery.mockResolvedValueOnce({ rows: [{ user_id: 3, is_valid: true, is_revoked: false,
      expires_at: new Date(Date.now() + 86400000).toISOString(),
      absolute_expires_at: new Date(Date.now() - 1000).toISOString() }] });
    const res = await request(buildApp()).post('/api/auth/refresh').send({ refreshToken: 'fam-token' });
    expect(res.status).toBe(401);
    expect(mockQuery.mock.calls.some(([sql]) => /UPDATE sessions SET is_valid = false/.test(String(sql)))).toBe(false);
  });

  test('rotation carries the absolute deadline forward', async () => {
    mockQuery.mockReset();
    const deadline = new Date(Date.now() + 3 * 86400000).toISOString();
    mockQuery.mockImplementation(async (sql) => {
      const t = String(sql);
      if (t.includes('FROM sessions s WHERE')) return { rows: [{ id: 17, user_id: 3, is_valid: true, is_revoked: false, remember_me: false, expires_at: new Date(Date.now() + 86400000).toISOString(), absolute_expires_at: deadline }] };
      if (t.includes('WITH consumed AS')) return { rows: [{ expires_at: new Date(Date.now() + 86400000).toISOString() }] };
      if (t.includes('FROM users WHERE id')) return { rows: [sessionRow({ id: 3, email: 'a@b.c', role: 'customer' })] };
      return { rows: [] };
    });
    const res = await request(buildApp()).post('/api/auth/refresh').send({ refreshToken: 'fam-token' });
    expect(res.status).toBe(200);
    const insert = mockQuery.mock.calls.find(([sql]) => String(sql).includes('INSERT INTO sessions'));
    // D-2761: one atomic consume+insert; expiry is capped at the deadline
    // and the 7-day window, remember-me carried in $7.
    expect(insert[0]).toMatch(/WITH consumed AS/);
    expect(insert[1][3]).toBe(new Date(deadline).toISOString());
    expect(new Date(insert[1][2]).getTime()).toBeLessThanOrEqual(new Date(deadline).getTime());
    expect(insert[0]).toMatch(/parent_session_id/);
    expect(insert[1][5]).toBe(17);
    expect(insert[1][6]).toBe(false);
  });

  test('rotation honors remember-me with a 30-day window', async () => {
    mockQuery.mockReset();
    const deadline = new Date(Date.now() + 40 * 86400000).toISOString();
    mockQuery.mockImplementation(async (sql) => {
      const t = String(sql);
      if (t.includes('FROM sessions s WHERE')) return { rows: [{ id: 17, user_id: 3, is_valid: true, is_revoked: false, remember_me: true, expires_at: new Date(Date.now() + 86400000).toISOString(), absolute_expires_at: deadline }] };
      if (t.includes('WITH consumed AS')) return { rows: [{ expires_at: new Date(Date.now() + 86400000).toISOString() }] };
      if (t.includes('FROM users WHERE id')) return { rows: [sessionRow({ id: 3, email: 'a@b.c', role: 'customer' })] };
      return { rows: [] };
    });
    const res = await request(buildApp()).post('/api/auth/refresh').send({ refreshToken: 'fam-token' });
    expect(res.status).toBe(200);
    const insert = mockQuery.mock.calls.find(([sql]) => String(sql).includes('INSERT INTO sessions'));
    // Remember-me rotation: 30-day window capped by the 40-day deadline.
    expect(new Date(insert[1][2]).getTime()).toBeGreaterThan(Date.now() + 29 * 86400000);
    expect(insert[1][6]).toBe(true);
  });

  test('does not mint a session for an inactive account', async () => {
    mockQuery.mockReset();
    mockQuery.mockImplementation(async (sql) => {
      const t = String(sql);
      if (t.includes('FROM sessions s WHERE')) {
        return { rows: [{ user_id: 3, is_valid: true, is_revoked: false,
          expires_at: new Date(Date.now() + 86400000).toISOString(),
          absolute_expires_at: new Date(Date.now() + 3 * 86400000).toISOString() }] };
      }
      if (t.includes('WITH consumed AS')) return { rows: [{ expires_at: new Date(Date.now() + 86400000).toISOString() }] };
      if (t.includes('FROM users WHERE id')) {
        return { rows: [sessionRow({ id: 3, email: 'inactive@example.com', role: 'customer', is_active: false })] };
      }
      return { rows: [] };
    });

    const res = await request(buildApp()).post('/api/auth/refresh').send({ refreshToken: 'inactive-token' });

    expect(res.status).toBe(403);
    expect(res.body.code).toBe('account_inactive');
    expect(mockQuery.mock.calls.some(([sql]) => String(sql).includes('INSERT INTO sessions'))).toBe(false);
    // D-2761: validation failure must not consume the refresh token.
    expect(mockQuery.mock.calls.some(([sql]) => /WITH consumed AS|UPDATE sessions SET is_valid = false/.test(String(sql)))).toBe(false);
  });

  test('does not mint a session while an account suspension is active', async () => {
    mockQuery.mockReset();
    mockQuery.mockImplementation(async (sql) => {
      const t = String(sql);
      if (t.includes('FROM sessions s WHERE')) {
        return { rows: [{ user_id: 3, is_valid: true, is_revoked: false,
          expires_at: new Date(Date.now() + 86400000).toISOString(),
          absolute_expires_at: new Date(Date.now() + 3 * 86400000).toISOString() }] };
      }
      if (t.includes('WITH consumed AS')) return { rows: [{ expires_at: new Date(Date.now() + 86400000).toISOString() }] };
      if (t.includes('FROM users WHERE id')) {
        return { rows: [sessionRow({ id: 3, email: 'suspended@example.com', role: 'customer', is_active: true,
          is_suspended: true, suspended_until: new Date(Date.now() + 3600000).toISOString() })] };
      }
      return { rows: [] };
    });

    const res = await request(buildApp()).post('/api/auth/refresh').send({ refreshToken: 'suspended-token' });

    expect(res.status).toBe(403);
    expect(res.body.code).toBe('account_suspended');
    expect(mockQuery.mock.calls.some(([sql]) => String(sql).includes('INSERT INTO sessions'))).toBe(false);
    expect(mockQuery.mock.calls.some(([sql]) => /WITH consumed AS|UPDATE sessions SET is_valid = false/.test(String(sql)))).toBe(false);
  });

  test('refresh reactivates an account after a timed suspension expires', async () => {
    mockQuery.mockReset();
    mockQuery.mockImplementation(async (sql) => {
      const t = String(sql);
      if (t.includes('FROM sessions s WHERE')) {
        return { rows: [{ id: 17, user_id: 3, is_valid: true, is_revoked: false,
          expires_at: new Date(Date.now() + 86400000).toISOString(),
          absolute_expires_at: new Date(Date.now() + 3 * 86400000).toISOString() }] };
      }
      if (t.includes('WITH consumed AS')) return { rows: [{ expires_at: new Date(Date.now() + 86400000).toISOString() }] };
      if (t.includes('FROM users WHERE id')) {
        return { rows: [sessionRow({ id: 3, email: 'expired-suspension@example.com', role: 'customer',
          is_active: false, is_suspended: true,
          suspended_until: new Date(Date.now() - 3600000).toISOString() })] };
      }
      if (t.includes('UPDATE users') && t.includes('is_active = TRUE')) return { rows: [], rowCount: 1 };
      if (t.includes('INSERT INTO sessions')) return { rows: [{ expires_at: new Date(Date.now() + 86400000).toISOString() }] };
      return { rows: [] };
    });

    const res = await request(buildApp()).post('/api/auth/refresh').send({ refreshToken: 'expired-suspension-token' });

    expect(res.status).toBe(200);
    expect(mockQuery.mock.calls.some(([sql]) => String(sql).includes('is_active = TRUE'))).toBe(true);
    expect(mockQuery.mock.calls.some(([sql]) => String(sql).includes('INSERT INTO sessions'))).toBe(true);
  });

  test('replay of a long-rotated token revokes only the token family', async () => {
    mockQuery.mockReset();
    mockQuery.mockImplementation(async (sql) => {
      const t = String(sql);
      if (t.includes('FROM sessions s WHERE')) {
        return { rows: [{ id: 9, user_id: 3, is_valid: false, is_revoked: true }] };
      }
      if (t.includes('regenerated_from_session_id')) {
        return { rows: [{ id: 10, created_at: new Date(Date.now() - 3600000).toISOString() }] };
      }
      return { rows: [] };
    });

    const res = await request(buildApp()).post('/api/auth/refresh').send({ refreshToken: 'stolen-token' });

    expect(res.status).toBe(401);
    const familyRevoke = mockQuery.mock.calls.some(([sql]) =>
      /UPDATE sessions SET is_valid = false, is_revoked = true WHERE id = ANY/.test(String(sql)));
    expect(familyRevoke).toBe(true);
    // H8d: no user-wide query and no user-wide revocation may be issued.
    expect(mockQuery.mock.calls.some(([sql]) => /WHERE user_id = \$1/i.test(String(sql)))).toBe(false);
  });

  test('replay within the rotation grace window does not revoke the family', async () => {
    mockQuery.mockReset();
    mockQuery.mockImplementation(async (sql) => {
      const t = String(sql);
      if (t.includes('FROM sessions s WHERE')) {
        return { rows: [{ id: 9, user_id: 3, is_valid: false, is_revoked: true }] };
      }
      if (t.includes('regenerated_from_session_id')) {
        return { rows: [{ id: 10, created_at: new Date().toISOString() }] };
      }
      return { rows: [] };
    });

    const res = await request(buildApp()).post('/api/auth/refresh').send({ refreshToken: 'raced-token' });

    expect(res.status).toBe(401);
    const familyRevoke = mockQuery.mock.calls.some(([sql]) =>
      /UPDATE sessions SET is_valid = false, is_revoked = true WHERE id = ANY/.test(String(sql)));
    expect(familyRevoke).toBe(false);
  });

  test('replay of a superseded token without a rotation child does not revoke the family', async () => {
    mockQuery.mockReset();
    mockQuery.mockImplementation(async (sql) => {
      const t = String(sql);
      if (t.includes('FROM sessions s WHERE')) {
        return { rows: [{ id: 9, user_id: 3, is_valid: false, is_revoked: true }] };
      }
      return { rows: [] };
    });

    const res = await request(buildApp()).post('/api/auth/refresh').send({ refreshToken: 'superseded-token' });

    expect(res.status).toBe(401);
    const familyRevoke = mockQuery.mock.calls.some(([sql]) =>
      /UPDATE sessions SET is_valid = false, is_revoked = true WHERE id = ANY/.test(String(sql)));
    expect(familyRevoke).toBe(false);
  });
});

// ── POST /api/auth/logout ─────────────────────────────────────────────────────
describe('POST /api/auth/logout', () => {
  test('returns 200 and clears session by refresh token without auth header', async () => {
    mockQuery.mockResolvedValueOnce({ rows: [] }); // UPDATE sessions by hashed refresh token

    const res = await request(buildApp())
      .post('/api/auth/logout')
      .send({ refreshToken: 'some-refresh-token' });

    expect(res.status).toBe(200);
  });

  test('returns 200 and clears all user sessions with valid access token only', async () => {
    mockQuery.mockResolvedValueOnce({ rows: [] }); // UPDATE sessions by user_id

    const res = await request(buildApp())
      .post('/api/auth/logout')
      .set('Authorization', `Bearer ${TEST_TOKEN}`)
      .send({});

    expect(res.status).toBe(200);
  });

  test('returns 400 when no refresh token or valid access token is provided', async () => {
    const res = await request(buildApp())
      .post('/api/auth/logout')
      .send({});

    expect(res.status).toBe(400);
  });
});
