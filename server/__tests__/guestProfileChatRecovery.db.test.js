'use strict';
// Explicit disposable migrated PostgreSQL only. Email is synthetic; no
// credential, provider, actual guest or production database is involved.
jest.unmock('pg');
jest.unmock('../db');
jest.mock('../utils/email', () => ({ sendOTPEmail: jest.fn() }));
const { randomUUID } = require('node:crypto');
const { disposableDatabaseOptIn } = require('./helpers/statementTestDatabase');
const database = disposableDatabaseOptIn('GUEST_RECOVERY_TEST_DATABASE_URL');
if (database) process.env.DATABASE_URL = database;
const describeDb = database ? describe : describe.skip;
const { sendOTPEmail } = require('../utils/email');

jest.setTimeout(60000);
test('guest recovery real DB requires the explicit disposable test database', () => {
  expect(database === '' || database.includes('/credit_statement_test')).toBe(true);
});

describeDb('guest recovery against the migrated schema', () => {
  let pool;
  let service;
  let inbound;
  const helperId = randomUUID();
  const sessions = [];
  const email = `synthetic-guest-${helperId}@example.invalid`;
  const previousCode = '123456';
  const previousAccess = 'PREVIOUSACCESSCODE';

  beforeAll(async () => {
    pool = require('../db');
    service = require('../services/guestProfileChatVerification');
    inbound = require('../security/guestInboundBodyEncryption');
    await pool.query(`INSERT INTO users (id,email,password_hash,first_name,last_name,role,email_verified,is_active,totp_enabled)
      VALUES ($1,$2,'x','Synthetic','Recovery','helper',TRUE,TRUE,TRUE)`,
    [helperId, `synthetic-helper-${helperId}@example.invalid`]);
  });
  beforeEach(() => sendOTPEmail.mockReset().mockResolvedValue({ success: true }));
  afterAll(async () => {
    if (!pool) return;
    await pool.query('DELETE FROM guest_profile_chat_verifications WHERE session_id = ANY($1::uuid[])', [sessions]);
    await pool.query('DELETE FROM guest_profile_chat_inbound WHERE id = ANY($1::uuid[])', [sessions]);
    // Synthetic users are not deleted by established shared DB test policy.
    await pool.end();
  });

  async function fixture({ returning = false, sends = 1, old = false, status = 'pending' } = {}) {
    const inserted = await inbound.insertInbound(pool, 'pending', [helperId, null, 'Synthetic guest', email, '15']);
    const id = inserted.rows[0].id;
    sessions.push(id);
    await pool.query(`UPDATE guest_profile_chat_inbound SET guest_verified_at = CASE WHEN $2 THEN NOW() - INTERVAL '2 days' ELSE NULL END,
      guest_history_access_code_hash = $3, guest_history_access_code_expires_at = NOW()+INTERVAL '10 days',
      verification_send_count = $4, verification_last_sent_at = NOW()-INTERVAL '2 minutes', verification_status=$5
      WHERE id=$1`, [id, returning, service.hash(previousAccess), sends, status]);
    for (let i = 0; i < sends; i += 1) {
      await pool.query(`INSERT INTO guest_profile_chat_verifications (session_id,email,code_hash,expires_at,consumed_at,created_at)
        VALUES ($1,$2,$3,NOW()+INTERVAL '10 minutes',CASE WHEN $4 THEN NOW()-INTERVAL '2 days' ELSE NULL END,
          CASE WHEN $4 THEN NOW()-INTERVAL '2 days' ELSE NOW()-INTERVAL '2 minutes' END)`,
      [id, email, service.hash(previousCode), old]);
    }
    return id;
  }

  const resend = id => service.resendGuestCode({ sessionId: id, guestEmail: email });
  const snapshot = async id => ({
    session: (await pool.query(`SELECT verification_send_count,verification_last_sent_at,guest_history_access_code_hash,
      guest_history_access_code_expires_at,verification_status FROM guest_profile_chat_inbound WHERE id=$1`, [id])).rows[0],
    codes: (await pool.query(`SELECT id,code_hash,attempts,consumed_at,created_at FROM guest_profile_chat_verifications
      WHERE session_id=$1 ORDER BY created_at,id`, [id])).rows,
  });

  test('returning pending history can resend; only the new emailed OTP/access code completes, not a second resend after verify', async () => {
    const id = await fixture({ returning: true });
    await expect(resend(id)).resolves.toMatchObject({ sessionId: id, expiresInSeconds: 900 });
    expect(sendOTPEmail).toHaveBeenCalledTimes(1);
    const [, otp, , { accessCode }] = sendOTPEmail.mock.calls[0];
    expect(accessCode).not.toBe(previousAccess);
    await expect(service.verifyGuestCode({ sessionId: id, guestEmail: email, code: otp, accessCode: previousAccess }))
      .rejects.toMatchObject({ code: 'invalid_access_code' });
    if (otp !== previousCode) {
      await expect(service.verifyGuestCode({ sessionId: id, guestEmail: email, code: previousCode, accessCode }))
        .rejects.toMatchObject({ code: 'invalid_code' });
    }
    const result = await service.verifyGuestCode({ sessionId: id, guestEmail: email, code: otp, accessCode });
    expect(result.sessionId).toBe(id);
    expect(await service.loadVerifiedGuestSession(result.guestToken, id)).toMatchObject({ id, helper_id: helperId });
    await expect(service.verifyGuestCode({ sessionId: id, guestEmail: email, code: otp, accessCode })).rejects.toMatchObject({ code: 'invalid_code' });
    await expect(resend(id)).rejects.toMatchObject({ code: 'resend_failed' });
    expect(sendOTPEmail).toHaveBeenCalledTimes(1);
  });

  test('rolling day prunes the budget, but five recent sends and the one-minute cooldown still deny without email', async () => {
    const priorDay = await fixture({ returning: true, sends: 5, old: true });
    await expect(resend(priorDay)).resolves.toMatchObject({ sessionId: priorDay });
    await expect(resend(priorDay)).rejects.toMatchObject({ code: 'verification_send_limited', status: 429 });
    expect(sendOTPEmail).toHaveBeenCalledTimes(1);
    const recent = await fixture({ returning: true, sends: 5 });
    await expect(resend(recent)).rejects.toMatchObject({ code: 'verification_send_limited', status: 429 });
    expect(sendOTPEmail).toHaveBeenCalledTimes(1);
  });

  test.each([false,true])('delivery failure preserves previous OTP and access code (returning=%s)', async (returning) => {
    const id = await fixture({ returning });
    const before = await snapshot(id);
    sendOTPEmail.mockResolvedValueOnce({ success: false, error: 'Synthetic delivery outage' });
    await expect(resend(id)).rejects.toMatchObject({ code: 'guest_email_delivery_unavailable' });
    expect(await snapshot(id)).toEqual(before);
    const result = await service.verifyGuestCode({ sessionId: id, guestEmail: email, code: previousCode, ...(returning ? { accessCode: previousAccess } : {}) });
    expect(result.sessionId).toBe(id);
  });

  test('concurrent resends share the row lock and send only one email', async () => {
    const id = await fixture({ returning: true });
    const outcomes = await Promise.allSettled([resend(id), resend(id)]);
    expect(outcomes.filter(result => result.status === 'fulfilled')).toHaveLength(1);
    expect(outcomes.find(result => result.status === 'rejected').reason)
      .toMatchObject({ status: 429, code: 'verification_send_limited' });
    expect(sendOTPEmail).toHaveBeenCalledTimes(1);
  });

  test('explicitly expired or claimed sessions cannot issue a token even with an outstanding OTP', async () => {
    const expired = await fixture({ status: 'expired' });
    await expect(service.verifyGuestCode({ sessionId: expired, guestEmail: email, code: previousCode }))
      .rejects.toMatchObject({ code: 'invalid_code' });
    const claimed = await fixture();
    await pool.query('UPDATE guest_profile_chat_inbound SET claimed_user_id=$2 WHERE id=$1', [claimed, helperId]);
    await expect(service.verifyGuestCode({ sessionId: claimed, guestEmail: email, code: previousCode }))
      .rejects.toMatchObject({ code: 'invalid_code' });
  });

  test('a pre-claim bearer token loses guest authority after account claim', async () => {
    const id = await fixture();
    const result = await service.verifyGuestCode({ sessionId: id, guestEmail: email, code: previousCode });
    expect(await service.loadVerifiedGuestSession(result.guestToken, id)).toMatchObject({ id });
    await pool.query('UPDATE guest_profile_chat_inbound SET claimed_user_id=$2 WHERE id=$1', [id, helperId]);
    await expect(service.loadVerifiedGuestSession(result.guestToken, id)).resolves.toBeNull();
  });

  test('expired history, mismatched email and claimed session cannot resend', async () => {
    const expired = await fixture({ returning: true });
    await pool.query("UPDATE guest_profile_chat_inbound SET guest_history_access_code_expires_at=NOW()-INTERVAL '1 day' WHERE id=$1", [expired]);
    await expect(resend(expired)).rejects.toMatchObject({ code: 'resend_failed' });
    const claimed = await fixture({ returning: true });
    await expect(service.resendGuestCode({ sessionId: claimed, guestEmail: 'different@example.invalid' })).rejects.toMatchObject({ code: 'resend_failed' });
    await pool.query('UPDATE guest_profile_chat_inbound SET claimed_user_id=$2 WHERE id=$1', [claimed, helperId]);
    await expect(resend(claimed)).rejects.toMatchObject({ code: 'resend_failed' });
    expect(sendOTPEmail).not.toHaveBeenCalled();
  });
});
