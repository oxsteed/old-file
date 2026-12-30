'use strict';

// The common setup replaces transactions with direct callbacks. Exercise
// the real BEGIN/COMMIT/ROLLBACK wrapper for eligibility and lock proofs.
jest.unmock('../utils/transaction');

// Native row-lock races against the existing disposable migrated PG16 CI DB.
// Never load / use production credentials. No external providers are called.
jest.unmock('pg');
const crypto = require('node:crypto');
const raw = process.env.ACCESS_TEST_DATABASE_URL || '';
const allowed = (() => {
  try {
    const u = new URL(raw);
    return ['postgres:', 'postgresql:'].includes(u.protocol)
      && ['127.0.0.1', 'localhost', '::1', '[::1]'].includes(u.hostname)
      && /^\/(credit_statement_test|pa_t\d+)$/.test(u.pathname);
  } catch { return false; }
})();
if ((raw || process.env.STATEMENT_REQUIRE_DB_TESTS === 'true') && !allowed) throw Error('Auth recovery race tests require a disposable loopback database');
if (allowed) process.env.DATABASE_URL = raw;
process.env.OTP_HMAC_SECRET = 'synthetic-recovery-race-otp-secret';
const { issueBearerToken } = require('../security/bearerTokens');
const { sendPasswordResetEmail, sendOTPEmail } = require('../utils/email');
const { sendOTPSMS } = require('../utils/sms');
const revocation = require('../services/tokenRevocationService');

function res() {
  const r = {};
  r.status = jest.fn().mockReturnValue(r);
  r.json = jest.fn().mockReturnValue(r);
  return r;
}
const req = body => ({ body, headers: {}, ip: '127.0.0.1' });
const otp = '123456';
const invalidOtp = { error: 'Invalid or expired OTP' };
const otpHash = crypto.createHmac('sha256', process.env.OTP_HMAC_SECRET).update(otp).digest('hex');
const ddescribe = allowed ? describe : describe.skip;
jest.setTimeout(30000);

ddescribe('inactive identity recovery races in migrated PostgreSQL', () => {
  let pool, auth;
  beforeAll(() => {
    pool = require('../db');
    auth = require('../controllers/authController');
  });
  beforeEach(() => {
    sendPasswordResetEmail.mockClear();
    sendOTPEmail.mockClear();
    sendOTPSMS.mockClear();
    revocation.revokeAllUserTokens.mockClear();
  });
  afterAll(async () => { await pool.end(); });

  async function fixture() {
    const id = crypto.randomUUID();
    const email = 'recovery-inactive-' + id + '@example.invalid';
    const bearer = issueBearerToken();
    await pool.query(`INSERT INTO users (id,email,password_hash,first_name,last_name,role,is_active,email_verified,
      reset_token,reset_token_expires,otp_code,otp_expires_at)
      VALUES ($1,$2,'synthetic-original','Synthetic','Fixture','customer',TRUE,FALSE,$3,
        NOW()+interval '15 minutes',$4,NOW()+interval '15 minutes')`, [id,email,bearer.stored,otpHash]);
    return { id,email,bearer };
  }

  // Hold an actual deactivation/deletion UPDATE in one transaction. Wait
  // until PostgreSQL confirms the controller's other session is blocked on
  // it, then commit. This tests EPQ/row-lock semantics, not timing guesses.
  async function loseToDeactivation(user, run, deleted = false) {
    const c = await pool.connect();
    let running;
    try {
      await c.query('BEGIN');
      const pid = (await c.query('SELECT pg_backend_pid() AS pid')).rows[0].pid;
      await c.query(deleted ? 'UPDATE users SET deleted_at=NOW() WHERE id=$1' : 'UPDATE users SET is_active=FALSE WHERE id=$1', [user.id]);
      running = run();
      let blocked = false;
      const deadline = Date.now() + 5000;
      while (Date.now() < deadline && !blocked) {
        const value = await pool.query('SELECT EXISTS (SELECT 1 FROM pg_stat_activity WHERE $1::int = ANY(pg_blocking_pids(pid))) AS blocked', [pid]);
        blocked = value.rows[0].blocked;
        if (!blocked) await new Promise(resolve => setTimeout(resolve, 20));
      }
      expect(blocked).toBe(true);
      await c.query('COMMIT');
      await running;
    } finally {
      await c.query('ROLLBACK').catch(() => {});
      c.release();
      if (running) await running;
    }
  }
  async function unchanged(user) {
    const row = (await pool.query('SELECT password_hash,reset_token,email_verified,otp_code FROM users WHERE id=$1',[user.id])).rows[0];
    expect(row.password_hash).toBe('synthetic-original');
    expect(row.reset_token).toBe(user.bearer.stored);
    expect(row.email_verified).toBe(false);
    expect(row.otp_code).toBe(otpHash);
  }

  test('password reset issuance loses to real concurrent deactivation: no stored token change or send', async () => {
    const user = await fixture(), r = res();
    await loseToDeactivation(user, () => auth.forgotPassword(req({email:user.email}),r));
    expect(r.json).toHaveBeenCalledWith({ message: 'If that email exists, a reset link has been sent.' });
    expect(sendPasswordResetEmail).not.toHaveBeenCalled();
    await unchanged(user);
  });

  test('password reset redemption loses to real concurrent deletion: no revocation or credential rotation', async () => {
    const user = await fixture(), r = res();
    await loseToDeactivation(user, () => auth.resetPassword(req({token:user.bearer.token,password:'NewPass123!'}),r), true);
    expect(r.status).toHaveBeenCalledWith(400);
    expect(r.json).toHaveBeenCalledWith({ error:'Reset link is invalid or expired.' });
    expect(revocation.revokeAllUserTokens).not.toHaveBeenCalled();
    await unchanged(user);
  });

  test('OTP consume loses to real concurrent deactivation: no verified email or grant', async () => {
    const user = await fixture(), r = res();
    await loseToDeactivation(user, () => auth.verifyOTP(req({email:user.email,otp}),r));
    expect(r.status).toHaveBeenCalledWith(400);
    expect(r.json).toHaveBeenCalledWith(invalidOtp);
    await unchanged(user);
    const n = (await pool.query('SELECT count(*)::int AS n FROM platform_feature_grants WHERE user_id=$1',[user.id])).rows[0].n;
    expect(n).toBe(0);
  });
});
