'use strict';
// Credit cashback + Stations DB suite (spec 2026-12-15, fix round
// PR #1039). Runs in CI shards where STATEMENT_TEST_DATABASE_URL points
// at the migrated disposable database; STATEMENT_REQUIRE_DB_TESTS=true
// makes a missing URL a hard failure instead of a silent skip.
jest.unmock('pg');
jest.unmock('../db');
jest.unmock('../utils/transaction');

const TEST_URL = process.env.STATEMENT_TEST_DATABASE_URL || '';
if (!TEST_URL && process.env.STATEMENT_REQUIRE_DB_TESTS === 'true') {
  throw new Error('STATEMENT_TEST_DATABASE_URL is required when STATEMENT_REQUIRE_DB_TESTS=true');
}
const valid = (() => {
  try {
    const u = new URL(TEST_URL);
    return u.protocol.startsWith('postgres')
      && ['127.0.0.1', 'localhost', '[::1]'].includes(u.hostname)
      && u.pathname === '/credit_statement_test';
  } catch { return false; }
})();
if (TEST_URL && !valid && process.env.STATEMENT_REQUIRE_DB_TESTS === 'true') {
  throw new Error('STATEMENT_TEST_DATABASE_URL must be the loopback credit_statement_test database');
}
const describeDb = valid ? describe : describe.skip;
if (valid) { process.env.DATABASE_URL = TEST_URL; process.env.OXSTEED_CREDIT_MAX_TOTAL_ISSUANCE_CENTS = String(50000000000); }

