'use strict';
// Credit cashback + Stations DB suite (spec 2026-12-15).
// Requires migration 20261215230000 applied to credit_statement_test.
jest.unmock('pg');
jest.unmock('../db');

const TEST_URL = process.env.STATEMENT_TEST_DATABASE_URL || '';
const valid = (() => {
  try {
    const u = new URL(TEST_URL);
    return u.protocol.startsWith('postgres')
      && ['127.0.0.1', 'localhost', '[::1]'].includes(u.hostname)
      && u.pathname === '/credit_statement_test';
  } catch { return false; }
})();

test('db suite opt-in guard', () => { expect(typeof valid).toBe('boolean'); });

const describeDb = valid ? describe : describe.skip;
if (valid) process.env.DATABASE_URL = TEST_URL;

describeDb('credit cashback and stations', () => {
  jest.setTimeout(60000);
  let pool; let cashback; let stations; let userId; let agentId; let businessId;
  const tag = `cb${Date.now()}`;

  beforeAll(async () => {
    pool = require('../db');
    cashback = require('../services/creditCashbackService');
    stations = require('../services/creditStationsService');
    const mk = async (name) => {
      const { rows } = await pool.query(
        `INSERT INTO users (email, password_hash, first_name, last_name, role)
         VALUES ($1,'x',$2,'Test','customer') RETURNING id`,
        [`${tag}-${name}@example.invalid`, name]);
      return rows[0].id;
    };
    userId = await mk('buyer');
    agentId = await mk('agent');
    const biz = await pool.query(
      `INSERT INTO businesses (user_id, business_name) VALUES ($1,$2) RETURNING id`,
      [agentId, `${tag} shop`]);
    businessId = biz.rows[0].id;
  });

  test('earn pending, vest, spend bonus first, clawback offset', async () => {
    const earned = await cashback.earn({
      userId, currencyCode: 'USD', eligibleBaseMinor: 10000, commissionMinor: 2000,
      vertical: 'food', referenceType: 'food_order', referenceId: `${tag}-1`,
      idempotencyKey: `${tag}-earn-1`, vestAt: new Date(Date.now() + 3600000),
    });
    expect(earned.bonusMinor).toBe(500);
    expect(earned.lot.status).toBe('pending');
    const replay = await cashback.earn({
      userId, currencyCode: 'USD', eligibleBaseMinor: 10000, commissionMinor: 2000,
      vertical: 'food', referenceType: 'food_order', referenceId: `${tag}-1`,
      idempotencyKey: `${tag}-earn-1`,
    });
    expect(replay.replay).toBe(true);
    let bal = await cashback.bonusBalance(pool, userId, 'USD');
    expect(bal.pendingMinor).toBe(500);
    expect(bal.spendableMinor).toBe(0);
    await pool.query(`UPDATE credit_bonus_lots SET vest_at=NOW() - INTERVAL '1 minute' WHERE id=$1`, [earned.lot.id]);
    await cashback.vestDue();
    bal = await cashback.bonusBalance(pool, userId, 'USD');
    expect(bal.spendableMinor).toBe(500);
    const spent = await cashback.spendBonus({
      userId, currencyCode: 'USD', amountMinor: 300,
      referenceType: 'food_order', referenceId: `${tag}-2`, idempotencyKey: `${tag}-spend-1`,
    });
    expect(spent.spentMinor).toBe(300);
    await expect(cashback.spendBonus({
      userId, currencyCode: 'USD', amountMinor: 99999, idempotencyKey: `${tag}-spend-2`,
    })).rejects.toMatchObject({ code: 'bonus_insufficient' });
    // Full refund after partial spend: 200 from remaining, 300 offset.
    const adj = await cashback.adjustForRefund({ referenceType: 'food_order', referenceId: `${tag}-1` });
    expect(adj.clawedMinor).toBe(200);
    expect(adj.offsetMinor).toBe(300);
    bal = await cashback.bonusBalance(pool, userId, 'USD');
    expect(bal.negativeOffsetMinor).toBe(300);
    expect(bal.spendableMinor).toBe(0);
  });

  test('related party and payout boost rules', async () => {
    const rel = await cashback.earn({
      userId, currencyCode: 'USD', eligibleBaseMinor: 10000, commissionMinor: 2000,
      vertical: 'jobs', relatedParty: true, idempotencyKey: `${tag}-rel`,
    });
    expect(rel.earned).toBe(false);
    const boost = await cashback.payoutBoost({
      userId: agentId, currencyCode: 'HTG', payoutMinor: 100000,
      referenceType: 'payout', referenceId: `${tag}-p1`, idempotencyKey: `${tag}-boost-1`,
    });
    expect(boost.bonusMinor).toBe(2000);
    const payroll = await cashback.payoutBoost({
      userId: agentId, currencyCode: 'HTG', payoutMinor: 100000, isPayroll: true,
      idempotencyKey: `${tag}-boost-2`,
    });
    expect(payroll.boosted).toBe(false);
  });

  test('merchant boost holds budget and issues separate lot', async () => {
    const { rows } = await pool.query(
      `INSERT INTO credit_merchant_boosts (business_id, owner_user_id, rate_bps, currency_code, budget_minor)
       VALUES ($1,$2,500,'EUR',10000) RETURNING *`, [businessId, agentId]);
    const earned = await cashback.earn({
      userId, currencyCode: 'EUR', eligibleBaseMinor: 10000, commissionMinor: 2000,
      vertical: 'food', merchantBusinessId: businessId,
      referenceType: 'food_order', referenceId: `${tag}-m1`, idempotencyKey: `${tag}-earn-m1`,
    });
    expect(earned.bonusMinor).toBe(500);
    expect(earned.merchantMinor).toBe(500);
    const after = await pool.query('SELECT * FROM credit_merchant_boosts WHERE id=$1', [rows[0].id]);
    expect(Number(after.rows[0].spent_minor)).toBe(500);
  });

  test('station lifecycle: register, train, wholesale, session, finder', async () => {
    const station = await stations.registerStation({
      ownerUserId: agentId, name: `${tag} Station`, countryCode: 'HT',
      latitude: 18.54, longitude: -72.34, identityVerified: true, tier: 'starter',
    });
    expect(station.status).toBe('pending_training');
    const trained = await stations.completeTraining({ stationId: station.id, ownerUserId: agentId });
    expect(trained.status).toBe('active');
    await expect(stations.buyInventory({
      stationId: station.id, ownerUserId: agentId, amountMinor: 100000, currencyCode: 'HTG',
      fundsConfirmed: false, idempotencyKey: `${tag}-inv-0`,
    })).rejects.toMatchObject({ code: 'station_funds_unconfirmed' });
    const bought = await stations.buyInventory({
      stationId: station.id, ownerUserId: agentId, amountMinor: 100000, currencyCode: 'HTG',
      fundsConfirmed: true, haitiLaunch: true, idempotencyKey: `${tag}-inv-1`,
    });
    expect(bought.priceMinor).toBe(96000);
    const session = await stations.createSession({
      stationId: station.id, ownerUserId: agentId, kind: 'cash_in',
      amountMinor: 5000, currencyCode: 'HTG',
    });
    expect(session.agentCode).toMatch(/^\d{6}$/);
    expect(session.qrPayload).toContain(session.token);
    const found = await stations.finder({ countryCode: 'HT', latitude: 18.54, longitude: -72.34, kind: 'cash_in' });
    expect(found.some((s) => s.id === station.id && s.cashInAvailable)).toBe(true);
    // Wrong agent code three times cancels.
    for (let i = 0; i < 3; i += 1) {
      await expect(stations.confirmSession({
        token: session.token, agentCode: '000000' === session.agentCode ? '111111' : '000000',
        customerUserId: userId, pin: '1234',
      })).rejects.toBeTruthy();
    }
    const { rows } = await pool.query('SELECT status FROM credit_station_sessions WHERE id=$1', [session.sessionId]);
    expect(rows[0].status).toBe('cancelled');
  });

  test('savings circle contribution and payout gate', async () => {
    const circle = await stations.createCircle({
      name: `${tag} sol`, currencyCode: 'HTG', contributionMinor: 1000,
      createdBy: userId, memberUserIds: [agentId],
    });
    await expect(stations.circlePayout({ circleId: circle.id, actorUserId: userId }))
      .rejects.toMatchObject({ code: 'circle_cycle_incomplete' });
    await stations.circleContribute({ circleId: circle.id, userId, idempotencyKey: `${tag}-c1` });
    await stations.circleContribute({ circleId: circle.id, userId: agentId, idempotencyKey: `${tag}-c2` });
    // Wallet load rides the existing journal and fails closed when the
    // credit rail is suspended on the shared test DB; no payout entry
    // may be recorded in that case.
    try {
      const payout = await stations.circlePayout({ circleId: circle.id, actorUserId: userId });
      expect(payout.amountMinor).toBe(2000);
      expect(String(payout.recipientUserId)).toBe(String(userId));
    } catch (err) {
      expect(err.code).toBe('credit_rail_suspended');
      const { rows } = await pool.query(
        `SELECT * FROM credit_savings_circle_entries WHERE circle_id=$1 AND kind='payout'`, [circle.id]);
      expect(rows.length).toBe(0);
    }
  });
});
