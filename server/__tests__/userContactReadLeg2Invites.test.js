'use strict';
jest.mock('../security/userContactReadActivation', () => ({ encryptedReads: true }));
const { mockQuery, resetMocks } = require('./setup');
const express = require('express');
const request = require('supertest');
const { userContactColumns, generateUserId } = require('../security/contactFields');
const { generateTokens } = require('../middleware/auth');
const investor = require('../services/investorInvitationService');
const lender = require('../services/lender/inviteService');
const model = require('../models/userModel');
const { getEmailAgeFlag } = require('../services/access/identitySummary');
const { loadConnectorUser } = require('../middleware/connectorAuth');
const settingsCache = require('../services/platformSettingsCache');
const email = 'invited@example.test';
const proof = 'synthetic-proof'; const verificationCode = '123456';
function row() { const { email: _e, phone: _p, ...stored } = userContactColumns(generateUserId(), { email, phone: null }); return { ...stored, role: 'customer', is_active: true, first_name: 'Fixture' }; }
function app() { const a = express(); a.use(express.json()); a.use('/api/investor-invitations', require('../routes/investorInvitations')); a.use('/api/lender-invitations', require('../routes/lenderInvitations')); a.use('/api/helper-registration', require('../routes/helperRegistration')); return a; }
function inviteFixture(service, sector) { const future = new Date(Date.now()+600000); return { id:'fixture-invitation', status:'sent', send_approved_by:'fixture-admin', expires_at:future, proof_expires_at:future, verification_expires_at:future, verification_code_hash:service.hash(verificationCode, `${sector}-verification`) }; }
beforeEach(() => { resetMocks(); settingsCache._clearCacheForTests(); process.env.ACCESS_CUSTOMER_FIRST_SIGNUP = 'false'; });
afterEach(() => { delete process.env.ACCESS_CUSTOMER_FIRST_SIGNUP; });

test('investor invitation rejects wrong current account after exact encrypted identity lookup, before grants', async () => {
  const invited = row();
  mockQuery.mockResolvedValueOnce({ rows:[inviteFixture(investor,'investor')] }).mockResolvedValueOnce({ rows:[invited] });
  // Existing investor acceptance requires sign-in with invited account.
  const res = await request(app()).post('/api/investor-invitations/accept').send({ email, proof, verificationCode });
  expect(res.status).toBe(409);
  expect(res.body.code).toBe('sign_in_required');
  expect(mockQuery.mock.calls[1][0]).toContain('email_blind_index = $1 AND deleted_at IS NULL');
  expect(mockQuery.mock.calls[1][0]).not.toContain('SELECT * FROM users');
  expect(mockQuery.mock.calls[1][1]).toEqual([invited.email_blind_index]);
  expect(mockQuery).toHaveBeenCalledTimes(2);
});

test('lender invitation same-email proof cannot accept a corrupt stored contact or create a duplicate', async () => {
  const invited = row();
  mockQuery.mockResolvedValueOnce({ rows:[inviteFixture(lender,'lender')] }).mockResolvedValueOnce({ rows:[{ ...invited, email_encrypted:'bad', email:'guessed@example.test' }] });
  const res = await request(app()).post('/api/lender-invitations/accept').send({ email, proof, verificationCode, lenderAgreementAccepted:true });
  expect(res.status).toBe(400);
  expect(mockQuery.mock.calls[1][0]).toContain('email_blind_index = $1 AND deleted_at IS NULL');
  expect(mockQuery.mock.calls[1][0]).not.toContain('SELECT * FROM users');
  expect(mockQuery).toHaveBeenCalledTimes(2);
  expect(JSON.stringify(res.body)).not.toContain(invited.email_encrypted);
});

test('helper registration detects existing indexed email without creating pending account or sending code', async () => {
  const invited = row();
  mockQuery.mockResolvedValueOnce({ rows:[{ value:'true' }] }).mockResolvedValueOnce({ rows:[{ id:invited.id }] });
  const res = await request(app()).post('/api/helper-registration/start').send({ email, password:'SecurePass123!', firstName:'Fixture', lastName:'Helper', phone:'+15551234567', addressLine1:'1 Test Street', city:'Columbus', state:'OH', zip:'12345', ageConfirmed:true });
  expect(res.status).toBe(409);
  expect(mockQuery.mock.calls[1][0]).toContain('email_blind_index = $1 AND deleted_at IS NULL');
  expect(mockQuery.mock.calls[1][1]).toEqual([invited.email_blind_index]);
  expect(mockQuery).toHaveBeenCalledTimes(2);
});

test('connector admin gate projects actual current contact and does not elevate corrupt record', async () => {
  const invited = row(); const admin = { ...invited, role:'admin', totp_enabled:true };
  const req = { apiKey:{ customerId:admin.id } }; const res = { status:jest.fn().mockReturnThis(), json:jest.fn().mockReturnThis() }; const next = jest.fn();
  mockQuery.mockResolvedValueOnce({ rows:[admin] });
  await loadConnectorUser(req,res,next);
  expect(req.connectorUser).toEqual({ id:admin.id,role:'admin',email }); expect(next).toHaveBeenCalledTimes(1);
  expect(mockQuery.mock.calls[0][0]).toContain('email_encrypted, email_blind_index');
  mockQuery.mockResolvedValueOnce({ rows:[{ ...admin, email_encrypted:'bad' }] });
  await loadConnectorUser({ apiKey:{ customerId:admin.id } },res,next);
  expect(res.status).toHaveBeenCalledWith(500); expect(next).toHaveBeenCalledTimes(1);
});

test('model exact email lookup and reset token return no ciphertext; explicit offset lookup preserves bind', async () => {
  const invited = row();
  mockQuery.mockResolvedValueOnce({ rows:[invited] });
  const safe = await model.findByEmailSafe(email.toUpperCase());
  expect(safe.email).toBe(email); expect(safe).not.toHaveProperty('email_encrypted');
  expect(mockQuery.mock.calls[0][0]).toContain('email_blind_index = $1 AND deleted_at IS NULL');
  resetMocks(); mockQuery.mockResolvedValueOnce({ rows:[invited] });
  const result = await model.setResetToken(email);
  expect(result.user.email).toBe(email);
  expect(mockQuery.mock.calls[0][0]).toContain('email_blind_index = $3 AND deleted_at IS NULL');
  expect(mockQuery.mock.calls[0][1][2]).toBe(invited.email_blind_index);
  expect(result.user).not.toHaveProperty('email_blind_index');
});

test('email-age informational union binds plaintext invite column separately from users blind index', async () => {
  const invited = row(); const client = { query: jest.fn().mockResolvedValue({ rows:[{ first_seen:null }] }) };
  await getEmailAgeFlag(client,email,{ whoisLookup:async()=>null });
  expect(client.query.mock.calls[0][0]).toContain('FROM users WHERE email_blind_index = $2 AND deleted_at IS NULL');
  expect(client.query.mock.calls[0][0]).toContain('FROM platform_feature_invites WHERE LOWER(email) = $1');
  expect(client.query.mock.calls[0][1]).toEqual([email,invited.email_blind_index]);
});
