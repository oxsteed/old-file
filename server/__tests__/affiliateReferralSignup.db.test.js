'use strict';

// Group 15 Slice 6b (D-822): real-database execution test for the
// referral-link signup carry — `aff` travels from /join through
// register/start into pending_registrations, and OTP verify records one
// pending attribution row when (and only when) the link is still active
// and belongs to the referrer's program. Signup never fails because of
// a link: an unknown, archived, or mismatched code is ignored and the
// base `ref` referral still applies.
//
// Explicit opt-in to the shared disposable synthetic database; never load
// .env. Controllers are invoked directly (no HTTP), the same pattern as
// affiliateReferralLinks.db.test.js. OTP setup mirrors
// registerResume.db.test.js (mocked registrations-open gate, HMAC code).
jest.unmock('pg');
jest.unmock('../utils/transaction');
const databaseUrl = process.env.STATEMENT_TEST_DATABASE_URL;
const permitted = (() => {
  try {
    const u = new URL(databaseUrl);
    return ['postgres:', 'postgresql:'].includes(u.protocol)
      && ['127.0.0.1', 'localhost', '[::1]'].includes(u.hostname)
      && u.pathname === '/credit_statement_test';
  } catch { return false; }
})();
if (permitted) process.env.DATABASE_URL = databaseUrl;
const dbDescribe = permitted ? describe : describe.skip;
const crypto = require('crypto');
const { bearerTokenCandidates } = require('../security/bearerTokens');

jest.setTimeout(60000);

const pool = require('../db');
const { generateReferralLinkCode } = require('../services/affiliateReferralLinks');
const { archiveReferralLink } = require('../controllers/affiliatePayoutsController');

test('affiliate referral signup DB suite requires explicit synthetic disposable database opt-in', () => {
  expect(permitted).toBe(Boolean(databaseUrl && permitted));
});