describeDb('credit cashback and stations', () => {
  jest.setTimeout(60000);
  let pool; let cashback; let stations; let credit;
  let userId; let agentId; let adminId; let businessId; let priorRail;
  const tag = `cb${Date.now()}`;

  const walletBalance = async (uid, cur) => {
    const { rows } = await pool.query(
      `SELECT balance_cents FROM oxsteed_credit_accounts
        WHERE account_type='customer_wallet' AND customer_id=$1 AND currency_code=$2`, [uid, cur]);
    return rows[0] ? Number(rows[0].balance_cents) : 0;
  };
  const seedWallet = async (uid, amount, cur, key) => credit.loadCustomerCredit({
    customerId: uid, amountCents: amount, currencyCode: cur,
    idempotencyKey: `${tag}-${key}`, actorUserId: adminId,
    reason: 'Test seed', referenceType: 'test_seed', referenceId: tag,
  });

  beforeAll(async () => {
    pool = require('../db');
    cashback = require('../services/creditCashbackService');
    stations = require('../services/creditStationsService');
    credit = require('../services/oxsteedCreditService');
    const flag = await pool.query(
      `SELECT is_enabled FROM feature_flags WHERE key='oxsteed_credit_enabled'`);
    priorRail = flag.rows[0] ? flag.rows[0].is_enabled : null;
    await pool.query(
      `INSERT INTO feature_flags (key, is_enabled) VALUES ('oxsteed_credit_enabled', TRUE)
       ON CONFLICT (key) DO UPDATE SET is_enabled=TRUE`).catch(async () => {
      await pool.query(`UPDATE feature_flags SET is_enabled=TRUE WHERE key='oxsteed_credit_enabled'`);
    });
    await cashback.setConfig({ key: 'enabled', value: true, actorUserId: null });
    const mk = async (name, role = 'customer') => {
      const { rows } = await pool.query(
        `INSERT INTO users (email, password_hash, first_name, last_name, role)
         VALUES ($1,'x',$2,'Test',$3) RETURNING id`,
        [`${tag}-${name}@example.invalid`, name, role]);
      return rows[0].id;
    };
    userId = await mk('buyer');
    agentId = await mk('agent');
    adminId = await mk('admin', 'admin');
    process.env.OXSTEED_CREDIT_SERVICE_ADMIN_ID = adminId;
    const biz = await pool.query(
      `INSERT INTO businesses (user_id, business_name) VALUES ($1,$2) RETURNING id`,
      [agentId, `${tag} shop`]);
    businessId = biz.rows[0].id;
  });

  afterAll(async () => {
    await cashback.setConfig({ key: 'enabled', value: true, actorUserId: null }).catch(() => {});
    if (priorRail !== null) {
      await pool.query(`UPDATE feature_flags SET is_enabled=$1 WHERE key='oxsteed_credit_enabled'`, [priorRail]).catch(() => {});
    }
  });

  test('earn pending, vest, spend bonus first, clawback offset filled by future bonus', async () => {
    const earned = await cashback.earn({
      userId, currencyCode: 'USD', eligibleBaseMinor: 10000, commissionMinor: 2000,
      vertical: 'food', referenceType: 'food_order', referenceId: `${tag}-1`,
      idempotencyKey: `${tag}-earn-1`, vestAt: new Date(Date.now() + 3600000),
    });
    expect(earned.bonusMinor).toBe(500);
    expect(earned.lot.status).toBe('pending');
    await pool.query(`UPDATE credit_bonus_lots SET vest_at=NOW() - INTERVAL '1 minute' WHERE id=$1`, [earned.lot.id]);
    await cashback.vestDue();
    let bal = await cashback.bonusBalance(pool, userId, 'USD');
    expect(bal.spendableMinor).toBe(500);
    await expect(cashback.spendBonus({
      userId, currencyCode: 'USD', amountMinor: 100, idempotencyKey: `${tag}-spend-noref`,
    })).rejects.toMatchObject({ code: 'bonus_spend_reference_required' });
    const spent = await cashback.spendBonus({
      userId, currencyCode: 'USD', amountMinor: 300,
      referenceType: 'food_order', referenceId: `${tag}-2`, idempotencyKey: `${tag}-spend-1`,
    });
    expect(spent.spentMinor).toBe(300);
    const adj = await cashback.adjustForRefund({ referenceType: 'food_order', referenceId: `${tag}-1` });
    expect(adj.clawedMinor).toBe(200);
    expect(adj.offsetMinor).toBe(300);
    bal = await cashback.bonusBalance(pool, userId, 'USD');
    expect(bal.negativeOffsetMinor).toBe(300);
    // Future bonus fills the offset before becoming spendable.
    const again = await cashback.earn({
      userId, currencyCode: 'USD', eligibleBaseMinor: 10000, commissionMinor: 2000,
      vertical: 'food', referenceType: 'food_order', referenceId: `${tag}-3`,
      idempotencyKey: `${tag}-earn-3`,
    });
    expect(again.bonusMinor).toBe(500);
    bal = await cashback.bonusBalance(pool, userId, 'USD');
    expect(bal.negativeOffsetMinor).toBe(0);
    expect(bal.spendableMinor).toBe(200);
    const rec = await cashback.reconciliation();
    const usd = rec.find((r) => r.currencyCode === 'USD');
    expect(usd.pendingMatches).toBe(true);
  });

  test('merchant boost is funded from owner wallet, clawback restores escrow', async () => {
    await seedWallet(agentId, 50000, 'EUR', 'seed-eur');
    const before = await walletBalance(agentId, 'EUR');
    const boost = await cashback.createBoost({
      businessId, ownerUserId: agentId, rateBps: 500, currencyCode: 'EUR',
      budgetMinor: 10000, idempotencyKey: `${tag}-boost-fund`,
    });
    expect(await walletBalance(agentId, 'EUR')).toBe(before - 10000);
    const earned = await cashback.earn({
      userId, currencyCode: 'EUR', eligibleBaseMinor: 10000, commissionMinor: 2000,
      vertical: 'food', merchantBusinessId: businessId,
      referenceType: 'food_order', referenceId: `${tag}-m1`, idempotencyKey: `${tag}-earn-m1`,
      vestAt: new Date(Date.now() + 3600000),
    });
    expect(earned.merchantMinor).toBe(500);
    let row = (await pool.query('SELECT * FROM credit_merchant_boosts WHERE id=$1', [boost.id])).rows[0];
    expect(Number(row.held_minor)).toBe(500);
    // Partial refund before vest releases held escrow.
    await cashback.adjustForRefund({ referenceType: 'food_order', referenceId: `${tag}-m1`, refundFractionBps: 5000 });
    row = (await pool.query('SELECT * FROM credit_merchant_boosts WHERE id=$1', [boost.id])).rows[0];
    expect(Number(row.held_minor)).toBe(250);
    await pool.query(`UPDATE credit_bonus_lots SET vest_at=NOW() - INTERVAL '1 minute' WHERE reference_id=$1`, [`${tag}-m1`]);
    await cashback.vestDue();
    row = (await pool.query('SELECT * FROM credit_merchant_boosts WHERE id=$1', [boost.id])).rows[0];
    expect(Number(row.held_minor)).toBe(0);
    expect(Number(row.spent_minor)).toBe(250);
    const closed = await cashback.closeBoost({ boostId: boost.id, ownerUserId: agentId, idempotencyKey: `${tag}-boost-close` });
    expect(closed.refundedMinor).toBe(9750);
    expect(await walletBalance(agentId, 'EUR')).toBe(before - 250);
  });

  test('station trust is admin/Didit verified, inventory debits real wallet', async () => {
    const station = await stations.registerStation({
      ownerUserId: agentId, name: `${tag} Station`, countryCode: 'HT',
      latitude: 18.54, longitude: -72.34, identityVerified: true, tier: 'master', bondMinor: 999999,
    });
    expect(station.tier).toBe('starter');
    expect(Number(station.bond_minor)).toBe(0);
    expect(station.identity_verified_at).toBeNull();
    expect(station.status).toBe('pending_training');
    const requested = await stations.completeTraining({ stationId: station.id, ownerUserId: agentId });
    expect(requested.status).toBe('pending_training');
    const verified = await stations.adminVerifyStation({
      stationId: station.id, adminUserId: adminId, trainingCompleted: true, identityVerified: true,
    });
    expect(verified.status).toBe('active');
    // No wallet funds: inventory cannot mint.
    await expect(stations.buyInventory({
      stationId: station.id, ownerUserId: agentId, amountMinor: 100000, currencyCode: 'HTG',
      idempotencyKey: `${tag}-inv-0`,
    })).rejects.toBeTruthy();
    await seedWallet(agentId, 200000, 'HTG', 'seed-htg');
    const before = await walletBalance(agentId, 'HTG');
    const bought = await stations.buyInventory({
      stationId: station.id, ownerUserId: agentId, amountMinor: 100000, currencyCode: 'HTG',
      idempotencyKey: `${tag}-inv-1`,
    });
    expect(bought.priceMinor).toBe(96000); // HT launch derived server-side
    expect(await walletBalance(agentId, 'HTG')).toBe(before - 96000);
    const replay = await stations.buyInventory({
      stationId: station.id, ownerUserId: agentId, amountMinor: 100000, currencyCode: 'HTG',
      idempotencyKey: `${tag}-inv-1`,
    });
    expect(replay.replay).toBe(true);
    expect(await walletBalance(agentId, 'HTG')).toBe(before - 96000);
    return station;
  });

  test('session attempts persist, cash-in/out atomic, reversal needs both parties', async () => {
    const mine = await stations.myStations(agentId);
    const station = mine[0];
    await stations.setPin({ userId, pin: '1234' });
    const session = await stations.createSession({
      stationId: station.id, ownerUserId: agentId, kind: 'cash_in',
      amountMinor: 5000, currencyCode: 'HTG',
    });
    for (let i = 0; i < 3; i += 1) {
      await expect(stations.confirmSession({
        token: session.token, consentToken: session.consentToken, agentCode: '000000', customerUserId: userId, pin: '1234',
      })).rejects.toMatchObject({ code: 'station_agent_code_incorrect' });
    }
    let row = (await pool.query('SELECT status, attempts FROM credit_station_sessions WHERE id=$1', [session.sessionId])).rows[0];
    expect(row.status).toBe('cancelled');
    expect(row.attempts).toBe(3);

    const s2 = await stations.createSession({
      stationId: station.id, ownerUserId: agentId, kind: 'cash_in',
      amountMinor: 5000, currencyCode: 'HTG',
    });
    const custBefore = await walletBalance(userId, 'HTG');
    const done = await stations.confirmSession({
      token: s2.token, consentToken: s2.consentToken, agentCode: s2.agentCode, customerUserId: userId, pin: '1234',
    });
    expect(await walletBalance(userId, 'HTG')).toBe(custBefore + 5000);
    // Reversal: customer alone waits, owner second executes wallet leg.
    const first = await stations.reverseSameDay({ transactionId: done.transaction.id, actorUserId: userId });
    expect(first.pendingConfirmation).toBe(true);
    expect(await walletBalance(userId, 'HTG')).toBe(custBefore + 5000);
    const second = await stations.reverseSameDay({ transactionId: done.transaction.id, actorUserId: agentId });
    expect(second.reversal.kind).toBe('reversal');
    expect(await walletBalance(userId, 'HTG')).toBe(custBefore);

    // Cash-out debits customer to treasury, credits inventory, owner
    // wallet untouched.
    const s3 = await stations.createSession({
      stationId: station.id, ownerUserId: agentId, kind: 'cash_in',
      amountMinor: 8000, currencyCode: 'HTG',
    });
    await stations.confirmSession({ token: s3.token, consentToken: s3.consentToken, agentCode: s3.agentCode, customerUserId: userId, pin: '1234' });
    const ownerBefore = await walletBalance(agentId, 'HTG');
    const invBefore = Number((await pool.query(
      'SELECT balance_minor FROM credit_station_inventory WHERE station_id=$1 AND currency_code=$2',
      [station.id, 'HTG'])).rows[0].balance_minor);
    const s4 = await stations.createSession({
      stationId: station.id, ownerUserId: agentId, kind: 'cash_out',
      amountMinor: 8000, currencyCode: 'HTG', spreadBps: 100,
    });
    const out = await stations.confirmSession({ token: s4.token, consentToken: s4.consentToken, agentCode: s4.agentCode, customerUserId: userId, pin: '1234' });
    expect(out.cashMinor).toBe(7920);
    expect(await walletBalance(agentId, 'HTG')).toBe(ownerBefore);
    const invAfter = Number((await pool.query(
      'SELECT balance_minor FROM credit_station_inventory WHERE station_id=$1 AND currency_code=$2',
      [station.id, 'HTG'])).rows[0].balance_minor);
    expect(invAfter).toBe(invBefore + 8000);
    const found = await stations.finder({ countryCode: 'HT', kind: 'cash_in' });
    const mineFound = found.find((s) => s.id === station.id);
    expect(mineFound.inventory.every((i) => typeof i.available === 'boolean')).toBe(true);
  });

  test('PIN lockout persists across failed confirms', async () => {
    const station = (await stations.myStations(agentId))[0];
    for (let i = 0; i < 5; i += 1) {
      const s = await stations.createSession({
        stationId: station.id, ownerUserId: agentId, kind: 'cash_in',
        amountMinor: 100, currencyCode: 'HTG',
      });
      await expect(stations.confirmSession({
        token: s.token, consentToken: s.consentToken, agentCode: s.agentCode, customerUserId: userId, pin: '9999',
      })).rejects.toMatchObject({ code: 'pin_incorrect' });
    }
    const s = await stations.createSession({
      stationId: station.id, ownerUserId: agentId, kind: 'cash_in',
      amountMinor: 100, currencyCode: 'HTG',
    });
    await expect(stations.confirmSession({
      token: s.token, consentToken: s.consentToken, agentCode: s.agentCode, customerUserId: userId, pin: '1234',
    })).rejects.toMatchObject({ code: 'pin_locked' });
    await stations.setPin({ userId, pin: '1234' }); // resets lock for later tests
  });

  test('provisional confirm creates only a new identity, ceiling all currencies', async () => {
    const station = (await stations.myStations(agentId))[0];
    const phone = `+509${String(Date.now()).slice(-8)}`;
    const s = await stations.createSession({
      stationId: station.id, ownerUserId: agentId, kind: 'cash_in',
      amountMinor: 2000, currencyCode: 'HTG',
    });
    const done = await stations.confirmSession({
      token: s.token, consentToken: s.consentToken, agentCode: s.agentCode, phone, pin: '4321', countryCode: 'HT',
    });
    expect(done.customerUserId).toBeTruthy();
    expect(String(done.customerUserId)).not.toBe(String(userId));
    expect(await walletBalance(done.customerUserId, 'HTG')).toBe(2000);
    // Wrong PIN for the provisional identity does not reset it.
    const s2 = await stations.createSession({
      stationId: station.id, ownerUserId: agentId, kind: 'cash_in',
      amountMinor: 100, currencyCode: 'HTG',
    });
    await expect(stations.confirmSession({
      token: s2.token, consentToken: s2.consentToken, agentCode: s2.agentCode, phone, pin: '0000',
    })).rejects.toMatchObject({ code: 'pin_incorrect' });
    // USD cash-in without an FX rate cannot prove under the BRH ceiling.
    await seedWallet(agentId, 100000, 'USD', 'seed-usd-agent');
    await stations.buyInventory({
      stationId: station.id, ownerUserId: agentId, amountMinor: 10000, currencyCode: 'USD',
      idempotencyKey: `${tag}-inv-usd`,
    });
    const s3 = await stations.createSession({
      stationId: station.id, ownerUserId: agentId, kind: 'cash_in',
      amountMinor: 100, currencyCode: 'USD',
    });
    await expect(stations.confirmSession({
      token: s3.token, consentToken: s3.consentToken, agentCode: s3.agentCode, phone, pin: '4321',
    })).rejects.toMatchObject({ code: 'station_provisional_limit' });
    const verified = await stations.verifyProvisional({ phone, adminUserId: adminId });
    expect(verified.verified_at).toBeTruthy();
  });

  test('savings circle debits members, unique cycle entries, payout from escrow', async () => {
    await seedWallet(userId, 10000, 'HTG', 'seed-circle-user');
    await seedWallet(agentId, 10000, 'HTG', 'seed-circle-agent');
    const circle = await stations.createCircle({
      name: `${tag} sol`, currencyCode: 'HTG', contributionMinor: 1000,
      createdBy: userId, memberUserIds: [agentId], idempotencyKey: `${tag}-sol-create`,
    });
    // Consent model: the invitee accepts before anyone contributes,
    // and the creator takes the last payout position.
    expect(circle.status).toBe('forming');
    await stations.acceptCircleInvite({ circleId: circle.id, userId: agentId });
    await expect(stations.createCircle({
      name: `${tag} solo`, currencyCode: 'HTG', contributionMinor: 1000, createdBy: userId,
      idempotencyKey: `${tag}-solo-create`,
    })).rejects.toMatchObject({ code: 'circle_members_required' });
    await expect(stations.circlePayout({ circleId: circle.id, actorUserId: userId }))
      .rejects.toMatchObject({ code: 'circle_cycle_incomplete' });
    const userBefore = await walletBalance(userId, 'HTG');
    await stations.circleContribute({ circleId: circle.id, userId, idempotencyKey: `${tag}-c1` });
    const dup = await stations.circleContribute({ circleId: circle.id, userId, idempotencyKey: `${tag}-c1-dup` });
    expect(dup.replay).toBe(true);
    expect(await walletBalance(userId, 'HTG')).toBe(userBefore - 1000);
    await stations.circleContribute({ circleId: circle.id, userId: agentId, idempotencyKey: `${tag}-c2` });
    const payout = await stations.circlePayout({ circleId: circle.id, actorUserId: userId });
    expect(payout.amountMinor).toBe(2000);
    // Creator-last: the first pot goes to the invitee, not the creator.
    expect(String(payout.recipientUserId)).toBe(String(agentId));
    expect(await walletBalance(userId, 'HTG')).toBe(userBefore - 1000);
  });

  test('kill switch gates stations, circles, diaspora, boost creation', async () => {
    await cashback.setConfig({ key: 'enabled', value: false, actorUserId: adminId });
    try {
      const station = (await stations.myStations(agentId))[0];
      await expect(stations.createSession({
        stationId: station.id, ownerUserId: agentId, kind: 'cash_in', amountMinor: 100, currencyCode: 'HTG',
      })).rejects.toMatchObject({ code: 'bonus_disabled' });
      await expect(stations.createCircle({
        name: 'x', currencyCode: 'HTG', contributionMinor: 100, createdBy: userId,
        memberUserIds: [agentId], idempotencyKey: `${tag}-circle-off`,
      })).rejects.toMatchObject({ code: 'bonus_disabled' });
      await expect(stations.diasporaTopup({
        senderUserId: userId, recipientUserId: agentId, amountMinor: 100, currencyCode: 'HTG',
        idempotencyKey: `${tag}-diaspora-off`,
      })).rejects.toMatchObject({ code: 'bonus_disabled' });
      await expect(cashback.createBoost({
        businessId, ownerUserId: agentId, rateBps: 100, currencyCode: 'EUR', budgetMinor: 100,
        idempotencyKey: `${tag}-boost-off`,
      })).rejects.toMatchObject({ code: 'bonus_disabled' });
      await expect(cashback.spendBonus({
        userId, currencyCode: 'USD', amountMinor: 1, referenceType: 'food_order',
        referenceId: 'x', idempotencyKey: `${tag}-spend-off`,
      })).rejects.toMatchObject({ code: 'bonus_disabled' });
    } finally {
      await cashback.setConfig({ key: 'enabled', value: true, actorUserId: adminId });
    }
  });

  test('config validation ranges and headline lowering', async () => {
    await expect(cashback.setConfig({ key: 'headline_rate_bps', value: 99999, actorUserId: adminId }))
      .rejects.toMatchObject({ code: 'bonus_config_invalid' });
    await cashback.setConfig({ key: 'headline_rate_bps', value: 100, actorUserId: adminId });
    try {
      const preview = await cashback.preview({
        userId, currencyCode: 'USD', eligibleBaseMinor: 10000, commissionMinor: 100000, vertical: 'food',
      });
      expect(preview.bonusMinor).toBe(100);
    } finally {
      await cashback.setConfig({ key: 'headline_rate_bps', value: 500, actorUserId: adminId });
    }
  });

  test('reservations expire and release inventory', async () => {
    const station = (await stations.myStations(agentId))[0];
    const reservation = await stations.reserve({
      stationId: station.id, customerUserId: userId, kind: 'cash_in',
      amountMinor: 1000, currencyCode: 'HTG',
    });
    let inv = (await pool.query(
      'SELECT reserved_minor FROM credit_station_inventory WHERE station_id=$1 AND currency_code=$2',
      [station.id, 'HTG'])).rows[0];
    const reservedBefore = Number(inv.reserved_minor);
    expect(reservedBefore).toBeGreaterThanOrEqual(1000);
    await pool.query(`UPDATE credit_station_reservations SET expires_at=NOW() - INTERVAL '1 minute' WHERE id=$1`, [reservation.id]);
    await stations.expireReservations();
    inv = (await pool.query(
      'SELECT reserved_minor FROM credit_station_inventory WHERE station_id=$1 AND currency_code=$2',
      [station.id, 'HTG'])).rows[0];
    expect(Number(inv.reserved_minor)).toBe(reservedBefore - 1000);
    const row = (await pool.query('SELECT status FROM credit_station_reservations WHERE id=$1', [reservation.id])).rows[0];
    expect(row.status).toBe('expired');
  });

  const mkUser = async (name) => {
    const { rows } = await pool.query(
      `INSERT INTO users (email, password_hash, first_name, last_name, role)
       VALUES ($1,'x',$2,'Test','customer') RETURNING id`,
      [`${tag}-${name}@example.invalid`, name]);
    return rows[0].id;
  };

  test('merchant boost issues with zero commission, zero earn recorded and replayed, vestDue details', async () => {
    const buyer = await mkUser('boostbuyer');
    await seedWallet(agentId, 50000, 'GBP', 'seed-gbp');
    const boost = await cashback.createBoost({
      businessId, ownerUserId: agentId, rateBps: 500, currencyCode: 'GBP',
      budgetMinor: 10000, idempotencyKey: `${tag}-boost-gbp`,
    });
    // Zero commission (food/retail): platform bonus is zero, the
    // merchant-funded boost still issues.
    const earned = await cashback.earn({
      userId: buyer, currencyCode: 'GBP', eligibleBaseMinor: 10000, commissionMinor: 0,
      vertical: 'retail', merchantBusinessId: businessId,
      referenceType: 'retail_order', referenceId: `${tag}-r1`,
      idempotencyKey: `${tag}-earn-r1`, vestAt: new Date(Date.now() + 3600000),
    });
    expect(earned.earned).toBe(true);
    expect(earned.bonusMinor).toBe(0);
    expect(earned.lot).toBeNull();
    expect(earned.merchantMinor).toBe(500);
    expect(earned.totalMinor).toBe(500);
    expect(earned.platformReason).toBe('below_minor_unit');
    let row = (await pool.query('SELECT * FROM credit_merchant_boosts WHERE id=$1', [boost.id])).rows[0];
    expect(Number(row.held_minor)).toBe(500);
    // Replay returns the recorded outcome and does not hold twice.
    const replay = await cashback.earn({
      userId: buyer, currencyCode: 'GBP', eligibleBaseMinor: 10000, commissionMinor: 0,
      vertical: 'retail', merchantBusinessId: businessId,
      referenceType: 'retail_order', referenceId: `${tag}-r1`,
      idempotencyKey: `${tag}-earn-r1`, vestAt: new Date(Date.now() + 3600000),
    });
    expect(replay.replay).toBe(true);
    expect(replay.merchantMinor).toBe(500);
    row = (await pool.query('SELECT * FROM credit_merchant_boosts WHERE id=$1', [boost.id])).rows[0];
    expect(Number(row.held_minor)).toBe(500);
    const event = (await pool.query(
      'SELECT * FROM credit_bonus_earn_events WHERE idempotency_key=$1', [`${tag}-earn-r1`])).rows[0];
    expect(event.outcome).toBe('earned');
    expect(Number(event.platform_bonus_minor)).toBe(0);
    expect(Number(event.merchant_bonus_minor)).toBe(500);

    // Zero earn: reason is durable and replay returns it.
    const zero = await cashback.earn({
      userId: buyer, currencyCode: 'GBP', eligibleBaseMinor: 100, commissionMinor: 0,
      vertical: 'food', referenceType: 'food_order', referenceId: `${tag}-z1`,
      idempotencyKey: `${tag}-earn-z1`,
    });
    expect(zero.earned).toBe(false);
    expect(zero.reason).toBe('below_minor_unit');
    const zeroEvent = (await pool.query(
      'SELECT * FROM credit_bonus_earn_events WHERE idempotency_key=$1', [`${tag}-earn-z1`])).rows[0];
    expect(zeroEvent.outcome).toBe('zero');
    expect(zeroEvent.reason).toBe('below_minor_unit');
    expect(Number(zeroEvent.eligible_base_minor)).toBe(100);
    const zeroReplay = await cashback.earn({
      userId: buyer, currencyCode: 'GBP', eligibleBaseMinor: 100, commissionMinor: 5000,
      vertical: 'food', referenceType: 'food_order', referenceId: `${tag}-z1`,
      idempotencyKey: `${tag}-earn-z1`,
    });
    expect(zeroReplay.replay).toBe(true);
    expect(zeroReplay.earned).toBe(false);
    expect(zeroReplay.reason).toBe('below_minor_unit');
    const related = await cashback.earn({
      userId: buyer, currencyCode: 'GBP', eligibleBaseMinor: 10000, commissionMinor: 5000,
      vertical: 'jobs', relatedParty: true, referenceType: 'booking', referenceId: `${tag}-z2`,
      idempotencyKey: `${tag}-earn-z2`,
    });
    expect(related.earned).toBe(false);
    expect(related.reason).toBe('related_party');

    // vestDue reports per-lot details for the notification layer.
    await pool.query(`UPDATE credit_bonus_lots SET vest_at=NOW() - INTERVAL '1 minute' WHERE id=$1`,
      [earned.merchantLot.id]);
    const vested = await cashback.vestDue();
    const detail = vested.lots.find((l) => String(l.lotId) === String(earned.merchantLot.id));
    expect(detail).toMatchObject({
      userId: buyer, currencyCode: 'GBP', amountMinor: 500, source: 'merchant_boost',
    });
    const bal = await cashback.bonusBalance(pool, buyer, 'GBP');
    expect(bal.spendableMinor).toBe(500);
  });

  test('restore spent bonus: exact lots, cumulative partial, idempotent, expired lot lands in restore lot', async () => {
    const buyer = await mkUser('restorebuyer');
    const earnA = await cashback.earn({
      userId: buyer, currencyCode: 'USD', eligibleBaseMinor: 12000, commissionMinor: 2400,
      vertical: 'food', referenceType: 'food_order', referenceId: `${tag}-ra`,
      idempotencyKey: `${tag}-earn-ra`,
    });
    const earnB = await cashback.earn({
      userId: buyer, currencyCode: 'USD', eligibleBaseMinor: 8000, commissionMinor: 1600,
      vertical: 'food', referenceType: 'food_order', referenceId: `${tag}-rb`,
      idempotencyKey: `${tag}-earn-rb`,
    });
    expect(earnA.bonusMinor).toBe(600);
    expect(earnB.bonusMinor).toBe(400);
    const spent = await cashback.spendBonus({
      userId: buyer, currencyCode: 'USD', amountMinor: 800,
      referenceType: 'food_order', referenceId: `${tag}-buy1`, idempotencyKey: `${tag}-spend-buy1`,
    });
    expect(spent.allocations).toHaveLength(2);
    expect(spent.allocations[0]).toMatchObject({ lotId: earnA.lot.id, amountMinor: 600 });
    expect(spent.allocations[1]).toMatchObject({ lotId: earnB.lot.id, amountMinor: 200 });
    let bal = await cashback.bonusBalance(pool, buyer, 'USD');
    expect(bal.spendableMinor).toBe(200);

    // Partial refund: half the spent bonus comes back to exact lots.
    const partial = await cashback.restoreSpentBonus({
      userId: buyer, currencyCode: 'USD', fractionBps: 5000,
      referenceType: 'food_order', referenceId: `${tag}-buy1`,
      idempotencyKey: `${tag}-restore-buy1-half`,
    });
    expect(partial.restoredMinor).toBe(400);
    expect(partial.cumulativeRestoredMinor).toBe(400);
    let lotA = (await pool.query('SELECT * FROM credit_bonus_lots WHERE id=$1', [earnA.lot.id])).rows[0];
    expect(Number(lotA.remaining_minor)).toBe(400);
    bal = await cashback.bonusBalance(pool, buyer, 'USD');
    expect(bal.spendableMinor).toBe(600);
    // Replay of the same call restores nothing more.
    const partialReplay = await cashback.restoreSpentBonus({
      userId: buyer, currencyCode: 'USD', fractionBps: 5000,
      referenceType: 'food_order', referenceId: `${tag}-buy1`,
      idempotencyKey: `${tag}-restore-buy1-half`,
    });
    expect(partialReplay.replay).toBe(true);
    expect(partialReplay.restoredMinor).toBe(400);
    bal = await cashback.bonusBalance(pool, buyer, 'USD');
    expect(bal.spendableMinor).toBe(600);

    // Full refund after partial: cumulative target restores only
    // the difference, back to the exact original lots.
    const full = await cashback.restoreSpentBonus({
      userId: buyer, currencyCode: 'USD', amountMinor: 800,
      referenceType: 'food_order', referenceId: `${tag}-buy1`,
      idempotencyKey: `${tag}-restore-buy1-full`,
    });
    expect(full.restoredMinor).toBe(400);
    expect(full.cumulativeRestoredMinor).toBe(800);
    lotA = (await pool.query('SELECT * FROM credit_bonus_lots WHERE id=$1', [earnA.lot.id])).rows[0];
    const lotB = (await pool.query('SELECT * FROM credit_bonus_lots WHERE id=$1', [earnB.lot.id])).rows[0];
    expect(Number(lotA.remaining_minor)).toBe(600);
    expect(Number(lotB.remaining_minor)).toBe(400);
    bal = await cashback.bonusBalance(pool, buyer, 'USD');
    expect(bal.spendableMinor).toBe(1000);
    // Same cumulative target under a new key is still a no-op, and a
    // target above what was spent caps at spent.
    const again = await cashback.restoreSpentBonus({
      userId: buyer, currencyCode: 'USD', targetRestoredMinor: 999999,
      referenceType: 'food_order', referenceId: `${tag}-buy1`,
      idempotencyKey: `${tag}-restore-buy1-again`,
    });
    expect(again.restoredMinor).toBe(0);
    expect(again.reason).toBe('capped_at_spent');
    bal = await cashback.bonusBalance(pool, buyer, 'USD');
    expect(bal.spendableMinor).toBe(1000);
    // Restore ledger legs balance.
    const ledgerRows = await pool.query(
      `SELECT entry_side, COALESCE(SUM(amount_minor),0)::bigint AS total
         FROM credit_bonus_ledger
        WHERE user_id=$1 AND reason_code='bonus_spend_restore' GROUP BY entry_side`, [buyer]);
    const bySide = Object.fromEntries(ledgerRows.rows.map((r) => [r.entry_side, Number(r.total)]));
    expect(bySide.debit).toBe(800);
    expect(bySide.credit).toBe(800);

    // Spend again, then the original lots expire during the dispute
    // window: restore lands in new vested 'restore' lots.
    await cashback.spendBonus({
      userId: buyer, currencyCode: 'USD', amountMinor: 1000,
      referenceType: 'food_order', referenceId: `${tag}-buy2`, idempotencyKey: `${tag}-spend-buy2`,
    });
    await pool.query(
      `UPDATE credit_bonus_lots SET status='expired', remaining_minor=0 WHERE id IN ($1,$2)`,
      [earnA.lot.id, earnB.lot.id]);
    const restored = await cashback.restoreSpentBonus({
      userId: buyer, currencyCode: 'USD', fraction: 1,
      referenceType: 'food_order', referenceId: `${tag}-buy2`,
      idempotencyKey: `${tag}-restore-buy2`,
    });
    expect(restored.restoredMinor).toBe(1000);
    const restoreLots = await pool.query(
      `SELECT * FROM credit_bonus_lots WHERE user_id=$1 AND source='restore' AND status='vested'`, [buyer]);
    expect(restoreLots.rows).toHaveLength(2);
    expect(restoreLots.rows.reduce((s, l) => s + Number(l.remaining_minor), 0)).toBe(1000);
    bal = await cashback.bonusBalance(pool, buyer, 'USD');
    expect(bal.spendableMinor).toBe(1000);

    // No allocations (unknown or pre-tracking spend): zero, recorded.
    const none = await cashback.restoreSpentBonus({
      userId: buyer, currencyCode: 'USD', amountMinor: 500,
      referenceType: 'food_order', referenceId: `${tag}-never-spent`,
      idempotencyKey: `${tag}-restore-none`,
    });
    expect(none.restoredMinor).toBe(0);
    expect(none.reason).toBe('no_spend_allocations');
  });


  test('HIGH1 adjustForRefund replay never re-applies offset or merchant escrow', async () => {
    const buyer = await mkUser('clawreplay');
    const earned = await cashback.earn({
      userId: buyer, currencyCode: 'USD', eligibleBaseMinor: 10000, commissionMinor: 2000,
      vertical: 'food', referenceType: 'food_order', referenceId: `${tag}-claw1`,
      idempotencyKey: `${tag}-earn-claw1`,
    });
    expect(earned.bonusMinor).toBe(500);
    // Spend the whole lot so any claw is pure negative offset.
    await cashback.spendBonus({
      userId: buyer, currencyCode: 'USD', amountMinor: 500,
      referenceType: 'food_order', referenceId: `${tag}-claw-spend`,
      idempotencyKey: `${tag}-spend-claw1`,
    });
    const half = await cashback.adjustForRefund({
      referenceType: 'food_order', referenceId: `${tag}-claw1`, refundFractionBps: 5000,
    });
    expect(half.offsetMinor).toBe(250);
    const halfReplay = await cashback.adjustForRefund({
      referenceType: 'food_order', referenceId: `${tag}-claw1`, refundFractionBps: 5000,
    });
    expect(halfReplay.clawedMinor).toBe(0);
    expect(halfReplay.offsetMinor).toBe(0);
    let bal = await cashback.bonusBalance(pool, buyer, 'USD');
    expect(bal.negativeOffsetMinor).toBe(250);
    const full = await cashback.adjustForRefund({
      referenceType: 'food_order', referenceId: `${tag}-claw1`, refundFractionBps: 10000,
    });
    expect(full.offsetMinor).toBe(250);
    const fullReplay = await cashback.adjustForRefund({
      referenceType: 'food_order', referenceId: `${tag}-claw1`, refundFractionBps: 10000,
    });
    expect(fullReplay.offsetMinor).toBe(0);
    // A lower fraction after a higher one is also a no-op.
    const lower = await cashback.adjustForRefund({
      referenceType: 'food_order', referenceId: `${tag}-claw1`, refundFractionBps: 2500,
    });
    expect(lower.offsetMinor).toBe(0);
    bal = await cashback.bonusBalance(pool, buyer, 'USD');
    expect(bal.negativeOffsetMinor).toBe(500);
    const lot = (await pool.query('SELECT * FROM credit_bonus_lots WHERE id=$1', [earned.lot.id])).rows[0];
    expect(lot.metadata.clawedMinor).toBe(500);
    expect(lot.metadata.offsetMinor).toBe(500);

    // Merchant escrow releases exactly once across replays.
    await seedWallet(agentId, 50000, 'USD', 'seed-usd-claw');
    const boost = await cashback.createBoost({
      businessId, ownerUserId: agentId, rateBps: 500, currencyCode: 'USD',
      budgetMinor: 10000, idempotencyKey: `${tag}-boost-claw`,
    });
    const boosted = await cashback.earn({
      userId: buyer, currencyCode: 'USD', eligibleBaseMinor: 10000, commissionMinor: 0,
      vertical: 'food', merchantBusinessId: businessId,
      referenceType: 'food_order', referenceId: `${tag}-claw2`,
      idempotencyKey: `${tag}-earn-claw2`,
    });
    expect(boosted.merchantMinor).toBe(500);
    let boostRow = (await pool.query('SELECT * FROM credit_merchant_boosts WHERE id=$1', [boost.id])).rows[0];
    expect(Number(boostRow.spent_minor)).toBe(500);
    await cashback.adjustForRefund({ referenceType: 'food_order', referenceId: `${tag}-claw2` });
    await cashback.adjustForRefund({ referenceType: 'food_order', referenceId: `${tag}-claw2` });
    boostRow = (await pool.query('SELECT * FROM credit_merchant_boosts WHERE id=$1', [boost.id])).rows[0];
    expect(Number(boostRow.spent_minor)).toBe(0);
  });

  test('restored bonus in a restore lot is clawed on the earn refund', async () => {
    const buyer = await mkUser('restoreclaw');
    const earned = await cashback.earn({
      userId: buyer, currencyCode: 'USD', eligibleBaseMinor: 10000, commissionMinor: 2000,
      vertical: 'food', referenceType: 'food_order', referenceId: `${tag}-rc-earn`,
      idempotencyKey: `${tag}-earn-rc`,
    });
    expect(earned.bonusMinor).toBe(500);
    await cashback.spendBonus({
      userId: buyer, currencyCode: 'USD', amountMinor: 500,
      referenceType: 'food_order', referenceId: `${tag}-rc-buy`,
      idempotencyKey: `${tag}-spend-rc`,
    });
    // Original lot expires during the dispute window; the spend
    // refund restores into a new restore lot carrying the earn ref.
    await pool.query(
      `UPDATE credit_bonus_lots SET status='expired', remaining_minor=0 WHERE id=$1`,
      [earned.lot.id]);
    const restored = await cashback.restoreSpentBonus({
      userId: buyer, currencyCode: 'USD', fractionBps: 10000,
      referenceType: 'food_order', referenceId: `${tag}-rc-buy`,
      idempotencyKey: `${tag}-restore-rc`,
    });
    expect(restored.restoredMinor).toBe(500);
    let bal = await cashback.bonusBalance(pool, buyer, 'USD');
    expect(bal.spendableMinor).toBe(500);
    // Now the earn transaction itself is refunded: the restored
    // bonus must claw back, not survive.
    const adj = await cashback.adjustForRefund({
      referenceType: 'food_order', referenceId: `${tag}-rc-earn`,
    });
    expect(adj.clawedMinor).toBe(500);
    bal = await cashback.bonusBalance(pool, buyer, 'USD');
    expect(bal.spendableMinor).toBe(0);
    const replay = await cashback.adjustForRefund({
      referenceType: 'food_order', referenceId: `${tag}-rc-earn`,
    });
    expect(replay.clawedMinor).toBe(0);
    expect(replay.offsetMinor).toBe(0);
  });

});
