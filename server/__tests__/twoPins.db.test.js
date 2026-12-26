'use strict';
// Two PINs stay separate (D-2283), against real migrated PostgreSQL
// (disposable credit_statement_test only). The station PIN moves
// cash; the recovery PIN restores the account with face plus PIN.
// Neither satisfies the other job, setting one never creates the
// other, and the station PIN endpoint refuses a session alone.
jest.unmock('pg');
jest.unmock('../db');
jest.unmock('../utils/transaction');

const { disposableDatabaseOptIn } = require('./helpers/statementTestDatabase');
const database = disposableDatabaseOptIn('TWO_PINS_TEST_DATABASE_URL');
if (database) process.env.DATABASE_URL = database;
const describeDb = database ? describe : describe.skip;

const bcrypt = require('bcrypt');
const express = require('express');
const request = require('supertest');
const jwt = require('jsonwebtoken');

describeDb('two PINs: separation, step-up, remedy', () => {
  jest.setTimeout(60000);
  let pool; let stations; let verify; let vc; let cashback; let credit;
  let customer; let agent; let admin; let cross; let fresh; let noIdentity;
  let station; let priorRail;
  const tag = `tp${Date.now()}`;
  const PASSWORD = 'correct horse battery staple';

  const walletBalance = async (uid, cur) => {
    const { rows } = await pool.query(
      `SELECT balance_cents FROM oxsteed_credit_accounts
        WHERE account_type='customer_wallet' AND customer_id=$1 AND currency_code=$2`,
      [uid, cur]);
    return rows[0] ? Number(rows[0].balance_cents) : 0;
  };
  const pinRow = async (uid) => (await pool.query(
    'SELECT * FROM credit_user_pins WHERE user_id=$1', [uid])).rows[0] || null;
  const tokenFor = (id) => jwt.sign(
    { id, role: 'customer', typ: 'access', sid: `two-pins-${tag}` },
    process.env.JWT_SECRET, { algorithm: 'HS256', expiresIn: '5m' });

  beforeAll(async () => {
    pool = require('../db');
    stations = require('../services/creditStationsService');
    verify = require('../services/oxsteedVerifyService');
    vc = require('../services/verifyCrypto');
    cashback = require('../services/creditCashbackService');
    credit = require('../services/oxsteedCreditService');
    const flag = await pool.query(
      "SELECT is_enabled FROM feature_flags WHERE key='oxsteed_credit_enabled'");
    priorRail = flag.rows[0] ? flag.rows[0].is_enabled : null;
    await pool.query(
      `INSERT INTO feature_flags (key, is_enabled) VALUES ('oxsteed_credit_enabled', TRUE)
       ON CONFLICT (key) DO UPDATE SET is_enabled=TRUE`).catch(async () => {
      await pool.query("UPDATE feature_flags SET is_enabled=TRUE WHERE key='oxsteed_credit_enabled'");
    });
    await cashback.setConfig({ key: 'enabled', value: true, actorUserId: null });
    const passwordHash = await bcrypt.hash(PASSWORD, 4);
    const mk = async (name, role = 'customer', hash = 'x') => {
      const { rows } = await pool.query(
        `INSERT INTO users (email, password_hash, first_name, last_name, role)
         VALUES ($1,$2,$3,'Test',$4) RETURNING id`,
        [`${tag}-${name}@example.invalid`, hash, name, role]);
      return rows[0].id;
    };
    customer = await mk('customer', 'customer', passwordHash);
    agent = await mk('agent');
    admin = await mk('admin', 'admin');
    cross = await mk('cross');
    fresh = await mk('fresh');
    noIdentity = await mk('noidentity');
    process.env.OXSTEED_CREDIT_SERVICE_ADMIN_ID = admin;
    // Active station with prepaid inventory for the remedy flow.
    station = await stations.registerStation({
      ownerUserId: agent, name: `${tag} Station`, countryCode: 'HT',
    });
    await stations.completeTraining({ stationId: station.id, ownerUserId: agent });
    station = await stations.adminVerifyStation({
      stationId: station.id, adminUserId: admin, trainingCompleted: true, identityVerified: true,
    });
    await credit.loadCustomerCredit({
      customerId: agent, amountCents: 200000, currencyCode: 'HTG',
      idempotencyKey: `${tag}-seed-agent`, actorUserId: admin,
      reason: 'Test seed', referenceType: 'test_seed', referenceId: tag,
    });
    await stations.buyInventory({
      stationId: station.id, ownerUserId: agent, amountMinor: 100000,
      currencyCode: 'HTG', idempotencyKey: `${tag}-inv`,
    });
  });

  afterAll(async () => {
    await cashback.setConfig({ key: 'enabled', value: true, actorUserId: null }).catch(() => {});
    if (priorRail !== null && priorRail !== undefined) {
      await pool.query(
        "UPDATE feature_flags SET is_enabled=$1 WHERE key='oxsteed_credit_enabled'",
        [priorRail]).catch(() => {});
    }
  });

  test('pinStatus: before set, after set, while locked; reset reports lockout cleared', async () => {
    expect(await stations.pinStatus(fresh)).toEqual({ pinSet: false, pinLocked: false });
    const first = await stations.setPin({ userId: fresh, pin: '1234' });
    expect(first).toEqual({ pinSet: true, reset: false, lockoutCleared: false });
    expect(await stations.pinStatus(fresh)).toEqual({ pinSet: true, pinLocked: false });
    await pool.query(
      "UPDATE credit_user_pins SET locked_until=NOW() + INTERVAL '1 hour' WHERE user_id=$1",
      [fresh]);
    expect(await stations.pinStatus(fresh)).toEqual({ pinSet: true, pinLocked: true });
    const reset = await stations.setPin({ userId: fresh, pin: '4321' });
    expect(reset).toEqual({ pinSet: true, reset: true, lockoutCleared: true });
    expect(await stations.pinStatus(fresh)).toEqual({ pinSet: true, pinLocked: false });
    await expect(stations.verifyPin(fresh, '4321')).resolves.toBe(true);
  });

  test('cross-PIN separation: neither PIN satisfies the other job', async () => {
    await verify.enroll({ userId: cross, dateOfBirth: '1990-05-01', displayName: 'Cross Test' });
    await verify.setRecoveryPin({ userId: cross, pin: '5678' });
    // Setting the recovery PIN creates no station PIN row.
    expect(await pinRow(cross)).toBeNull();
    expect(await stations.pinStatus(cross)).toEqual({ pinSet: false, pinLocked: false });
    const identityBefore = (await pool.query(
      'SELECT recovery_pin_hash FROM verify_identities WHERE user_id=$1', [cross])).rows[0];
    expect(identityBefore.recovery_pin_hash).toBeTruthy();
    await stations.setPin({ userId: cross, pin: '1234' });
    // Setting the station PIN leaves the recovery hash untouched.
    const identityAfter = (await pool.query(
      'SELECT recovery_pin_hash FROM verify_identities WHERE user_id=$1', [cross])).rows[0];
    expect(identityAfter.recovery_pin_hash).toBe(identityBefore.recovery_pin_hash);
    // Recovery value fails station verification; station value passes.
    await expect(stations.verifyPin(cross, '5678'))
      .rejects.toMatchObject({ code: 'pin_incorrect' });
    await expect(stations.verifyPin(cross, '1234')).resolves.toBe(true);
    // Station value fails recovery verification; recovery value passes.
    expect(vc.verifyPin('1234', identityAfter.recovery_pin_hash)).toBe(false);
    expect(vc.verifyPin('5678', identityAfter.recovery_pin_hash)).toBe(true);
    // Station PIN without a Verify identity creates no identity.
    await stations.setPin({ userId: noIdentity, pin: '1234' });
    const { rows } = await pool.query(
      'SELECT id FROM verify_identities WHERE user_id=$1', [noIdentity]);
    expect(rows).toHaveLength(0);
    // Recovery PIN without an identity refuses and creates nothing new.
    const other = (await pool.query(
      `INSERT INTO users (email, password_hash, first_name, last_name, role)
       VALUES ($1,'x','Other','Test','customer') RETURNING id`,
      [`${tag}-other@example.invalid`])).rows[0].id;
    await expect(verify.setRecoveryPin({ userId: other, pin: '5678' }))
      .rejects.toMatchObject({ code: 'verify_identity_missing' });
    expect(await pinRow(other)).toBeNull();
  });

  test('real step-up at the route: session alone and wrong password change nothing', async () => {
    await stations.setPin({ userId: customer, pin: '1234' });
    await pool.query(
      "UPDATE credit_user_pins SET locked_until=NOW() + INTERVAL '1 hour', failed_attempts=5 WHERE user_id=$1",
      [customer]);
    const before = await pinRow(customer);
    const app = express();
    app.use(express.json());
    app.use('/api/credit-cashback', require('../routes/creditCashbackStations'));
    const { errorHandler } = require('../middleware/errorHandler');
    app.use(errorHandler);
    const auth = { Authorization: `Bearer ${tokenFor(customer)}` };

    const status = await request(app).get('/api/credit-cashback/pin').set(auth);
    expect(status.status).toBe(200);
    expect(status.body).toEqual({ pinSet: true, pinLocked: true });

    const noPassword = await request(app).post('/api/credit-cashback/pin')
      .set(auth).send({ pin: '9876' });
    expect(noPassword.status).toBe(401);
    expect(noPassword.body.code).toBe('reauth_password_required');
    let row = await pinRow(customer);
    expect(row.pin_hash).toBe(before.pin_hash);
    expect(new Date(row.locked_until) > new Date()).toBe(true);

    const wrong = await request(app).post('/api/credit-cashback/pin')
      .set(auth).send({ pin: '9876', currentPassword: 'not the password' });
    expect(wrong.status).toBe(401);
    expect(wrong.body.code).toBe('reauth_invalid');
    row = await pinRow(customer);
    expect(row.pin_hash).toBe(before.pin_hash);
    expect(new Date(row.locked_until) > new Date()).toBe(true);

    const ok = await request(app).post('/api/credit-cashback/pin')
      .set(auth).send({ pin: '9876', currentPassword: PASSWORD });
    expect(ok.status).toBe(200);
    expect(ok.body).toEqual({ pinSet: true, reset: true, lockoutCleared: true });
    row = await pinRow(customer);
    expect(row.pin_hash).not.toBe(before.pin_hash);
    expect(row.locked_until).toBeNull();
    expect(row.failed_attempts).toBe(0);
    // Audit event: flags only, never the PIN. Fire-and-forget, so poll.
    let audit = null;
    for (let i = 0; i < 20 && !audit; i += 1) {
      const { rows } = await pool.query(
        `SELECT details FROM security_audit_log
          WHERE user_id=$1 AND action='station_pin_set'
          ORDER BY created_at DESC LIMIT 1`, [customer]);
      audit = rows[0] || null;
      if (!audit) await new Promise((r) => { setTimeout(r, 100); });
    }
    expect(audit).toBeTruthy();
    expect(audit.details).toEqual({ reset: true, lockoutCleared: true });
    expect(JSON.stringify(audit.details)).not.toContain('9876');
  });

  test('remedy end to end: pin_not_set, set PIN, same session confirms, money once', async () => {
    const remedyUser = (await pool.query(
      `INSERT INTO users (email, password_hash, first_name, last_name, role)
       VALUES ($1,'x','Remedy','Test','customer') RETURNING id`,
      [`${tag}-remedy@example.invalid`])).rows[0].id;
    const session = await stations.createSession({
      stationId: station.id, ownerUserId: agent, kind: 'cash_in',
      amountMinor: 5000, currencyCode: 'HTG',
    });
    await expect(stations.confirmSession({
      token: session.token, consentToken: session.consentToken, agentCode: session.agentCode,
      pin: '2468', customerUserId: remedyUser,
    })).rejects.toMatchObject({ code: 'pin_not_set' });
    await stations.setPin({ userId: remedyUser, pin: '2468' });
    const before = await walletBalance(remedyUser, 'HTG');
    const done = await stations.confirmSession({
      token: session.token, consentToken: session.consentToken, agentCode: session.agentCode,
      pin: '2468', customerUserId: remedyUser,
    });
    expect(done.transaction).toBeTruthy();
    expect(await walletBalance(remedyUser, 'HTG')).toBe(before + 5000);
    // Replay moves nothing twice.
    await expect(stations.confirmSession({
      token: session.token, consentToken: session.consentToken, agentCode: session.agentCode,
      pin: '2468', customerUserId: remedyUser,
    })).rejects.toBeTruthy();
    expect(await walletBalance(remedyUser, 'HTG')).toBe(before + 5000);
  });

  test('locked PIN: confirm refuses, step-up reset path clears, confirm succeeds', async () => {
    await stations.setPin({ userId: customer, pin: '1357' });
    await pool.query(
      "UPDATE credit_user_pins SET locked_until=NOW() + INTERVAL '1 hour', failed_attempts=5 WHERE user_id=$1",
      [customer]);
    const session = await stations.createSession({
      stationId: station.id, ownerUserId: agent, kind: 'cash_in',
      amountMinor: 3000, currencyCode: 'HTG',
    });
    await expect(stations.confirmSession({
      token: session.token, consentToken: session.consentToken, agentCode: session.agentCode,
      pin: '1357', customerUserId: customer,
    })).rejects.toMatchObject({ code: 'pin_locked' });
    // The route-level step-up reset is proven above; the service
    // write it performs clears the lock for the same session retry.
    const reset = await stations.setPin({ userId: customer, pin: '1357' });
    expect(reset.lockoutCleared).toBe(true);
    const before = await walletBalance(customer, 'HTG');
    const done = await stations.confirmSession({
      token: session.token, consentToken: session.consentToken, agentCode: session.agentCode,
      pin: '1357', customerUserId: customer,
    });
    expect(done.transaction).toBeTruthy();
    expect(await walletBalance(customer, 'HTG')).toBe(before + 3000);
  });

  test('concurrent resets leave one valid PIN and consistent metadata', async () => {
    const racer = (await pool.query(
      `INSERT INTO users (email, password_hash, first_name, last_name, role)
       VALUES ($1,'x','Racer','Test','customer') RETURNING id`,
      [`${tag}-racer@example.invalid`])).rows[0].id;
    const results = await Promise.all([
      stations.setPin({ userId: racer, pin: '1111' }),
      stations.setPin({ userId: racer, pin: '2222' }),
    ]);
    expect(results.map((r) => r.reset).sort()).toEqual([false, true]);
    expect(results.every((r) => r.pinSet && !r.lockoutCleared)).toBe(true);
    const { rows } = await pool.query(
      'SELECT COUNT(*)::int AS n FROM credit_user_pins WHERE user_id=$1', [racer]);
    expect(rows[0].n).toBe(1);
    let valid = 0;
    for (const pin of ['1111', '2222']) {
      try { await stations.verifyPin(racer, pin); valid += 1; } catch { /* loser PIN */ }
    }
    expect(valid).toBe(1);
  });

  test('provisional confirm still creates identity plus PIN and transacts', async () => {
    const phone = `509${String(Date.now()).slice(-8)}`;
    const session = await stations.createSession({
      stationId: station.id, ownerUserId: agent, kind: 'cash_in',
      amountMinor: 2000, currencyCode: 'HTG',
    });
    const done = await stations.confirmSession({
      token: session.token, consentToken: session.consentToken, agentCode: session.agentCode,
      pin: '2468', phone, countryCode: 'HT',
    });
    expect(done.transaction).toBeTruthy();
    const { rows } = await pool.query(
      'SELECT user_id FROM credit_provisional_accounts WHERE phone=$1', [phone]);
    expect(rows).toHaveLength(1);
    expect(await pinRow(rows[0].user_id)).toBeTruthy();
    expect(await walletBalance(rows[0].user_id, 'HTG')).toBe(2000);
  });
});
