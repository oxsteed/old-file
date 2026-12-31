'use strict';

/**
 * Auth contract tests — ensure mobile/web clients send fields the API expects.
 */

jest.mock('@otplib/v12-adapter', () => ({
  authenticator: {
    options: {},
    verify: jest.fn().mockReturnValue(true),
    generateSecret: jest.fn().mockReturnValue('TESTSECRET'),
    keyuri: jest.fn().mockReturnValue('otpauth://totp/OxSteed:test@example.com?secret=TESTSECRET'),
  },
}));

const express = require('express');
const request = require('supertest');
const { mockQuery, resetMocks } = require('./setup');
const settingsCache = require('../services/platformSettingsCache');
const authRoutes = require('../routes/auth');
const { userContactColumns } = require('../security/contactFields');
const { primarySessionContactRead } = require('../security/userContactRead');
function contactProjection(id,email) {
  const contact=userContactColumns(id,{email,phone:null});
  return primarySessionContactRead.encrypted
    ? {id,email_encrypted:contact.email_encrypted,email_blind_index:contact.email_blind_index,
      phone_encrypted:contact.phone_encrypted,phone_blind_index:contact.phone_blind_index}
    : {id,email:contact.email,phone:contact.phone};
}

function buildApp() {
  const app = express();
  app.use(express.json());
  app.use('/api/auth', authRoutes);
  return app;
}

beforeEach(() => {
  resetMocks();
  // Review P3-7-F07: the registration gate reads platform_settings first.
  settingsCache._clearCacheForTests();
});

describe('auth login contract', () => {
  test('login, MFA completion, and refresh exclude soft-deleted accounts', () => {
    const fs = require('fs');
    const src = fs.readFileSync(require.resolve('../controllers/authController'), 'utf8');
    expect(src).toMatch(/WHERE \${loginLookup\.where} AND u\.deleted_at IS NULL/);
    const email='test@example.com';
    expect(primarySessionContactRead.encrypted).toBe(true);
    const lookup=primarySessionContactRead.emailLookup(email,{alias:'u',legacyDual:true});
    const index=userContactColumns('00000000-0000-4000-8000-000000000901',{email}).email_blind_index;
    if(primarySessionContactRead.encrypted) {
      expect(lookup).toEqual({where:'u.email_blind_index = $1 AND u.deleted_at IS NULL',params:[index]});
      expect(primarySessionContactRead.project(['email','phone'],'u')).toBe('u.email_encrypted, u.email_blind_index, u.phone_encrypted, u.phone_blind_index');
    } else {
      expect(lookup).toEqual({where:'(u.email_blind_index = $2 OR u.email = $1)',params:[email,index]});
    }
    expect(src).toMatch(/FROM users WHERE id = \$1 AND deleted_at IS NULL/);
    expect((src.match(/deleted_at IS NULL/g) || []).length).toBeGreaterThanOrEqual(4);
  });

  test('rejects login without termsAgreed for non-admin users', async () => {
    // Domain 6 #13: the terms check now runs after password verification,
    // so the mock must carry a password that verifies.
    const bcrypt = require('bcrypt');
    const passwordHash = await bcrypt.hash('SecurePass123!', 4);
    mockQuery
      .mockResolvedValueOnce({ rows: [{ role: 'customer' }] })
      .mockResolvedValueOnce({ rows: [{
        ...contactProjection('00000000-0000-4000-8000-000000000902','user@example.com'),
        first_name: 'Jane',
        last_name: 'Doe',
        password_hash: passwordHash,
        is_active: true,
        totp_enabled: false,
        role: 'customer',
      }] });

    const res = await request(buildApp())
      .post('/api/auth/login')
      .send({ email: 'user@example.com', password: 'SecurePass123!' });

    expect(res.status).toBe(400);
    expect(res.body.code).toBe('validation_failed');
    if(primarySessionContactRead.encrypted){
      const lookup=mockQuery.mock.calls.find(([sql])=>sql.includes('FROM users u')&&sql.includes('u.password_hash'));
      expect(lookup[0]).toContain('u.email_blind_index = $1 AND u.deleted_at IS NULL');
      expect(lookup[0]).not.toMatch(/u\.email\b/);
      expect(lookup[1]).toEqual([userContactColumns('00000000-0000-4000-8000-000000000902',{email:'user@example.com'}).email_blind_index]);
    }
  });

  test('rejects login when agreementName does not match account name', async () => {
    const bcrypt=require('bcrypt');
    const passwordHash=await bcrypt.hash('SecurePass123!',4);
    mockQuery.mockResolvedValueOnce({rows:[{role:'customer'}]}).mockResolvedValueOnce({
      rows: [{
        ...contactProjection('00000000-0000-4000-8000-000000000903','jane@example.com'),
        first_name: 'Jane',
        last_name: 'Doe',
        password_hash: passwordHash,
        role: 'customer',
        is_active: true,
      }],
    });

    const res = await request(buildApp())
      .post('/api/auth/login')
      .send({
        email: 'jane@example.com',
        password: 'SecurePass123!',
        termsAgreed: true,
        agreementName: 'Wrong Name',
      });

    expect(res.status).toBe(400);
    expect(res.body.code).toBe('signature_name_mismatch');
  });
});

describe('auth register/start contract', () => {
  test('accepts camelCase registration fields from web clients', async () => {
    // Review P3-7-F07: the registration gate issues the first query.
    mockQuery.mockResolvedValueOnce({ rows: [{ value: 'true' }] });
    mockQuery
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [{ id: 99 }] });

    const res = await request(buildApp())
      .post('/api/auth/register/start')
      .send({
        email: 'newuser@example.com',
        password: 'SecurePass123!',
        firstName: 'New',
        lastName: 'User',
        phone: '+15551234567',
        addressLine1: '123 Main St',
        city: 'Miami',
        state: 'FL',
        zip: '33101',
        country: 'US',
        ageConfirmed: true,
        defaultMode: 'customer',
      });

    expect(res.status).toBe(200);
    expect(res.body.token).toBeTruthy();
    const insertArgs = mockQuery.mock.calls[2][1];
    expect(insertArgs[3]).toBe('New');
    expect(insertArgs[4]).toBe('User');
  });
});
