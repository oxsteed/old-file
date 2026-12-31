'use strict';

/**
 * Control-state slice 1 (D-1230/D-1233/D-1234/D-1236): invite machinery.
 * Real database, mounted service/controller evidence:
 *   - an invite is created before any account exists (email-keyed);
 *   - the grant mints ONLY after email verification, in the verification
 *     transaction, on both signup paths (registration OTP and login OTP);
 *   - an unverified signup gets nothing; an expired invite mints nothing;
 *   - revoke works both ways (pending invite, minted grant);
 *   - an accepted investor invite mints investor.participate +
 *     investor.reporting with an overview audience, and the admission is
 *     approved (the old dead end: admission row, no grant, review queue).
 *
 * Skips unless ACCESS_TEST_DATABASE_URL is a loopback disposable database
 * (credit_statement_test or pa_tN) that has been migrated.
 */

process.env.OTP_HMAC_SECRET = 'slice1-test-secret';

jest.unmock('pg');

const crypto = require('crypto');
const { userContactColumns } = require('../security/contactFields');

const RAW_URL = process.env.ACCESS_TEST_DATABASE_URL || '';
function isDisposableDb(value) {
  try {
    const url = new URL(value);
    return ['postgres:', 'postgresql:'].includes(url.protocol)
      && ['127.0.0.1', 'localhost', '::1', '[::1]'].includes(url.hostname)
      && /^\/(credit_statement_test|pa_t\d+)$/.test(url.pathname);
  } catch { return false; }
}
if (RAW_URL && !isDisposableDb(RAW_URL)) throw new Error('Slice 1 DB tests require a loopback disposable database');
const CAN_RUN_DB = isDisposableDb(RAW_URL);
const ddescribe = CAN_RUN_DB ? describe : describe.skip;

if (CAN_RUN_DB) {
  process.env.DATABASE_URL = RAW_URL;
  process.env.LOG_LEVEL = 'error';
}

jest.mock('../utils/email', () => ({
  sendEmail: jest.fn(async () => ({ success: true })),
  sendOTPEmail: jest.fn(async () => ({ success: true })),
}));

jest.setTimeout(120000);

const OTP_SECRET = 'slice1-test-secret';
const hashOtp = (otp) => crypto.createHmac('sha256', OTP_SECRET).update(String(otp)).digest('hex');
const emailFor = (label) => `slice1-${label}-${crypto.randomUUID()}@example.invalid`;

function stubRes() {
  const res = {};
  res.status = jest.fn().mockReturnValue(res);
  res.json = jest.fn().mockReturnValue(res);
  res.cookie = jest.fn().mockReturnValue(res);
  res.setHeader = jest.fn().mockReturnValue(res);
  res.set = jest.fn().mockReturnValue(res);
  return res;
}