dbDescribe('referral-link signup carry against the real database', () => {
  const tag = crypto.randomBytes(8).toString('hex');
  let ctrl;
  let hmac;

  beforeAll(() => {
    jest.spyOn(require('../services/platformSettingsCache'), 'areNewUserRegistrationsEnabled').mockResolvedValue(true);
    ctrl = require('../controllers/authController');
    const secret = process.env.OTP_HMAC_SECRET || process.env.JWT_SECRET;
    hmac = (otp) => crypto.createHmac('sha256', secret).update(String(otp)).digest('hex');
  });

  afterAll(async () => {
    delete process.env.ACCESS_CUSTOMER_FIRST_SIGNUP;
    await pool.query(
      `DELETE FROM affiliate_referral_attributions
        WHERE referrer_id IN (SELECT id FROM users WHERE email LIKE $1)`,
      [`affrefsign-${tag}-%`]
    );
    await pool.query(
      `DELETE FROM affiliate_referral_links
        WHERE owner_id IN (SELECT id FROM users WHERE email LIKE $1)`,
      [`affrefsign-${tag}-%`]
    );
    await pool.query(
      `DELETE FROM affiliate_programs
        WHERE helper_id IN (SELECT id FROM users WHERE email LIKE $1)`,
      [`affrefsign-${tag}-%`]
    );
    await pool.query(`DELETE FROM pending_registrations WHERE email LIKE $1`, [`affrefsign-${tag}-%`]);
    if (pool) await pool.end();
  });

  function fakeRes() {
    const res = { statusCode: 200, body: null, headers: {}, cookies: {} };
    res.status = (c) => { res.statusCode = c; return res; };
    res.json = (b) => { res.body = b; return res; };
    res.set = (k, v) => { res.headers[k] = v; return res; };
    res.setHeader = res.set;
    res.cookie = (k, v) => { res.cookies[k] = v; return res; };
    res.clearCookie = () => res;
    res.getHeader = (k) => res.headers[k];
    return res;
  }
  const fakeReq = (body) => ({ body, headers: { 'user-agent': 'jest' }, ip: '127.0.0.1', socket: {}, get: () => undefined, cookies: {} });

  async function makeOwner() {
    const id = crypto.randomUUID();
    const label = `affrefsign-${tag}-${id.slice(0, 8)}`;
    const referralCode = crypto.randomBytes(6).toString('hex');
    const { rows: [u] } = await pool.query(
      `INSERT INTO users(id, email, password_hash, first_name, last_name, role, email_verified, is_active, referral_code)
       VALUES ($1, $2, 'synthetic-fixture', 'Synthetic', 'Refsign', 'helper', true, true, $3)
       RETURNING id, referral_code`,
      [id, `${label}@example.test`, referralCode]
    );
    const { rows: [p] } = await pool.query(
      `INSERT INTO affiliate_programs(helper_id, program_type, commission_rate, status)
       VALUES ($1, 'custom', 7.5, 'active') RETURNING id`,
      [u.id]
    );
    const code = generateReferralLinkCode();
    const { rows: [l] } = await pool.query(
      `INSERT INTO affiliate_referral_links(affiliate_program_id, owner_id, code, label, status)
       VALUES ($1, $2, $3, 'signup-carry', 'active') RETURNING id, code`,
      [p.id, u.id, code]
    );
    return { owner: u, programId: p.id, link: l };
  }

  async function startSignup({ ref, aff } = {}) {
    process.env.ACCESS_CUSTOMER_FIRST_SIGNUP = 'true';
    const email = `affrefsign-${tag}-${crypto.randomUUID()}@example.invalid`;
    const start = fakeRes();
    await ctrl.startRegistration(fakeReq({
      email, password: 'Str0ng!Passw0rd', firstName: 'Ada', lastName: 'Fixture', phone: '6145550100',
      zip: '43215', addressLine1: '1 Main St', city: 'Columbus', state: 'OH', country: 'US', ageConfirmed: true,
      signupIntent: 'join_workforce',
      ...(ref ? { ref } : {}),
      ...(aff ? { aff } : {}),
    }), start);
    return { email, start };
  }

  async function armOtp(token) {
    await pool.query(
      `UPDATE pending_registrations SET terms_accepted_at = NOW(), terms_version = '2026-10-13', otp_code = $2,
              otp_expires_at = NOW() + interval '10 minutes' WHERE token = ANY($1::text[])`,
      [bearerTokenCandidates(token), hmac('123456')]
    );
  }

  async function pendingRow(email) {
    const { rows } = await pool.query(
      'SELECT referral_ref, referral_link_code FROM pending_registrations WHERE email = $1',
      [email]
    );
    return rows[0] || null;
  }

  test('start stores the link code when ref and aff resolve to the same program', async () => {
    const { owner, link } = await makeOwner();
    const { email, start } = await startSignup({ ref: owner.referral_code, aff: link.code });
    expect(start.statusCode).toBe(200);
    const pending = await pendingRow(email);
    expect(pending.referral_ref).toBe(owner.referral_code);
    expect(pending.referral_link_code).toBe(link.code);
  });

  test('start ignores an unknown or malformed aff code and signup still proceeds', async () => {
    const { owner } = await makeOwner();
    for (const bad of ['doesnotexist12', 'short', 'bad code!!!!']) {
      const { email, start } = await startSignup({ ref: owner.referral_code, aff: bad });
      expect(start.statusCode).toBe(200);
      const pending = await pendingRow(email);
      expect(pending.referral_link_code).toBeNull();
    }
  });

  test('start ignores aff when there is no ref, and when the link belongs to another referrer', async () => {
    const { owner, link } = await makeOwner();
    const other = await makeOwner();
    const noRef = await startSignup({ aff: link.code });
    expect(noRef.start.statusCode).toBe(200);
    expect((await pendingRow(noRef.email)).referral_link_code).toBeNull();

    const mismatch = await startSignup({ ref: other.owner.referral_code, aff: link.code });
    expect(mismatch.start.statusCode).toBe(200);
    expect((await pendingRow(mismatch.email)).referral_link_code).toBeNull();
  });

  test('verify records one pending attribution and sets referred_by', async () => {
    const { owner, link } = await makeOwner();
    const { email, start } = await startSignup({ ref: owner.referral_code, aff: link.code });
    expect(start.statusCode).toBe(200);
    await armOtp(start.body.token);
    const verify = fakeRes();
    await ctrl.verifyRegistrationOTP(fakeReq({ token: start.body.token, otp: '123456' }), verify);
    expect(verify.statusCode).toBe(201);
    const newUserId = verify.body.user.id;
    const { rows: [user] } = await pool.query(
      'SELECT referred_by FROM users WHERE id = $1', [newUserId]
    );
    expect(user.referred_by).toBe(owner.id);
    const { rows: attrs } = await pool.query(
      `SELECT * FROM affiliate_referral_attributions
        WHERE referral_link_id = $1 AND referred_user_id = $2`,
      [link.id, newUserId]
    );
    expect(attrs).toHaveLength(1);
    expect(attrs[0].status).toBe('pending');
    expect(attrs[0].affiliate_program_id).toBeTruthy();
    expect(attrs[0].referrer_id).toBe(owner.id);
  });

  test('verify records nothing when the link was archived after start, and signup still succeeds', async () => {
    const { owner, link, programId } = await makeOwner();
    const { email, start } = await startSignup({ ref: owner.referral_code, aff: link.code });
    expect(start.statusCode).toBe(200);
    const archived = fakeRes();
    await archiveReferralLink(
      { user: { id: owner.id }, params: { programId, linkId: link.id } },
      archived
    );
    expect(archived.statusCode).toBe(200);
    await armOtp(start.body.token);
    const verify = fakeRes();
    await ctrl.verifyRegistrationOTP(fakeReq({ token: start.body.token, otp: '123456' }), verify);
    expect(verify.statusCode).toBe(201);
    const newUserId = verify.body.user.id;
    const { rows: [user] } = await pool.query(
      'SELECT referred_by FROM users WHERE id = $1', [newUserId]
    );
    expect(user.referred_by).toBe(owner.id);
    const { rows: attrs } = await pool.query(
      `SELECT COUNT(*)::int AS n FROM affiliate_referral_attributions WHERE referral_link_id = $1`,
      [link.id]
    );
    expect(attrs[0].n).toBe(0);
  });
});