ddescribe('control-state slice 1 invites (real database)', () => {
  let pool;
  let featureService;
  let investorService;
  let auth;
  let helperRegistration;
  let sendEmail;
  let sendOTPEmail;
  let adminId;

  async function newUser(label, { role = 'customer', emailVerified = true } = {}) {
    const id = crypto.randomUUID();
    const email = emailFor(label);
    const contact=userContactColumns(id,{email,phone:null});
    await pool.query(
      `INSERT INTO users (id, email, password_hash, first_name, last_name, role, email_verified, is_active,email_encrypted,email_blind_index,phone_encrypted,phone_blind_index)
       VALUES ($1, $2, 'x', $3, 'Fixture', $4, $5, TRUE,$6,$7,$8,$9)`,
      [id, email, label, role, emailVerified,contact.email_encrypted,contact.email_blind_index,contact.phone_encrypted,contact.phone_blind_index],
    );
    return { id, email };
  }

  async function grantCount(sql, params) {
    return Number((await pool.query(sql, params)).rows[0].n);
  }

  beforeAll(async () => {
    pool = require('../db');
    featureService = require('../services/access/featureAccessService');
    investorService = require('../services/investorInvitationService');
    auth = require('../controllers/authController');
    helperRegistration = require('../controllers/helperRegistrationController');
    ({ sendEmail, sendOTPEmail } = require('../utils/email'));
    adminId = (await newUser('admin', { role: 'super_admin' })).id;
  });

  beforeEach(() => { jest.clearAllMocks(); });

  test('invite created pre-signup is email-keyed with no account attached', async () => {
    const email = emailFor('pre-signup');
    const { invites } = await featureService.createInvites({
      key: 'templates', emails: [email], expiresInDays: 14, adminId,
    });
    expect(invites).toHaveLength(1);
    expect(invites[0].code).toMatch(/^[A-Z2-9]{5}-[A-Z2-9]{5}$/);
    const { rows } = await pool.query(
      'SELECT email, user_id, status, expires_at, created_by FROM platform_feature_invites WHERE id = $1',
      [invites[0].id],
    );
    expect(rows[0].email).toBe(email);
    expect(rows[0].user_id).toBeNull();
    expect(rows[0].status).toBe('sent');
    expect(rows[0].created_by).toBe(adminId);
    expect(new Date(rows[0].expires_at).getTime()).toBeGreaterThan(Date.now());
    expect(await grantCount(
      'SELECT COUNT(*)::int AS n FROM platform_feature_grants WHERE feature_key = $1 AND user_id IS NOT NULL AND user_id IN (SELECT id FROM users WHERE email = $2)',
      ['templates', email],
    )).toBe(0);
  });

  test('unverified signup gets nothing; the grant mints only after email verification (registration OTP)', async () => {
    const email = emailFor('reg-otp');
    await featureService.createInvites({ key: 'templates', emails: [email], expiresInDays: 14, adminId });
    const token = crypto.randomBytes(16).toString('hex');
    await pool.query(
      `INSERT INTO pending_registrations
         (token, email, password_hash, first_name, last_name, phone, zip_code,
          age_confirmed, terms_accepted_at, terms_version, role, default_mode, country,
          otp_code, otp_expires_at, expires_at)
       VALUES ($1, $2, 'x', 'Reg', 'Fixture', '5550100', '90210',
               TRUE, NOW(), $4, 'customer', 'customer', 'US',
               $3, NOW() + interval '15 minutes', NOW() + interval '30 minutes')`,
      [token, email, hashOtp('123456'), require('../constants/termsConfig').TERMS_CONFIG.terms_of_service.version],
    );
    // Before verification: no account, no grant.
    expect(await grantCount(
      'SELECT COUNT(*)::int AS n FROM platform_feature_grants WHERE feature_key = $1 AND user_id IN (SELECT id FROM users WHERE email = $2)',
      ['templates', email],
    )).toBe(0);

    const res = stubRes();
    await auth.verifyRegistrationOTP(
      { body: { token, otp: '123456', email }, headers: {}, socket: {}, ip: '127.0.0.1' },
      res,
    );
    expect(res.status).toHaveBeenCalledWith(201);
    const { rows: users } = await pool.query(
      'SELECT id, email_verified FROM users WHERE email = $1', [email],
    );
    expect(users).toHaveLength(1);
    expect(users[0].email_verified).toBe(true);
    const { rows: grants } = await pool.query(
      `SELECT g.feature_key, g.source, i.status AS invite_status
         FROM platform_feature_grants g
         JOIN platform_feature_invites i ON i.id = g.source_id
        WHERE g.feature_key = $1 AND g.user_id = $2 AND g.revoked_at IS NULL`,
      ['templates', users[0].id],
    );
    expect(grants).toHaveLength(1);
    expect(grants[0].source).toBe('invite');
    expect(grants[0].invite_status).toBe('redeemed');
  });

  test('grant mints only after email verification (login OTP path)', async () => {
    const user = await newUser('login-otp', { emailVerified: false });
    // Point an invite at this account's email so the mint has something to redeem.
    await featureService.createInvites({ key: 'templates', emails: [user.email], expiresInDays: 14, adminId });
    await pool.query(
      `UPDATE users SET otp_code = $2, otp_expires_at = NOW() + interval '15 minutes' WHERE id = $1`,
      [user.id, hashOtp('654321')],
    );
    expect(await grantCount(
      'SELECT COUNT(*)::int AS n FROM platform_feature_grants WHERE feature_key = $1 AND user_id = $2 AND revoked_at IS NULL',
      ['templates', user.id],
    )).toBe(0);

    const res = stubRes();
    await auth.verifyOTP(
      { body: { email: user.email, otp: '654321' }, ip: '127.0.0.1' },
      res,
    );
    expect(res.json).toHaveBeenCalledWith({ message: 'Email verified' });
    expect(await grantCount(
      'SELECT COUNT(*)::int AS n FROM platform_feature_grants WHERE feature_key = $1 AND user_id = $2 AND revoked_at IS NULL',
      ['templates', user.id],
    )).toBe(1);
  });

  test('grant mints only after email verification (helper signup OTP path)', async () => {
    const email = emailFor('helper-otp');
    await featureService.createInvites({ key: 'templates', emails: [email], expiresInDays: 14, adminId });
    const token = crypto.randomBytes(16).toString('hex');
    await pool.query(
      `INSERT INTO pending_registrations
         (token, email, password_hash, first_name, last_name, phone, zip_code,
          age_confirmed, terms_accepted_at, terms_version, role, country,
          otp_code, otp_expires_at, expires_at)
       VALUES ($1, $2, 'x', 'Help', 'Fixture', '5550100', '90210',
               TRUE, NOW(), '2026-03-20', 'helper', 'US',
               $3, NOW() + interval '15 minutes', NOW() + interval '30 minutes')`,
      [token, email, hashOtp('777888')],
    );
    expect(await grantCount(
      'SELECT COUNT(*)::int AS n FROM platform_feature_grants WHERE feature_key = $1 AND user_id IN (SELECT id FROM users WHERE email = $2)',
      ['templates', email],
    )).toBe(0);
    const res = stubRes();
    await helperRegistration.verifyOTP(
      { body: { token, otp: '777888' }, headers: {}, ip: '127.0.0.1' },
      res,
    );
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ message: 'Email verified' }));
    const { rows: users } = await pool.query(
      "SELECT id, email_verified FROM users WHERE email = $1", [email],
    );
    expect(users).toHaveLength(1);
    expect(users[0].email_verified).toBe(true);
    expect(await grantCount(
      'SELECT COUNT(*)::int AS n FROM platform_feature_grants WHERE feature_key = $1 AND user_id = $2 AND revoked_at IS NULL',
      ['templates', users[0].id],
    )).toBe(1);
  });

  test('email recycled to another account cannot claim an existing account-bound invite', async () => {
    const previous = await newUser('bound-original');
    const { invites } = await featureService.createInvites({
      key: 'templates', userIds: [previous.id], expiresInDays: 14, adminId,
    });
    const inviteId = invites[0].id;
    const originalInvite = (await pool.query('SELECT user_id,email,status FROM platform_feature_invites WHERE id=$1',[inviteId])).rows[0];
    expect(originalInvite).toEqual({user_id:previous.id,email:previous.email,status:'sent'});
    const previousChanged=userContactColumns(previous.id,{email:emailFor('bound-original-changed')});
    await pool.query('UPDATE users SET email=$2,email_encrypted=$3,email_blind_index=$4 WHERE id=$1',[previous.id,previousChanged.email,previousChanged.email_encrypted,previousChanged.email_blind_index]);
    const current = await newUser('bound-new-owner',{emailVerified:false});
    const currentChanged=userContactColumns(current.id,{email:previous.email});
    await pool.query('UPDATE users SET email=$2,email_encrypted=$3,email_blind_index=$4 WHERE id=$1',[current.id,currentChanged.email,currentChanged.email_encrypted,currentChanged.email_blind_index]);
    await pool.query("UPDATE users SET otp_code=$2,otp_expires_at=NOW()+interval '15 minutes' WHERE id=$1",[current.id,hashOtp('111222')]);
    const res=stubRes();
    await auth.verifyOTP({body:{email:previous.email,otp:'111222'},headers:{},ip:'127.0.0.1'},res);
    expect(res.json).toHaveBeenCalledWith({message:'Email verified'});
    expect(await grantCount('SELECT COUNT(*)::int AS n FROM platform_feature_grants WHERE feature_key=$1 AND user_id=$2 AND revoked_at IS NULL',['templates',current.id])).toBe(0);
    expect((await pool.query('SELECT user_id,email,status,redeemed_by FROM platform_feature_invites WHERE id=$1',[inviteId])).rows[0])
      .toEqual({...originalInvite,redeemed_by:null});
  });

  test('an expired invite mints nothing on verification', async () => {
    const user = await newUser('expired', { emailVerified: false });
    const deadCode = crypto.randomUUID().replace(/-/g, '').slice(0, 10).toUpperCase();
    await pool.query(
      `INSERT INTO platform_feature_invites
         (feature_key, email, code_hash, status, expires_at, created_by)
       VALUES ('templates', $1, $2, 'sent', NOW() - interval '1 day', $3)`,
      [user.email, featureService.hashCode('templates', deadCode), adminId],
    );
    await pool.query(
      `UPDATE users SET otp_code = $2, otp_expires_at = NOW() + interval '15 minutes' WHERE id = $1`,
      [user.id, hashOtp('111222')],
    );
    const res = stubRes();
    await auth.verifyOTP({ body: { email: user.email, otp: '111222' }, ip: '127.0.0.1' }, res);
    expect(res.json).toHaveBeenCalledWith({ message: 'Email verified' });
    expect(await grantCount(
      'SELECT COUNT(*)::int AS n FROM platform_feature_grants WHERE feature_key = $1 AND user_id = $2 AND revoked_at IS NULL',
      ['templates', user.id],
    )).toBe(0);
    const { rows } = await pool.query(
      "SELECT status FROM platform_feature_invites WHERE email = $1 AND feature_key = 'templates'",
      [user.email],
    );
    expect(rows[0].status).toBe('sent');
  });

  test('revoke needs a reason; revoking a pending invite cancels it and is audited', async () => {
    const email = emailFor('revoke-pending');
    const { invites } = await featureService.createInvites({ key: 'templates', emails: [email], expiresInDays: 14, adminId });
    await expect(featureService.revokeInvite({ inviteId: invites[0].id, adminId, reason: '' }))
      .rejects.toMatchObject({ code: 'reason_required' });
    await expect(featureService.revokeInvite({ inviteId: invites[0].id, adminId, reason: 'nope' }))
      .rejects.toMatchObject({ code: 'reason_required' });
    const out = await featureService.revokeInvite({ inviteId: invites[0].id, adminId, reason: 'role filled by someone else' });
    expect(out.revoked).toBe(true);
    const { rows } = await pool.query(
      "SELECT status FROM platform_feature_invites WHERE id = $1", [invites[0].id],
    );
    expect(rows[0].status).toBe('revoked');
    expect(await grantCount(
      "SELECT COUNT(*)::int AS n FROM admin_audit_log WHERE action = 'access_control.invite_revoked' AND target_key = 'templates'",
      [],
    )).toBeGreaterThan(0);
  });

  test('revoking a redeemed invite also removes the minted grant; revokeGrant removes a grant directly', async () => {
    const user = await newUser('revoke-minted', { emailVerified: false });
    const { invites } = await featureService.createInvites({ key: 'templates', emails: [user.email], expiresInDays: 14, adminId });
    await pool.query(
      `UPDATE users SET otp_code = $2, otp_expires_at = NOW() + interval '15 minutes' WHERE id = $1`,
      [user.id, hashOtp('333444')],
    );
    await auth.verifyOTP({ body: { email: user.email, otp: '333444' }, ip: '127.0.0.1' }, stubRes());
    const { rows: grants } = await pool.query(
      `SELECT id FROM platform_feature_grants WHERE feature_key = 'templates' AND user_id = $1 AND revoked_at IS NULL`,
      [user.id],
    );
    expect(grants).toHaveLength(1);
    const revoked = await featureService.revokeInvite({ inviteId: invites[0].id, adminId, reason: 'access was a mistake' });
    expect(revoked.accessRemovedFor).toBe(user.id);
    expect(await grantCount(
      'SELECT COUNT(*)::int AS n FROM platform_feature_grants WHERE id = $1 AND revoked_at IS NOT NULL',
      [grants[0].id],
    )).toBe(1);

    // Direct grant revoke: redeem a second invite by code, then revoke it.
    const second = await featureService.createInvites({ key: 'templates', emails: [user.email], expiresInDays: 14, adminId });
    await featureService.redeemInvite({ key: 'templates', code: second.invites[0].code, user: { id: user.id, email: user.email } });
    const { rows: grants2 } = await pool.query(
      `SELECT id FROM platform_feature_grants WHERE feature_key = 'templates' AND user_id = $1 AND revoked_at IS NULL`,
      [user.id],
    );
    expect(grants2).toHaveLength(1);
    await expect(featureService.revokeGrant({ grantId: grants2[0].id, adminId, reason: '' }))
      .rejects.toMatchObject({ code: 'reason_required' });
    await expect(featureService.revokeGrant({ grantId: grants2[0].id, adminId, reason: 'no longer needed' }))
      .resolves.toMatchObject({ revoked: true });
  });

  test('investor invite: no grants before accept; accept approves the admission and mints both grants plus the audience', async () => {
    const email = emailFor('investor');
    const created = await investorService.createInvitation({ email, createdBy: adminId });
    expect(created.email).toBe(email);
    const inviteCode = String(sendEmail.mock.calls[0][0].text.match(/code: (\d{8})/)[1]);
    const verified = await investorService.verifyInvitation({ id: created.id, email, inviteCode });
    expect(verified.proof).toBeTruthy();
    const verificationCode = String(sendOTPEmail.mock.calls[0][1]);
    // Verified the email, but not yet accepted: still no grants.
    expect(await grantCount(
      "SELECT COUNT(*)::int AS n FROM access_grants WHERE user_id IN (SELECT id FROM users WHERE email = $1) AND capability IN ('investor.participate', 'investor.reporting') AND status = 'active'",
      [email],
    )).toBe(0);

    const accepted = await investorService.acceptInvitation({
      email,
      proof: verified.proof,
      verificationCode,
      account: {
        password: 'slice1-Strong-Pass!', firstName: 'Inv', lastName: 'Estor',
        ageConfirmed: true, termsAccepted: true, country: 'US', preferredCurrency: 'USD',
      },
    });
    expect(accepted.created).toBe(true);
    expect(accepted.admission.status).toBe('approved');
    expect(accepted.grants.map((g) => g.capability).sort()).toEqual(['investor.participate', 'investor.reporting']);
    const { rows: grants } = await pool.query(
      `SELECT capability, status, provenance, provenance_reason FROM access_grants
        WHERE user_id = $1 AND capability IN ('investor.participate', 'investor.reporting')`,
      [accepted.user.id],
    );
    expect(grants).toHaveLength(2);
    for (const g of grants) {
      expect(g.status).toBe('active');
      expect(g.provenance).toBe('admin');
      expect(g.provenance_reason).toBe('investor_invite');
    }
    const reporting = grants.find((g) => g.capability === 'investor.reporting');
    const { rows: audiences } = await pool.query(
      `SELECT a.audience_key, a.datasets, a.status, g.id AS grant_id
         FROM investor_reporting_audiences a JOIN access_grants g ON g.id = a.grant_id
        WHERE a.user_id = $1 AND g.capability = 'investor.reporting'`,
      [accepted.user.id],
    );
    expect(audiences).toHaveLength(1);
    expect(audiences[0].audience_key).toBe('invited-investor');
    expect(audiences[0].datasets).toEqual(['overview']);
    expect(audiences[0].status).toBe('active');
    expect(reporting).toBeTruthy();
    // The admission bridge now admits the investor to the invest feature.
    const { rows: bridge } = await pool.query(
      `SELECT 1 FROM investor_admissions WHERE user_id = $1 AND status IN ('pending_review', 'approved')`,
      [accepted.user.id],
    );
    expect(bridge).toHaveLength(1);
  });

  test('investor invite revoke needs a reason; revoking a consumed invite removes the minted access', async () => {
    const email = emailFor('investor-revoke');
    const created = await investorService.createInvitation({ email, createdBy: adminId });
    const inviteCode = String(sendEmail.mock.calls[0][0].text.match(/code: (\d{8})/)[1]);
    const verified = await investorService.verifyInvitation({ id: created.id, email, inviteCode });
    const accepted = await investorService.acceptInvitation({
      email,
      proof: verified.proof,
      verificationCode: String(sendOTPEmail.mock.calls[0][1]),
      account: {
        password: 'slice1-Strong-Pass!', firstName: 'Inv', lastName: 'Estor',
        ageConfirmed: true, termsAccepted: true, country: 'US', preferredCurrency: 'USD',
      },
    });
    expect(accepted.admission.status).toBe('approved');
    await expect(investorService.revokeInvitation({ id: created.id, adminId, reason: '' }))
      .rejects.toMatchObject({ code: 'reason_required' });
    const out = await investorService.revokeInvitation({ id: created.id, adminId, reason: 'investor withdrew interest' });
    expect(out.accessRemovedFor).toBe(accepted.user.id);
    const { rows: grants } = await pool.query(
      `SELECT status FROM access_grants WHERE user_id = $1 AND capability IN ('investor.participate', 'investor.reporting')`,
      [accepted.user.id],
    );
    expect(grants).toHaveLength(2);
    expect(grants.every((g) => g.status === 'revoked')).toBe(true);
    const { rows: admissions } = await pool.query(
      'SELECT status FROM investor_admissions WHERE invitation_id = $1', [created.id],
    );
    expect(admissions[0].status).toBe('withdrawn');
    const { rows: audiences } = await pool.query(
      `SELECT status FROM investor_reporting_audiences WHERE user_id = $1`,
      [accepted.user.id],
    );
    expect(audiences).toHaveLength(1);
    expect(audiences[0].status).toBe('revoked');
    expect(await grantCount(
      "SELECT COUNT(*)::int AS n FROM admin_audit_log WHERE action = 'investor_invitation_revoked' AND target_key = $1",
      [created.id],
    )).toBe(1);
  });
});
