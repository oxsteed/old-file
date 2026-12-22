'use strict';
// Credit Stations follow-ups DB suite (slice E, 2026-12-15): bond
// escrow, float liability, reservation own-hold, self-transaction
// block, FX, master wholesale, volume bonus. Money fails closed.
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
const describeDb = valid ? describe : describe.skip;
if (valid) { process.env.DATABASE_URL = TEST_URL; }

describeDb('credit stations follow-ups (slice E)', () => {
  jest.setTimeout(60000);
  let pool; let cashback; let stations; let credit;
  let ownerId; let customerId; let masterOwnerId; let subOwnerId; let adminId; let strangerId;
  let priorRail;
  const tag = `sf${Date.now()}`;

  const walletBalance = async (uid, cur) => {
    const { rows } = await pool.query(
      `SELECT balance_cents FROM oxsteed_credit_accounts
        WHERE account_type='customer_wallet' AND customer_id=$1 AND currency_code=$2`, [uid, cur]);
    return rows[0] ? Number(rows[0].balance_cents) : 0;
  };
  const liabilityBalance = async (cur) => {
    const { rows } = await pool.query(
      `SELECT balance_cents FROM oxsteed_credit_accounts
        WHERE account_type='station_float_liability' AND currency_code=$1`, [cur]);
    return rows[0] ? Number(rows[0].balance_cents) : 0;
  };
  const inventory = async (stationId, cur) => {
    const { rows } = await pool.query(
      'SELECT balance_minor, reserved_minor FROM credit_station_inventory WHERE station_id=$1 AND currency_code=$2',
      [stationId, cur]);
    return rows[0]
      ? { balance: Number(rows[0].balance_minor), reserved: Number(rows[0].reserved_minor) }
      : { balance: 0, reserved: 0 };
  };
  const seedWallet = async (uid, amount, cur, key) => credit.loadCustomerCredit({
    customerId: uid, amountCents: amount, currencyCode: cur,
    idempotencyKey: `${tag}-${key}`, actorUserId: adminId,
    reason: 'Test seed', referenceType: 'test_seed', referenceId: tag,
  });
  const activeStation = async (owner, name, extra = {}) => {
    const station = await stations.registerStation({
      ownerUserId: owner, name: `${tag} ${name}`, countryCode: 'US', ...extra,
    });
    return stations.adminVerifyStation({
      stationId: station.id, adminUserId: adminId, trainingCompleted: true, identityVerified: true,
    });
  };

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
    await cashback.setConfig({ key: 'station_volume_bonus_bps', value: 50, actorUserId: null });
    await cashback.setConfig({ key: 'station_volume_bonus_monthly_cap_minor', value: null, actorUserId: null });
    await cashback.setConfig({ key: 'station_master_wholesale_discount_bps', value: null, actorUserId: null });
    const mk = async (name, role = 'customer') => {
      const { rows } = await pool.query(
        `INSERT INTO users (email, password_hash, first_name, last_name, role)
         VALUES ($1,'x',$2,'Test',$3) RETURNING id`,
        [`${tag}-${name}@example.invalid`, name, role]);
      return rows[0].id;
    };
    ownerId = await mk('owner');
    customerId = await mk('customer');
    masterOwnerId = await mk('master');
    subOwnerId = await mk('sub');
    strangerId = await mk('stranger');
    adminId = await mk('admin', 'admin');
    process.env.OXSTEED_CREDIT_SERVICE_ADMIN_ID = adminId;
  });

  afterAll(async () => {
    await cashback.setConfig({ key: 'station_master_wholesale_discount_bps', value: null, actorUserId: null }).catch(() => {});
    await cashback.setConfig({ key: 'station_volume_bonus_monthly_cap_minor', value: null, actorUserId: null }).catch(() => {});
    if (priorRail !== null) {
      await pool.query(`UPDATE feature_flags SET is_enabled=$1 WHERE key='oxsteed_credit_enabled'`, [priorRail]).catch(() => {});
    }
  });

  test('bond collects into escrow, float capped by bond, draw/repay journal liability', async () => {
    const station = await activeStation(ownerId, 'Float');
    await expect(stations.floatLine({
      stationId: station.id, currencyCode: 'CAD', limitMinor: 1000, adminUserId: adminId,
    })).rejects.toMatchObject({ code: 'station_bond_not_collected' });

    await seedWallet(ownerId, 200000, 'CAD', 'seed-owner');
    const before = await walletBalance(ownerId, 'CAD');
    const bonded = await stations.adminVerifyStation({
      stationId: station.id, adminUserId: adminId, bondMinor: 50000, bondCurrency: 'CAD', tier: 'station',
    });
    expect(bonded.bond_state).toBe('collected');
    expect(Number(bonded.bond_collected_minor)).toBe(50000);
    expect(await walletBalance(ownerId, 'CAD')).toBe(before - 50000);

    await expect(stations.floatLine({
      stationId: station.id, currencyCode: 'CAD', limitMinor: 60000, adminUserId: adminId,
    })).rejects.toMatchObject({ code: 'station_float_exceeds_bond' });
    const line = await stations.floatLine({
      stationId: station.id, currencyCode: 'CAD', limitMinor: 40000, adminUserId: adminId,
    });
    await expect(stations.floatLine({
      stationId: station.id, currencyCode: 'CAD', limitMinor: 1000, adminUserId: adminId,
    })).rejects.toMatchObject({ code: 'station_float_line_exists' });
    // Cross-currency limit without a posted FX rate fails closed.
    await pool.query(`DELETE FROM credit_station_fx_rates WHERE base_currency='EUR' AND quote_currency='CAD'`);
    await expect(stations.floatLine({
      stationId: station.id, currencyCode: 'EUR', limitMinor: 9000, adminUserId: adminId,
    })).rejects.toMatchObject({ code: 'station_fx_rate_missing' });
    await stations.setFxRate({
      baseCurrency: 'EUR', quoteCurrency: 'CAD', rateMicros: 1100000, spreadBps: 0, adminUserId: adminId,
    });
    await expect(stations.floatLine({
      stationId: station.id, currencyCode: 'EUR', limitMinor: 10000, adminUserId: adminId,
    })).rejects.toMatchObject({ code: 'station_float_exceeds_bond' });
    await stations.floatLine({
      stationId: station.id, currencyCode: 'EUR', limitMinor: 9000, adminUserId: adminId,
    });

    await expect(stations.drawFloat({
      stationId: station.id, ownerUserId: ownerId, amountMinor: 1000, currencyCode: 'CAD',
    })).rejects.toMatchObject({ code: 'station_idempotency_required' });
    const liabilityBefore = await liabilityBalance('CAD');
    const walletBefore = await walletBalance(ownerId, 'CAD');
    const drawn = await stations.drawFloat({
      stationId: station.id, ownerUserId: ownerId, amountMinor: 10000,
      currencyCode: 'CAD', idempotencyKey: `${tag}-draw-1`,
    });
    expect(drawn.transaction.kind).toBe('float_draw');
    expect((await inventory(station.id, 'CAD')).balance).toBe(10000);
    // Liability leg, never a spendable wallet credit.
    expect(await walletBalance(ownerId, 'CAD')).toBe(walletBefore);
    expect(await liabilityBalance('CAD')).toBe(liabilityBefore + 10000);
    const replay = await stations.drawFloat({
      stationId: station.id, ownerUserId: ownerId, amountMinor: 10000,
      currencyCode: 'CAD', idempotencyKey: `${tag}-draw-1`,
    });
    expect(replay.replay).toBe(true);
    expect((await inventory(station.id, 'CAD')).balance).toBe(10000);
    await expect(stations.drawFloat({
      stationId: station.id, ownerUserId: ownerId, amountMinor: 31000,
      currencyCode: 'CAD', idempotencyKey: `${tag}-draw-2`,
    })).rejects.toMatchObject({ code: 'station_float_limit' });

    // Bond reduction below drawn + limits is blocked.
    await expect(stations.adminVerifyStation({
      stationId: station.id, adminUserId: adminId, bondMinor: 30000, bondCurrency: 'CAD',
    })).rejects.toMatchObject({ code: 'station_bond_below_float' });

    const repaid = await stations.repayFloat({
      stationId: station.id, ownerUserId: ownerId, amountMinor: 4000,
      currencyCode: 'CAD', idempotencyKey: `${tag}-repay-1`,
    });
    expect(repaid.transaction.kind).toBe('float_repay');
    expect(Number(repaid.floatLine.drawn_minor)).toBe(6000);
    expect((await inventory(station.id, 'CAD')).balance).toBe(6000);
    expect(await liabilityBalance('CAD')).toBe(liabilityBefore + 6000);
    const repayReplay = await stations.repayFloat({
      stationId: station.id, ownerUserId: ownerId, amountMinor: 4000,
      currencyCode: 'CAD', idempotencyKey: `${tag}-repay-1`,
    });
    expect(repayReplay.replay).toBe(true);
    expect((await inventory(station.id, 'CAD')).balance).toBe(6000);

    // Reserved inventory cannot repay float.
    const reservation = await stations.reserve({
      stationId: station.id, customerUserId: customerId, kind: 'cash_in',
      amountMinor: 5000, currencyCode: 'CAD',
    });
    await expect(stations.repayFloat({
      stationId: station.id, ownerUserId: ownerId, amountMinor: 2000,
      currencyCode: 'CAD', idempotencyKey: `${tag}-repay-2`,
    })).rejects.toMatchObject({ code: 'station_inventory_insufficient' });
    await stations.cancelReservation({ reservationId: reservation.id, customerUserId: customerId });

    // Suspended: draw blocked, repay still allowed.
    await stations.suspendStation({ stationId: station.id, reason: 'test' });
    await expect(stations.drawFloat({
      stationId: station.id, ownerUserId: ownerId, amountMinor: 1000,
      currencyCode: 'CAD', idempotencyKey: `${tag}-draw-3`,
    })).rejects.toMatchObject({ code: 'station_inactive' });
    await stations.repayFloat({
      stationId: station.id, ownerUserId: ownerId, amountMinor: 1000,
      currencyCode: 'CAD', idempotencyKey: `${tag}-repay-3`,
    });
    await pool.query(`UPDATE credit_stations SET status='active' WHERE id=$1`, [station.id]);

    // Forfeit needs a reason, drops tier, freezes lines, debt remains.
    await expect(stations.forfeitBond({ stationId: station.id, adminUserId: adminId, reason: '' }))
      .rejects.toMatchObject({ code: 'station_bond_forfeit_reason_required' });
    const forfeited = await stations.forfeitBond({
      stationId: station.id, adminUserId: adminId, reason: 'proven customer loss',
    });
    expect(forfeited.bond_state).toBe('forfeited');
    expect(Number(forfeited.bond_forfeited_minor)).toBe(50000);
    expect(forfeited.tier).toBe('starter');
    expect(forfeited.bond_verified_at).toBeNull();
    await expect(stations.drawFloat({
      stationId: station.id, ownerUserId: ownerId, amountMinor: 1000,
      currencyCode: 'CAD', idempotencyKey: `${tag}-draw-4`,
    })).rejects.toMatchObject({ code: 'station_bond_not_collected' });
    await stations.repayFloat({
      stationId: station.id, ownerUserId: ownerId, amountMinor: 5000,
      currencyCode: 'CAD', idempotencyKey: `${tag}-repay-4`,
    });
    expect(await liabilityBalance('CAD')).toBe(liabilityBefore);
    expect(line.id).toBeTruthy();
  });

  test('bond increase collects delta, decrease refunds, zero clears, release refunds and closes lines', async () => {
    const station = await activeStation(ownerId, 'BondMoves');
    let before = await walletBalance(ownerId, 'CAD');
    await stations.adminVerifyStation({
      stationId: station.id, adminUserId: adminId, bondMinor: 10000, bondCurrency: 'CAD', tier: 'station',
    });
    expect(await walletBalance(ownerId, 'CAD')).toBe(before - 10000);
    before = await walletBalance(ownerId, 'CAD');
    await stations.adminVerifyStation({
      stationId: station.id, adminUserId: adminId, bondMinor: 15000, bondCurrency: 'CAD',
    });
    expect(await walletBalance(ownerId, 'CAD')).toBe(before - 5000);
    before = await walletBalance(ownerId, 'CAD');
    await stations.adminVerifyStation({
      stationId: station.id, adminUserId: adminId, bondMinor: 12000, bondCurrency: 'CAD',
    });
    expect(await walletBalance(ownerId, 'CAD')).toBe(before + 3000);
    before = await walletBalance(ownerId, 'CAD');
    const zeroed = await stations.adminVerifyStation({
      stationId: station.id, adminUserId: adminId, bondMinor: 0, bondCurrency: 'CAD', tier: 'master',
    });
    expect(await walletBalance(ownerId, 'CAD')).toBe(before + 12000);
    expect(zeroed.bond_state).toBe('released');
    expect(zeroed.bond_verified_at).toBeNull();
    expect(zeroed.tier).toBe('starter');

    const rel = await activeStation(ownerId, 'Release');
    await stations.adminVerifyStation({
      stationId: rel.id, adminUserId: adminId, bondMinor: 8000, bondCurrency: 'CAD', tier: 'station',
    });
    await stations.floatLine({
      stationId: rel.id, currencyCode: 'CAD', limitMinor: 5000, adminUserId: adminId,
    });
    before = await walletBalance(ownerId, 'CAD');
    const released = await stations.releaseBond({ stationId: rel.id, adminUserId: adminId });
    expect(await walletBalance(ownerId, 'CAD')).toBe(before + 8000);
    expect(released.bond_state).toBe('released');
    expect(released.tier).toBe('starter');
    const lines = await pool.query(
      `SELECT status FROM credit_station_float_lines WHERE station_id=$1`, [rel.id]);
    expect(lines.rows[0].status).toBe('closed');
  });

  test('self-transaction blocked, reservation own hold credited, mismatch refused, reversed counts gross in caps', async () => {
    const station = await activeStation(ownerId, 'SelfReserve');
    await stations.buyInventory({
      stationId: station.id, ownerUserId: ownerId, amountMinor: 20000,
      currencyCode: 'CAD', idempotencyKey: `${tag}-inv-self`,
    });
    await stations.setPin({ userId: ownerId, pin: '1234' });
    await stations.setPin({ userId: customerId, pin: '1234' });
    const own = await stations.createSession({
      stationId: station.id, ownerUserId: ownerId, kind: 'cash_in',
      amountMinor: 1000, currencyCode: 'CAD',
    });
    await expect(stations.confirmSession({
      token: own.token, consentToken: own.consentToken, agentCode: own.agentCode, customerUserId: ownerId, pin: '1234',
    })).rejects.toMatchObject({ code: 'station_self_transaction' });
    await expect(stations.reserve({
      stationId: station.id, customerUserId: ownerId, kind: 'cash_in',
      amountMinor: 1000, currencyCode: 'CAD',
    })).rejects.toMatchObject({ code: 'station_self_transaction' });

    // Reserve the whole inventory; a mismatched session cannot consume
    // it, the matching session confirms against its own hold.
    const reservation = await stations.reserve({
      stationId: station.id, customerUserId: customerId, kind: 'cash_in',
      amountMinor: 20000, currencyCode: 'CAD',
    });
    const wrong = await stations.createSession({
      stationId: station.id, ownerUserId: ownerId, kind: 'cash_in',
      amountMinor: 10000, currencyCode: 'CAD',
    });
    await expect(stations.confirmSession({
      token: wrong.token, consentToken: wrong.consentToken, agentCode: wrong.agentCode, customerUserId: customerId,
      pin: '1234', reservationId: reservation.id,
    })).rejects.toMatchObject({ code: 'station_reservation_mismatch' });
    const custBefore = await walletBalance(customerId, 'CAD');
    const right = await stations.createSession({
      stationId: station.id, ownerUserId: ownerId, kind: 'cash_in',
      amountMinor: 20000, currencyCode: 'CAD',
    });
    const done = await stations.confirmSession({
      token: right.token, consentToken: right.consentToken, agentCode: right.agentCode, customerUserId: customerId,
      pin: '1234', reservationId: reservation.id,
    });
    expect(done.transaction.kind).toBe('cash_in');
    expect(await walletBalance(customerId, 'CAD')).toBe(custBefore + 20000);
    expect((await inventory(station.id, 'CAD')).reserved).toBe(0);

    // Fix round 3: a reversed transaction today DOES consume the
    // daily cap gross, so reversal cycling cannot uncap throughput.
    await pool.query(
      `INSERT INTO credit_station_transactions
         (station_id, customer_user_id, kind, amount_minor, currency_code, status, idempotency_key)
       VALUES ($1,$2,'cash_in',199999,'CAD','reversed',$3)`,
      [station.id, customerId, `${tag}-reversed-cap`]);
    await stations.buyInventory({
      stationId: station.id, ownerUserId: ownerId, amountMinor: 10000,
      currencyCode: 'CAD', idempotencyKey: `${tag}-inv-cap`,
    });
    const s = await stations.createSession({
      stationId: station.id, ownerUserId: ownerId, kind: 'cash_in',
      amountMinor: 5000, currencyCode: 'CAD',
    });
    await expect(stations.confirmSession({
      token: s.token, consentToken: s.consentToken, agentCode: s.agentCode, customerUserId: customerId, pin: '1234',
    })).rejects.toThrow(/daily limit/i);

    // Legacy self-transaction reverses on a single confirmation.
    const legacy = await pool.query(
      `INSERT INTO credit_station_transactions
         (station_id, customer_user_id, kind, amount_minor, currency_code, idempotency_key)
       VALUES ($1,$2,'cash_in',1000,'CAD',$3) RETURNING *`,
      [station.id, ownerId, `${tag}-legacy-self`]);
    const ownerBefore = await walletBalance(ownerId, 'CAD');
    const reversal = await stations.reverseSameDay({
      transactionId: legacy.rows[0].id, actorUserId: ownerId,
    });
    expect(reversal.reversal.kind).toBe('reversal');
    expect(await walletBalance(ownerId, 'CAD')).toBe(ownerBefore - 1000);
  });

  test('PIN and agent-code attempts are claimed atomically under concurrency', async () => {
    await stations.setPin({ userId: strangerId, pin: '1234' });
    const pinResults = await Promise.allSettled(
      Array.from({ length: 10 }, () => stations.verifyPin(strangerId, '9999')));
    const pinCodes = pinResults.map((r) => r.reason && r.reason.code);
    expect(pinCodes.filter((c) => c === 'pin_incorrect')).toHaveLength(5);
    expect(pinCodes.filter((c) => c === 'pin_locked')).toHaveLength(5);

    const station = (await stations.myStations(ownerId)).find((s) => s.status === 'active');
    await stations.buyInventory({
      stationId: station.id, ownerUserId: ownerId, amountMinor: 5000,
      currencyCode: 'CAD', idempotencyKey: `${tag}-inv-agent-code`,
    });
    const session = await stations.createSession({
      stationId: station.id, ownerUserId: ownerId, kind: 'cash_in',
      amountMinor: 100, currencyCode: 'CAD',
    });
    const results = await Promise.allSettled(Array.from({ length: 10 }, () =>
      stations.confirmSession({
        token: session.token, consentToken: session.consentToken, agentCode: '000000', customerUserId: customerId, pin: '1234',
      })));
    const codes = results.map((r) => r.reason && r.reason.code);
    expect(codes.filter((c) => c === 'station_agent_code_incorrect')).toHaveLength(3);
    const row = (await pool.query(
      'SELECT status, attempts FROM credit_station_sessions WHERE id=$1', [session.sessionId])).rows[0];
    expect(row.attempts).toBe(3);
    expect(row.status).toBe('cancelled');
  });

  test('circle payout actor must be member, creator or admin', async () => {
    await seedWallet(customerId, 10000, 'CAD', 'seed-circle-cust');
    await seedWallet(ownerId, 10000, 'CAD', 'seed-circle-owner');
    const circle = await stations.createCircle({
      name: `${tag} sol`, currencyCode: 'CAD', contributionMinor: 1000,
      createdBy: customerId, memberUserIds: [ownerId], idempotencyKey: `${tag}-sol-create`,
    });
    await stations.acceptCircleInvite({ circleId: circle.id, userId: ownerId });
    await stations.circleContribute({ circleId: circle.id, userId: customerId, idempotencyKey: `${tag}-cc1` });
    await stations.circleContribute({ circleId: circle.id, userId: ownerId, idempotencyKey: `${tag}-cc2` });
    await expect(stations.circlePayout({ circleId: circle.id, actorUserId: strangerId }))
      .rejects.toMatchObject({ code: 'circle_forbidden' });
    const payout = await stations.circlePayout({ circleId: circle.id, actorUserId: adminId });
    expect(payout.amountMinor).toBe(2000);
  });

  test('FX admin upsert, public quote with spread, absent rate fails closed', async () => {
    await pool.query(`DELETE FROM credit_station_fx_rates WHERE base_currency='CHF' AND quote_currency='HTG'`);
    await expect(stations.fxQuote({ amountMinor: 10000, fromCurrency: 'CHF', toCurrency: 'HTG' }))
      .rejects.toMatchObject({ code: 'station_fx_rate_missing' });
    await expect(stations.setFxRate({
      baseCurrency: 'CAD', quoteCurrency: 'CAD', rateMicros: 1000000, adminUserId: adminId,
    })).rejects.toMatchObject({ code: 'station_fx_invalid' });
    await expect(stations.setFxRate({
      baseCurrency: 'CAD', quoteCurrency: 'HTG', rateMicros: 0, adminUserId: adminId,
    })).rejects.toMatchObject({ code: 'station_fx_invalid' });
    await stations.setFxRate({
      baseCurrency: 'CAD', quoteCurrency: 'HTG', rateMicros: 130000000, spreadBps: 100, adminUserId: adminId,
    });
    const quote = await stations.fxQuote({ amountMinor: 10000, fromCurrency: 'CAD', toCurrency: 'HTG' });
    // 100.00 CAD at 130 HTG/CAD = 13,000.00 HTG, minus 1% spread.
    expect(quote.convertedMinor).toBe(1287000);
    const rates = await stations.listFxRates();
    expect(rates.some((r) => r.baseCurrency === 'CAD' && r.quoteCurrency === 'HTG')).toBe(true);
  });

  test('master wholesale needs consent, moves wallet and inventory, config discount', async () => {
    await seedWallet(masterOwnerId, 200000, 'CAD', 'seed-master');
    await seedWallet(subOwnerId, 200000, 'CAD', 'seed-sub');
    const master = await activeStation(masterOwnerId, 'Master');
    await stations.adminVerifyStation({
      stationId: master.id, adminUserId: adminId, bondMinor: 50000, bondCurrency: 'CAD', tier: 'master',
    });
    await stations.buyInventory({
      stationId: master.id, ownerUserId: masterOwnerId, amountMinor: 50000,
      currencyCode: 'CAD', idempotencyKey: `${tag}-inv-master`,
    });
    // Invalid masters are refused at registration.
    const starter = await activeStation(ownerId, 'NotMaster');
    await expect(stations.registerStation({
      ownerUserId: subOwnerId, name: `${tag} BadSub`, countryCode: 'US', masterStationId: starter.id,
    })).rejects.toMatchObject({ code: 'station_master_invalid' });
    await expect(stations.registerStation({
      ownerUserId: subOwnerId, name: `${tag} FarSub`, countryCode: 'HT', masterStationId: master.id,
    })).rejects.toMatchObject({ code: 'station_master_country' });

    const sub = await activeStation(subOwnerId, 'Sub', { masterStationId: master.id });
    expect(sub.master_consent_state).toBe('pending');
    await expect(stations.masterWholesale({
      stationId: sub.id, ownerUserId: subOwnerId, amountMinor: 20000,
      currencyCode: 'CAD', idempotencyKey: `${tag}-mw-0`,
    })).rejects.toMatchObject({ code: 'station_master_consent_required' });
    await expect(stations.masterConsent({
      stationId: sub.id, masterOwnerUserId: ownerId, approve: true,
    })).rejects.toMatchObject({ code: 'station_forbidden' });
    const approved = await stations.masterConsent({
      stationId: sub.id, masterOwnerUserId: masterOwnerId, approve: true,
    });
    expect(approved.master_consent_state).toBe('approved');
    const subs = await stations.subAgents({ stationId: master.id, ownerUserId: masterOwnerId });
    expect(subs.some((s) => s.id === sub.id)).toBe(true);

    const subBefore = await walletBalance(subOwnerId, 'CAD');
    const masterBefore = await walletBalance(masterOwnerId, 'CAD');
    const bought = await stations.masterWholesale({
      stationId: sub.id, ownerUserId: subOwnerId, amountMinor: 20000,
      currencyCode: 'CAD', idempotencyKey: `${tag}-mw-1`,
    });
    expect(bought.priceMinor).toBe(19400); // default wholesale discount 300bps
    expect(await walletBalance(subOwnerId, 'CAD')).toBe(subBefore - 19400);
    expect(await walletBalance(masterOwnerId, 'CAD')).toBe(masterBefore + 19400);
    expect((await inventory(master.id, 'CAD')).balance).toBe(30000);
    expect((await inventory(sub.id, 'CAD')).balance).toBe(20000);
    const replay = await stations.masterWholesale({
      stationId: sub.id, ownerUserId: subOwnerId, amountMinor: 20000,
      currencyCode: 'CAD', idempotencyKey: `${tag}-mw-1`,
    });
    expect(replay.replay).toBe(true);
    expect((await inventory(sub.id, 'CAD')).balance).toBe(20000);

    await cashback.setConfig({ key: 'station_master_wholesale_discount_bps', value: 1000, actorUserId: adminId });
    try {
      const discounted = await stations.masterWholesale({
        stationId: sub.id, ownerUserId: subOwnerId, amountMinor: 10000,
        currencyCode: 'CAD', idempotencyKey: `${tag}-mw-2`,
      });
      expect(discounted.priceMinor).toBe(9000);
    } finally {
      await cashback.setConfig({ key: 'station_master_wholesale_discount_bps', value: null, actorUserId: adminId });
    }
  });

  test('volume bonus pays net cash-in once, capped, rerun is replay', async () => {
    const station = await activeStation(ownerId, 'Volume');
    const capped = await activeStation(subOwnerId, 'VolumeCapped');
    const prev = new Date();
    prev.setUTCDate(1);
    prev.setUTCMonth(prev.getUTCMonth() - 1);
    const period = prev.toISOString().slice(0, 7);
    const midMonth = `${period}-15T12:00:00Z`;
    const insertTx = async (stationId, amount, status, key) => pool.query(
      `INSERT INTO credit_station_transactions
         (station_id, kind, amount_minor, currency_code, status, idempotency_key, created_at)
       VALUES ($1,'cash_in',$2,'CAD',$3,$4,$5)`,
      [stationId, amount, status, `${tag}-${key}`, midMonth]);
    await insertTx(station.id, 100000, 'completed', 'vol-1');
    await insertTx(station.id, 50000, 'reversed', 'vol-2');
    await insertTx(capped.id, 100000, 'completed', 'vol-3');

    await cashback.setConfig({ key: 'station_volume_bonus_monthly_cap_minor', value: 300, actorUserId: adminId });
    try {
      const ownerBefore = await walletBalance(ownerId, 'CAD');
      const run = await stations.runVolumeBonuses({ periodMonth: period });
      const mine = run.paid.filter((b) => [station.id, capped.id].includes(b.station_id));
      expect(mine).toHaveLength(2);
      // 50bps of 100000 = 500, capped at 300 for both stations.
      expect(mine.every((b) => Number(b.bonus_minor) === 300)).toBe(true);
      expect(mine.find((b) => b.station_id === station.id).volume_minor).toBeTruthy();
      expect(Number(mine.find((b) => b.station_id === station.id).volume_minor)).toBe(100000);
      expect(await walletBalance(ownerId, 'CAD')).toBe(ownerBefore + 300);
      const rerun = await stations.runVolumeBonuses({ periodMonth: period });
      expect(rerun.paid.filter((b) => [station.id, capped.id].includes(b.station_id))).toHaveLength(0);
      expect(await walletBalance(ownerId, 'CAD')).toBe(ownerBefore + 300);
    } finally {
      await cashback.setConfig({ key: 'station_volume_bonus_monthly_cap_minor', value: null, actorUserId: adminId });
    }
    const report = await stations.volumeBonusReport();
    expect(report.some((b) => b.station_id === station.id)).toBe(true);
  });

  test('HIGH9: colliding long idempotency keys move money twice, replay moves nothing', async () => {
    const station = await activeStation(ownerId, 'LongKeys');
    await seedWallet(ownerId, 100000, 'CAD', 'seed-longkeys');
    // Journal keys station-wholesale:<key> share their first 160 chars
    // and differ only after; truncation used to replay the first
    // journal leg while still crediting inventory a second time.
    const shared = 'k'.repeat(150);
    const keyA = `${tag}-${shared}-alpha`;
    const keyB = `${tag}-${shared}-beta`;
    expect(`station-wholesale:${keyA}`.slice(0, 160))
      .toBe(`station-wholesale:${keyB}`.slice(0, 160));
    const walletBefore = await walletBalance(ownerId, 'CAD');
    await stations.buyInventory({
      stationId: station.id, ownerUserId: ownerId, amountMinor: 10000,
      currencyCode: 'CAD', idempotencyKey: keyA,
    });
    await stations.buyInventory({
      stationId: station.id, ownerUserId: ownerId, amountMinor: 10000,
      currencyCode: 'CAD', idempotencyKey: keyB,
    });
    expect((await inventory(station.id, 'CAD')).balance).toBe(20000);
    expect(await walletBalance(ownerId, 'CAD')).toBe(walletBefore - 19400);
    const replay = await stations.buyInventory({
      stationId: station.id, ownerUserId: ownerId, amountMinor: 10000,
      currencyCode: 'CAD', idempotencyKey: keyA,
    });
    expect(replay.replay).toBe(true);
    expect((await inventory(station.id, 'CAD')).balance).toBe(20000);
    // Same key, different amount: conflict, never a silent replay.
    await expect(stations.buyInventory({
      stationId: station.id, ownerUserId: ownerId, amountMinor: 5000,
      currencyCode: 'CAD', idempotencyKey: keyA,
    })).rejects.toMatchObject({ code: 'station_idempotency_conflict' });
    await expect(stations.buyInventory({
      stationId: station.id, ownerUserId: ownerId, amountMinor: 1000,
      currencyCode: 'CAD', idempotencyKey: 'x'.repeat(201),
    })).rejects.toMatchObject({ code: 'station_idempotency_too_long' });

    // Same collision shape on float draw and repay journal legs.
    await stations.adminVerifyStation({
      stationId: station.id, adminUserId: adminId, bondMinor: 50000, bondCurrency: 'CAD', tier: 'station',
    });
    await stations.floatLine({
      stationId: station.id, currencyCode: 'CAD', limitMinor: 40000, adminUserId: adminId,
    });
    const liabilityBefore = await liabilityBalance('CAD');
    for (const suffix of ['draw-alpha', 'draw-beta']) {
      await stations.drawFloat({
        stationId: station.id, ownerUserId: ownerId, amountMinor: 5000,
        currencyCode: 'CAD', idempotencyKey: `${tag}-${shared}-${suffix}`,
      });
    }
    expect((await inventory(station.id, 'CAD')).balance).toBe(30000);
    expect(await liabilityBalance('CAD')).toBe(liabilityBefore + 10000);
    for (const suffix of ['repay-alpha', 'repay-beta']) {
      await stations.repayFloat({
        stationId: station.id, ownerUserId: ownerId, amountMinor: 5000,
        currencyCode: 'CAD', idempotencyKey: `${tag}-${shared}-${suffix}`,
      });
    }
    expect((await inventory(station.id, 'CAD')).balance).toBe(20000);
    expect(await liabilityBalance('CAD')).toBe(liabilityBefore);
  });

  test('HIGH10: volume bonus nets cash-out per owner, excludes related/provisional, default cap', async () => {
    const mkUser = async (name) => {
      const { rows } = await pool.query(
        `INSERT INTO users (email, password_hash, first_name, last_name, role)
         VALUES ($1,'x',$2,'Test','customer') RETURNING id`,
        [`${tag}-${name}@example.invalid`, name]);
      return rows[0].id;
    };
    const washOwnerId = await mkUser('wash-owner');
    const washCustomerId = await mkUser('wash-customer');
    const provisionalId = await mkUser('wash-provisional');
    const capOwnerId = await mkUser('wash-cap-owner');
    await pool.query(
      `INSERT INTO credit_provisional_accounts (phone, user_id, country_code)
       VALUES ($1,$2,'US')`, [`+1555${String(Date.now()).slice(-7)}`, provisionalId]);
    const stationA = await activeStation(washOwnerId, 'WashA');
    const stationB = await activeStation(washOwnerId, 'WashB');
    const capStation = await activeStation(capOwnerId, 'WashCap');
    const prev = new Date();
    prev.setUTCDate(1);
    prev.setUTCMonth(prev.getUTCMonth() - 1);
    const period = prev.toISOString().slice(0, 7);
    const midMonth = `${period}-15T12:00:00Z`;
    const insertTx = async (stationId, customerId, kind, amount, key, metadata = {}) => pool.query(
      `INSERT INTO credit_station_transactions
         (station_id, customer_user_id, kind, amount_minor, currency_code, status, idempotency_key, metadata, created_at)
       VALUES ($1,$2,$3,$4,'CAD','completed',$5,$6::jsonb,$7)`,
      [stationId, customerId, kind, amount, `${tag}-${key}`, JSON.stringify(metadata), midMonth]);
    // Wash cycle across the owner's two stations: nets to zero.
    await insertTx(stationA.id, washCustomerId, 'cash_in', 100000, 'wash-in');
    await insertTx(stationB.id, washCustomerId, 'cash_out', 100000, 'wash-out');
    // Related (owner) and unverified provisional volume never counts.
    await insertTx(stationA.id, washOwnerId, 'cash_in', 50000, 'wash-related');
    await insertTx(stationA.id, provisionalId, 'cash_in', 50000, 'wash-provisional', { provisional: true });
    // Genuine net volume: 20000 earns 50bps = 100.
    await insertTx(stationA.id, washCustomerId, 'cash_in', 20000, 'wash-genuine');
    // Default cap: config NULL is the shipped 500-major cap, not uncapped.
    await insertTx(capStation.id, washCustomerId, 'cash_in', 20000000, 'wash-cap');

    await cashback.setConfig({ key: 'station_volume_bonus_monthly_cap_minor', value: null, actorUserId: adminId });
    const run = await stations.runVolumeBonuses({ periodMonth: period });
    const mine = run.paid.filter((b) => [stationA.id, stationB.id, capStation.id].includes(b.station_id));
    const washPaid = mine.filter((b) => [stationA.id, stationB.id].includes(b.station_id));
    expect(washPaid).toHaveLength(1);
    expect(washPaid[0].station_id).toBe(stationA.id);
    expect(Number(washPaid[0].volume_minor)).toBe(20000);
    expect(Number(washPaid[0].bonus_minor)).toBe(100);
    const capPaid = mine.find((b) => b.station_id === capStation.id);
    expect(capPaid).toBeTruthy();
    expect(Number(capPaid.bonus_minor)).toBe(50000);
    const rerun = await stations.runVolumeBonuses({ periodMonth: period });
    expect(rerun.paid.filter((b) => [stationA.id, stationB.id, capStation.id].includes(b.station_id)))
      .toHaveLength(0);
  });

  test('legacy float liability backfill posts the shortfall once, repay then lands', async () => {
    const station = await activeStation(ownerId, 'LegacyFloat');
    await seedWallet(ownerId, 50000, 'AUD', 'seed-legacy');
    await stations.adminVerifyStation({
      stationId: station.id, adminUserId: adminId, bondMinor: 20000, bondCurrency: 'AUD', tier: 'station',
    });
    const line = await stations.floatLine({
      stationId: station.id, currencyCode: 'AUD', limitMinor: 15000, adminUserId: adminId,
    });
    await stations.drawFloat({
      stationId: station.id, ownerUserId: ownerId, amountMinor: 8000,
      currencyCode: 'AUD', idempotencyKey: `${tag}-legacy-draw`,
    });
    // Simulate a pre-journal legacy draw: drawn with nothing posted.
    await pool.query(
      'UPDATE credit_station_float_lines SET liability_posted_minor=0 WHERE id=$1', [line.id]);
    const sweep = await stations.backfillLegacyFloatLiability();
    const mine = sweep.backfilled.filter((b) => b.floatLineId === line.id);
    expect(mine).toHaveLength(1);
    expect(mine[0].amountMinor).toBe(8000);
    const after = await pool.query(
      'SELECT drawn_minor, liability_posted_minor FROM credit_station_float_lines WHERE id=$1', [line.id]);
    expect(Number(after.rows[0].liability_posted_minor)).toBe(8000);
    const again = await stations.backfillLegacyFloatLiability();
    expect(again.backfilled.filter((b) => b.floatLineId === line.id)).toHaveLength(0);
    const repaid = await stations.repayFloat({
      stationId: station.id, ownerUserId: ownerId, amountMinor: 8000,
      currencyCode: 'AUD', idempotencyKey: `${tag}-legacy-repay`,
    });
    expect(Number(repaid.floatLine.drawn_minor)).toBe(0);
    expect(Number(repaid.floatLine.liability_posted_minor)).toBe(0);
  });

  test('FX move breaching float margin freezes lines, flags, blocks draw', async () => {
    const fxOwnerRows = await pool.query(
      `INSERT INTO users (email, password_hash, first_name, last_name, role)
       VALUES ($1,'x','Fx','Test','customer') RETURNING id`, [`${tag}-fx-owner@example.invalid`]);
    const fxOwnerId = fxOwnerRows.rows[0].id;
    const station = await activeStation(fxOwnerId, 'FxMargin');
    await seedWallet(fxOwnerId, 50000, 'CAD', 'seed-fx');
    await stations.setFxRate({
      baseCurrency: 'EUR', quoteCurrency: 'CAD', rateMicros: 1000000, spreadBps: 0, adminUserId: adminId,
    });
    try {
      await stations.adminVerifyStation({
        stationId: station.id, adminUserId: adminId, bondMinor: 10000, bondCurrency: 'CAD', tier: 'station',
      });
      const line = await stations.floatLine({
        stationId: station.id, currencyCode: 'EUR', limitMinor: 9000, adminUserId: adminId,
      });
      const moved = await stations.setFxRate({
        baseCurrency: 'EUR', quoteCurrency: 'CAD', rateMicros: 2000000, spreadBps: 0, adminUserId: adminId,
      });
      expect(moved.floatMarginBreaches).toContain(station.id);
      const after = await pool.query(
        'SELECT status FROM credit_station_float_lines WHERE id=$1', [line.id]);
      expect(after.rows[0].status).toBe('frozen');
      const flags = await pool.query(
        `SELECT reason_code FROM credit_station_aml_flags
          WHERE station_id=$1 AND reason_code='float_margin_breach'`, [station.id]);
      expect(flags.rows.length).toBeGreaterThan(0);
      await expect(stations.drawFloat({
        stationId: station.id, ownerUserId: fxOwnerId, amountMinor: 100,
        currencyCode: 'EUR', idempotencyKey: `${tag}-fx-draw`,
      })).rejects.toMatchObject({ code: 'station_float_limit' });
    } finally {
      await stations.setFxRate({
        baseCurrency: 'EUR', quoteCurrency: 'CAD', rateMicros: 1100000, spreadBps: 0, adminUserId: adminId,
      }).catch(() => {});
    }
  });

  test('fix2A: volume bonus out-of-order period pays nothing twice', async () => {
    const rows = await pool.query(
      `INSERT INTO users (email, password_hash, first_name, last_name, role)
       VALUES ($1,'x','Order','Test','customer') RETURNING id`,
      [`${tag}-order-owner@example.invalid`]);
    const orderOwnerId = rows.rows[0].id;
    const station = await activeStation(orderOwnerId, 'VolumeOrder');
    const monthKey = (back) => {
      const d = new Date();
      d.setUTCDate(1);
      d.setUTCMonth(d.getUTCMonth() - back);
      return d.toISOString().slice(0, 7);
    };
    const insertTx = async (period, kind, amount, key) => pool.query(
      `INSERT INTO credit_station_transactions
         (station_id, kind, amount_minor, currency_code, status, idempotency_key, created_at)
       VALUES ($1,$2,$3,'CAD','completed',$4,$5)`,
      [station.id, kind, amount, `${tag}-${key}`, `${period}-15T12:00:00Z`]);
    // Cash-in, cash-out, cash-in: cumulative net is 100000, not 200000.
    await insertTx(monthKey(3), 'cash_in', 100000, 'order-in-1');
    await insertTx(monthKey(2), 'cash_out', 100000, 'order-out');
    await insertTx(monthKey(1), 'cash_in', 100000, 'order-in-2');
    await cashback.setConfig({ key: 'station_volume_bonus_monthly_cap_minor', value: null, actorUserId: adminId });
    const later = await stations.runVolumeBonuses({ periodMonth: monthKey(1) });
    const mineLater = later.paid.filter((b) => b.station_id === station.id);
    expect(mineLater).toHaveLength(1);
    expect(Number(mineLater[0].bonus_minor)).toBe(500);
    const walletAfterLater = await walletBalance(orderOwnerId, 'CAD');
    const earlier = await stations.runVolumeBonuses({ periodMonth: monthKey(3) });
    expect(earlier.paid.filter((b) => b.station_id === station.id)).toHaveLength(0);
    expect(earlier.errors).toContainEqual(expect.objectContaining({
      ownerUserId: orderOwnerId, currencyCode: 'CAD',
      code: 'station_volume_period_out_of_order',
    }));
    expect(await walletBalance(orderOwnerId, 'CAD')).toBe(walletAfterLater);
  });

  test('fix2A: crafted hashed key circle contribution actually debits', async () => {
    const crypto = require('crypto');
    await seedWallet(customerId, 10000, 'CAD', 'seed-crafted-circle');
    await seedWallet(ownerId, 10000, 'CAD', 'seed-crafted-circle-owner');
    const circle = await stations.createCircle({
      name: `${tag} crafted`, currencyCode: 'CAD', contributionMinor: 1000,
      createdBy: customerId, memberUserIds: [ownerId], idempotencyKey: `${tag}-crafted-create`,
    });
    await stations.acceptCircleInvite({ circleId: circle.id, userId: ownerId });
    const longKey = `${tag}-${'k'.repeat(160)}`;
    await stations.circleContribute({ circleId: circle.id, userId: customerId, idempotencyKey: longKey });
    await stations.circleContribute({ circleId: circle.id, userId: ownerId, idempotencyKey: `${tag}-crafted-peer` });
    await stations.circlePayout({ circleId: circle.id, actorUserId: customerId });
    const crafted = `h:${crypto.createHash('sha256').update(`circle-contrib:${longKey}`).digest('hex')}`;
    const before = await walletBalance(customerId, 'CAD');
    const entry = await stations.circleContribute({
      circleId: circle.id, userId: customerId, idempotencyKey: crafted,
    });
    expect(entry.entry.cycle).toBe(2);
    // The phantom path recorded the entry with no debit; the debit
    // must post now.
    expect(await walletBalance(customerId, 'CAD')).toBe(before - 1000);
    const replay = await stations.circleContribute({
      circleId: circle.id, userId: customerId, idempotencyKey: crafted,
    });
    expect(replay.replay).toBe(true);
    expect(await walletBalance(customerId, 'CAD')).toBe(before - 1000);
  });

  test('fix2A: crafted hashed key boost increase actually debits', async () => {
    const crypto = require('crypto');
    const biz = await pool.query(
      `INSERT INTO businesses (user_id, business_name) VALUES ($1,$2) RETURNING id`,
      [ownerId, `${tag} crafted shop`]);
    await seedWallet(ownerId, 50000, 'CAD', 'seed-crafted-boost');
    const boost = await cashback.createBoost({
      businessId: biz.rows[0].id, ownerUserId: ownerId, rateBps: 100,
      currencyCode: 'CAD', budgetMinor: 1000, idempotencyKey: `${tag}-crafted-boost-create`,
    });
    const longKey = `${tag}-${'b'.repeat(160)}`;
    let before = await walletBalance(ownerId, 'CAD');
    await cashback.adjustBoost({
      boostId: boost.id, ownerUserId: ownerId, budgetMinor: 2000, idempotencyKey: longKey,
    });
    expect(await walletBalance(ownerId, 'CAD')).toBe(before - 1000);
    // Decrease refunds for real, then the crafted spelling of the
    // long increase key must debit again, not replay the first leg.
    await cashback.adjustBoost({
      boostId: boost.id, ownerUserId: ownerId, budgetMinor: 1000,
      idempotencyKey: `${tag}-crafted-boost-down`,
    });
    const crafted = `h:${crypto.createHash('sha256').update(`boost-fund:${longKey}`).digest('hex')}`;
    before = await walletBalance(ownerId, 'CAD');
    const adjusted = await cashback.adjustBoost({
      boostId: boost.id, ownerUserId: ownerId, budgetMinor: 2000, idempotencyKey: crafted,
    });
    expect(Number(adjusted.budget_minor)).toBe(2000);
    expect(await walletBalance(ownerId, 'CAD')).toBe(before - 1000);
  });

  test('fix2A: station AML cap is currency-aware (JPY exponent)', async () => {
    const station = await activeStation(ownerId, 'AmlJpy');
    await seedWallet(ownerId, 100000, 'JPY', 'seed-aml-jpy');
    await stations.buyInventory({
      stationId: station.id, ownerUserId: ownerId, amountMinor: 50000,
      currencyCode: 'JPY', idempotencyKey: `${tag}-inv-aml-jpy`,
    });
    await stations.setPin({ userId: customerId, pin: '1234' });
    // Starter cap scalar 200000 USD-minor is 2000 JPY, not 200000 JPY.
    const session = await stations.createSession({
      stationId: station.id, ownerUserId: ownerId, kind: 'cash_in',
      amountMinor: 3000, currencyCode: 'JPY',
    });
    await expect(stations.confirmSession({
      token: session.token, consentToken: session.consentToken, agentCode: session.agentCode,
      customerUserId: customerId, pin: '1234',
    })).rejects.toMatchObject({ code: 'station_daily_limit' });
  });

  test('fix2A: margin freeze auto-unfreezes in band, admin unfreeze audited', async () => {
    const rows = await pool.query(
      `INSERT INTO users (email, password_hash, first_name, last_name, role)
       VALUES ($1,'x','Unfreeze','Test','customer') RETURNING id`,
      [`${tag}-unfreeze-owner@example.invalid`]);
    const unfreezeOwnerId = rows.rows[0].id;
    const station = await activeStation(unfreezeOwnerId, 'FxUnfreeze');
    await seedWallet(unfreezeOwnerId, 50000, 'CAD', 'seed-unfreeze');
    await stations.setFxRate({
      baseCurrency: 'EUR', quoteCurrency: 'CAD', rateMicros: 1000000, spreadBps: 0, adminUserId: adminId,
    });
    try {
      await stations.adminVerifyStation({
        stationId: station.id, adminUserId: adminId, bondMinor: 10000, bondCurrency: 'CAD', tier: 'station',
      });
      const line = await stations.floatLine({
        stationId: station.id, currencyCode: 'EUR', limitMinor: 9000, adminUserId: adminId,
      });
      const lineStatus = async () => (await pool.query(
        'SELECT status FROM credit_station_float_lines WHERE id=$1', [line.id])).rows[0].status;
      await stations.setFxRate({
        baseCurrency: 'EUR', quoteCurrency: 'CAD', rateMicros: 2000000, spreadBps: 0, adminUserId: adminId,
      });
      expect(await lineStatus()).toBe('frozen');
      // Admin unfreeze while the breach stands fails closed.
      await expect(stations.unfreezeFloatLines({ stationId: station.id, adminUserId: adminId }))
        .rejects.toMatchObject({ code: 'station_float_exceeds_bond' });
      expect(await lineStatus()).toBe('frozen');
      // Rate returns inside the band: automatic reopen with audit.
      const restored = await stations.setFxRate({
        baseCurrency: 'EUR', quoteCurrency: 'CAD', rateMicros: 1000000, spreadBps: 0, adminUserId: adminId,
      });
      expect(restored.floatMarginUnfrozen).toContain(station.id);
      expect(await lineStatus()).toBe('active');
      const drawn = await stations.drawFloat({
        stationId: station.id, ownerUserId: unfreezeOwnerId, amountMinor: 100,
        currencyCode: 'EUR', idempotencyKey: `${tag}-unfreeze-draw`,
      });
      expect(drawn.transaction.kind).toBe('float_draw');
      // Freeze again, restore the rate out of band of the checker
      // (direct row update), then the admin path reopens it.
      await stations.setFxRate({
        baseCurrency: 'EUR', quoteCurrency: 'CAD', rateMicros: 2000000, spreadBps: 0, adminUserId: adminId,
      });
      expect(await lineStatus()).toBe('frozen');
      await pool.query(
        `UPDATE credit_station_fx_rates SET rate_micros=1000000
          WHERE base_currency='EUR' AND quote_currency='CAD'`);
      const manual = await stations.unfreezeFloatLines({ stationId: station.id, adminUserId: adminId });
      expect(manual.unfrozen.map((l) => l.id)).toContain(line.id);
      expect(await lineStatus()).toBe('active');
      const flags = await pool.query(
        `SELECT reason_code FROM credit_station_aml_flags
          WHERE station_id=$1 AND reason_code IN ('float_margin_restored','float_lines_unfrozen_by_admin')`,
        [station.id]);
      expect(flags.rows.map((f) => f.reason_code).sort())
        .toEqual(['float_lines_unfrozen_by_admin', 'float_margin_restored']);
    } finally {
      await stations.setFxRate({
        baseCurrency: 'EUR', quoteCurrency: 'CAD', rateMicros: 1100000, spreadBps: 0, adminUserId: adminId,
      }).catch(() => {});
    }
  });

  test('fix3: duplicate frozen lines unfreeze one, close superseded, no deadlock', async () => {
    const rows = await pool.query(
      `INSERT INTO users (email, password_hash, first_name, last_name, role)
       VALUES ($1,'x','DupFreeze','Test','customer') RETURNING id`,
      [`${tag}-dupfreeze-owner@example.invalid`]);
    const dupOwnerId = rows.rows[0].id;
    const station = await activeStation(dupOwnerId, 'DupFreeze');
    await seedWallet(dupOwnerId, 50000, 'CAD', 'seed-dupfreeze');
    await stations.adminVerifyStation({
      stationId: station.id, adminUserId: adminId, bondMinor: 10000, bondCurrency: 'CAD', tier: 'station',
    });
    const line = await stations.floatLine({
      stationId: station.id, currencyCode: 'CAD', limitMinor: 4000, adminUserId: adminId,
    });
    // Two extra frozen undrawn lines in the same currency (freeze,
    // re-grant, freeze again history): bulk unfreeze used to abort
    // on the one-active unique index and strand every path.
    await pool.query(
      `UPDATE credit_station_float_lines SET status='frozen' WHERE id=$1`, [line.id]);
    const extra = await pool.query(
      `INSERT INTO credit_station_float_lines (station_id, currency_code, limit_minor, status)
       VALUES ($1,'CAD',3000,'frozen'), ($1,'CAD',2000,'frozen') RETURNING id`,
      [station.id]);
    const manual = await stations.unfreezeFloatLines({ stationId: station.id, adminUserId: adminId });
    expect(manual.unfrozen).toHaveLength(1);
    expect(manual.unfrozen[0].id).toBe(line.id);
    expect(manual.closedSuperseded.sort()).toEqual(extra.rows.map((r) => r.id).sort());
    const statuses = await pool.query(
      `SELECT status, COUNT(*)::int AS n FROM credit_station_float_lines
        WHERE station_id=$1 GROUP BY status`, [station.id]);
    expect(Object.fromEntries(statuses.rows.map((r) => [r.status, r.n])))
      .toEqual({ active: 1, closed: 2 });
    // New line beside a drawn frozen line refuses; undrawn frozen
    // is superseded by the new grant instead of deadlocking.
    await pool.query(
      `UPDATE credit_station_float_lines SET status='frozen', drawn_minor=100 WHERE id=$1`, [line.id]);
    await expect(stations.floatLine({
      stationId: station.id, currencyCode: 'CAD', limitMinor: 1000, adminUserId: adminId,
    })).rejects.toMatchObject({ code: 'station_float_line_frozen_drawn' });
    await pool.query(
      `UPDATE credit_station_float_lines SET drawn_minor=0 WHERE id=$1`, [line.id]);
    const replacement = await stations.floatLine({
      stationId: station.id, currencyCode: 'CAD', limitMinor: 5000, adminUserId: adminId,
    });
    expect(replacement.status).toBe('active');
    const old = await pool.query(
      'SELECT status FROM credit_station_float_lines WHERE id=$1', [line.id]);
    expect(old.rows[0].status).toBe('closed');
  });


  test('fix4: drawn frozen duplicate beside active unfreezes clean, exposure deduped', async () => {
    const rows = await pool.query(
      `INSERT INTO users (email, password_hash, first_name, last_name, role)
       VALUES ($1,'x','DrawnDup','Test','customer') RETURNING id`,
      [`${tag}-drawndup-owner@example.invalid`]);
    const dupOwnerId = rows.rows[0].id;
    const station = await activeStation(dupOwnerId, 'DrawnDup');
    await seedWallet(dupOwnerId, 50000, 'CAD', 'seed-drawndup');
    // Bond 5000: active limit 4000 + frozen drawn duplicate
    // 3000/100. Summed limits read 7000 and deadlocked everything;
    // effective exposure is 4000 + 100 drawn = 4100.
    await stations.adminVerifyStation({
      stationId: station.id, adminUserId: adminId, bondMinor: 5000, bondCurrency: 'CAD', tier: 'station',
    });
    const line = await stations.floatLine({
      stationId: station.id, currencyCode: 'CAD', limitMinor: 4000, adminUserId: adminId,
    });
    const dup = await pool.query(
      `INSERT INTO credit_station_float_lines
         (station_id, currency_code, limit_minor, drawn_minor, status, frozen_reason)
       VALUES ($1,'CAD',3000,100,'frozen','legacy') RETURNING id`, [station.id]);
    // Admin unfreeze resolves (pre-fix: unique-index 23505 abort),
    // duplicate stays frozen and is reported.
    const manual = await stations.unfreezeFloatLines({ stationId: station.id, adminUserId: adminId });
    expect(manual.unfrozen).toHaveLength(0);
    expect(manual.stillFrozen.map((r) => r.id)).toContain(dup.rows[0].id);
    // Draw on the active line is not blocked by deduped exposure.
    const drawn = await stations.drawFloat({
      stationId: station.id, ownerUserId: dupOwnerId, amountMinor: 500,
      currencyCode: 'CAD', idempotencyKey: `${tag}-drawndup-draw`,
    });
    expect(drawn.transaction).toBeTruthy();
    // Debt is never deduped away: duplicate drawn in full makes
    // effective exposure 4000 + 3000 = 7000 > bond, draw blocks.
    await pool.query(
      `UPDATE credit_station_float_lines SET drawn_minor=3000 WHERE id=$1`, [dup.rows[0].id]);
    await expect(stations.drawFloat({
      stationId: station.id, ownerUserId: dupOwnerId, amountMinor: 100,
      currencyCode: 'CAD', idempotencyKey: `${tag}-drawndup-draw-2`,
    })).rejects.toMatchObject({ code: 'station_float_exceeds_bond' });
    expect(line.id).toBeTruthy();
  });

  test('fix4: forfeit relabels margin-frozen lines, fresh bond cannot auto-reopen', async () => {
    const rows = await pool.query(
      `INSERT INTO users (email, password_hash, first_name, last_name, role)
       VALUES ($1,'x','ForfeitRelabel','Test','customer') RETURNING id`,
      [`${tag}-forfeitrelabel-owner@example.invalid`]);
    const relabelOwnerId = rows.rows[0].id;
    const station = await activeStation(relabelOwnerId, 'ForfeitRelabel');
    await seedWallet(relabelOwnerId, 50000, 'CAD', 'seed-forfeitrelabel');
    await stations.adminVerifyStation({
      stationId: station.id, adminUserId: adminId, bondMinor: 10000, bondCurrency: 'CAD', tier: 'station',
    });
    const line = await stations.floatLine({
      stationId: station.id, currencyCode: 'CAD', limitMinor: 4000, adminUserId: adminId,
    });
    await pool.query(
      `UPDATE credit_station_float_lines SET status='frozen', frozen_reason='margin' WHERE id=$1`,
      [line.id]);
    await stations.forfeitBond({ stationId: station.id, adminUserId: adminId, reason: 'proven loss' });
    const after = await pool.query(
      'SELECT status, frozen_reason FROM credit_station_float_lines WHERE id=$1', [line.id]);
    expect(after.rows[0]).toMatchObject({ status: 'frozen', frozen_reason: 'forfeit' });
    // Fresh bond covering the limit must not auto-reopen a forfeit
    // freeze; explicit admin unfreeze is the only path.
    await stations.adminVerifyStation({
      stationId: station.id, adminUserId: adminId, bondMinor: 10000, bondCurrency: 'CAD', tier: 'station',
    });
    const still = await pool.query(
      'SELECT status FROM credit_station_float_lines WHERE id=$1', [line.id]);
    expect(still.rows[0].status).toBe('frozen');
    const manual = await stations.unfreezeFloatLines({ stationId: station.id, adminUserId: adminId });
    expect(manual.unfrozen.map((r) => r.id)).toContain(line.id);
  });

  test('fix4: held volume bonus pays after later period, reservation prevents double-pay', async () => {
    const rows = await pool.query(
      `INSERT INTO users (email, password_hash, first_name, last_name, role)
       VALUES ($1,'x','HeldVolume','Test','customer') RETURNING id`,
      [`${tag}-heldvolume-owner@example.invalid`]);
    const heldOwnerId = rows.rows[0].id;
    const stationA = await activeStation(heldOwnerId, 'HeldVolumeA');
    const stationB = await activeStation(heldOwnerId, 'HeldVolumeB');
    const monthKey = (back) => {
      const d = new Date();
      d.setUTCDate(1);
      d.setUTCMonth(d.getUTCMonth() - back);
      return d.toISOString().slice(0, 7);
    };
    const insertTx = async (stationId, period, amount, key) => pool.query(
      `INSERT INTO credit_station_transactions
         (station_id, kind, amount_minor, currency_code, status, idempotency_key, created_at)
       VALUES ($1,'cash_in',$2,'CAD','completed',$3,$4)`,
      [stationId, amount, `${tag}-${key}`, `${period}-15T12:00:00Z`]);
    await insertTx(stationA.id, monthKey(3), 100000, 'held-in-a');
    await insertTx(stationB.id, monthKey(1), 100000, 'held-in-b');
    await cashback.setConfig({ key: 'station_volume_bonus_monthly_cap_minor', value: null, actorUserId: adminId });
    await stations.suspendStation({ stationId: stationA.id, reason: 'fix4 test' });
    const heldRun = await stations.runVolumeBonuses({ periodMonth: monthKey(3) });
    expect(heldRun.paid.filter((b) => b.station_id === stationA.id)).toHaveLength(0);
    expect(heldRun.errors).toContainEqual(expect.objectContaining({
      stationId: stationA.id, code: 'station_volume_held_suspended',
    }));
    const heldRow = await pool.query(
      `SELECT status, volume_minor, bonus_minor FROM credit_station_volume_bonuses
        WHERE station_id=$1`, [stationA.id]);
    expect(heldRow.rows[0].status).toBe('held');
    expect(Number(heldRow.rows[0].bonus_minor)).toBe(500);
    // Later period pays the sibling only on its own volume: the
    // held reservation consumed station A's cumulative eligibility.
    const later = await stations.runVolumeBonuses({ periodMonth: monthKey(1) });
    const mineLater = later.paid.filter((b) => b.station_id === stationB.id);
    expect(mineLater).toHaveLength(1);
    expect(Number(mineLater[0].bonus_minor)).toBe(500);
    // Hold clears; the earlier held period pays its snapshot even
    // though a later period already paid (pre-fix: out-of-order
    // forever, earned bonus forfeited).
    await pool.query(`UPDATE credit_stations SET status='active' WHERE id=$1`, [stationA.id]);
    const walletBefore = await walletBalance(heldOwnerId, 'CAD');
    const rerun = await stations.runVolumeBonuses({ periodMonth: monthKey(3) });
    const mineHeld = rerun.paid.filter((b) => b.station_id === stationA.id);
    expect(mineHeld).toHaveLength(1);
    expect(Number(mineHeld[0].bonus_minor)).toBe(500);
    expect(mineHeld[0].status).toBe('paid');
    expect(await walletBalance(heldOwnerId, 'CAD')).toBe(walletBefore + 500);
    const replay = await stations.runVolumeBonuses({ periodMonth: monthKey(3) });
    expect(replay.paid.filter((b) => b.station_id === stationA.id)).toHaveLength(0);
    expect(await walletBalance(heldOwnerId, 'CAD')).toBe(walletBefore + 500);
  });

  test('fix5: held volume revalidates reversal both timings, full shrink voids and frees', async () => {
    const mkOwner = async (name) => (await pool.query(
      `INSERT INTO users (email, password_hash, first_name, last_name, role)
       VALUES ($1,'x',$2,'Test','customer') RETURNING id`,
      [`${tag}-${name}@example.invalid`, name])).rows[0].id;
    const monthKey = (back) => {
      const d = new Date();
      d.setUTCDate(1);
      d.setUTCMonth(d.getUTCMonth() - back);
      return d.toISOString().slice(0, 7);
    };
    const insertTx = async (stationId, period, amount, key, status = 'completed') => (await pool.query(
      `INSERT INTO credit_station_transactions
         (station_id, kind, amount_minor, currency_code, status, idempotency_key, created_at)
       VALUES ($1,'cash_in',$2,'CAD',$3,$4,$5) RETURNING id`,
      [stationId, amount, status, `${tag}-${key}`, `${period}-15T12:00:00Z`])).rows[0].id;
    await cashback.setConfig({ key: 'station_volume_bonus_monthly_cap_minor', value: null, actorUserId: adminId });

    // Timing 1: reversal before held creation nets out; no held row.
    const owner1 = await mkOwner('fix5vol1');
    const station1 = await activeStation(owner1, 'Fix5VolBefore');
    await insertTx(station1.id, monthKey(3), 100000, 'fix5-before', 'reversed');
    await stations.suspendStation({ stationId: station1.id, reason: 'fix5 test' });
    await stations.runVolumeBonuses({ periodMonth: monthKey(3) });
    const rows1 = await pool.query(
      'SELECT status FROM credit_station_volume_bonuses WHERE station_id=$1', [station1.id]);
    expect(rows1.rows).toHaveLength(0);

    // Timing 2 partial: reversal after held creation shrinks the
    // snapshot; only surviving volume pays.
    const owner2 = await mkOwner('fix5vol2');
    const station2 = await activeStation(owner2, 'Fix5VolPartial');
    await insertTx(station2.id, monthKey(3), 100000, 'fix5-partial-a');
    const tx2 = await insertTx(station2.id, monthKey(3), 100000, 'fix5-partial-b');
    await stations.suspendStation({ stationId: station2.id, reason: 'fix5 test' });
    await stations.runVolumeBonuses({ periodMonth: monthKey(3) });
    let held = await pool.query(
      'SELECT status, volume_minor, bonus_minor FROM credit_station_volume_bonuses WHERE station_id=$1',
      [station2.id]);
    expect(held.rows[0].status).toBe('held');
    expect(Number(held.rows[0].bonus_minor)).toBe(1000);
    await pool.query("UPDATE credit_station_transactions SET status='reversed' WHERE id=$1", [tx2]);
    await pool.query("UPDATE credit_stations SET status='active' WHERE id=$1", [station2.id]);
    const wallet2 = await walletBalance(owner2, 'CAD');
    const rerun2 = await stations.runVolumeBonuses({ periodMonth: monthKey(3) });
    const paid2 = rerun2.paid.filter((b) => b.station_id === station2.id);
    expect(paid2).toHaveLength(1);
    expect(Number(paid2[0].volume_minor)).toBe(100000);
    expect(Number(paid2[0].bonus_minor)).toBe(500);
    expect(await walletBalance(owner2, 'CAD')).toBe(wallet2 + 500);

    // Timing 2 full: held-only group (no period rows left) voids,
    // frees eligibility, and a later period pays its own volume.
    const owner3 = await mkOwner('fix5vol3');
    const station3 = await activeStation(owner3, 'Fix5VolFull');
    const tx3 = await insertTx(station3.id, monthKey(3), 100000, 'fix5-full');
    await stations.suspendStation({ stationId: station3.id, reason: 'fix5 test' });
    await stations.runVolumeBonuses({ periodMonth: monthKey(3) });
    held = await pool.query(
      'SELECT status FROM credit_station_volume_bonuses WHERE station_id=$1', [station3.id]);
    expect(held.rows[0].status).toBe('held');
    await pool.query("UPDATE credit_station_transactions SET status='reversed' WHERE id=$1", [tx3]);
    await pool.query("UPDATE credit_stations SET status='active' WHERE id=$1", [station3.id]);
    const wallet3 = await walletBalance(owner3, 'CAD');
    const rerun3 = await stations.runVolumeBonuses({ periodMonth: monthKey(3) });
    expect(rerun3.paid.filter((b) => b.station_id === station3.id)).toHaveLength(0);
    expect(rerun3.errors).toContainEqual(expect.objectContaining({
      stationId: station3.id, code: 'station_volume_held_void_shrunk',
    }));
    held = await pool.query(
      'SELECT status, held_reason FROM credit_station_volume_bonuses WHERE station_id=$1',
      [station3.id]);
    expect(held.rows[0]).toMatchObject({
      status: 'void', held_reason: 'station_volume_held_void_shrunk',
    });
    expect(await walletBalance(owner3, 'CAD')).toBe(wallet3);
    await insertTx(station3.id, monthKey(1), 100000, 'fix5-later');
    const later = await stations.runVolumeBonuses({ periodMonth: monthKey(1) });
    const paidLater = later.paid.filter((b) => b.station_id === station3.id);
    expect(paidLater).toHaveLength(1);
    expect(Number(paidLater[0].bonus_minor)).toBe(500);
  });

  test('fix5: exhausted sibling does not skip held station sorted after it', async () => {
    const owner = (await pool.query(
      `INSERT INTO users (email, password_hash, first_name, last_name, role)
       VALUES ($1,'x','Fix5Break','Test','customer') RETURNING id`,
      [`${tag}-fix5break@example.invalid`])).rows[0].id;
    const d = new Date(); d.setUTCDate(1); d.setUTCMonth(d.getUTCMonth() - 2);
    const period = d.toISOString().slice(0, 7);
    const prefix = Math.floor(Math.random() * 0xffffffff).toString(16).padStart(8, '0');
    const siblingId = `${prefix}-0000-4000-8000-00000000f501`;
    const heldId = `${prefix}-0000-4000-8000-00000000f502`;
    for (const [id, name, status] of [
      [siblingId, 'Fix5Sibling', 'active'], [heldId, 'Fix5Held', 'suspended'],
    ]) {
      await pool.query(
        `INSERT INTO credit_stations (id, owner_user_id, name, country_code, status, tier, bond_currency)
         VALUES ($1,$2,$3,'US',$4,'starter','CAD')`,
        [id, owner, `${tag} ${name}`, status]);
    }
    const insertTx = (stationId, key) => pool.query(
      `INSERT INTO credit_station_transactions
         (station_id, kind, amount_minor, currency_code, status, idempotency_key, created_at)
       VALUES ($1,'cash_in',100000,'CAD','completed',$2,$3)`,
      [stationId, `${tag}-${key}`, `${period}-15T12:00:00Z`]);
    await cashback.setConfig({ key: 'station_volume_bonus_monthly_cap_minor', value: 500, actorUserId: adminId });
    try {
      await insertTx(heldId, 'fix5-break-held');
      await stations.runVolumeBonuses({ periodMonth: period });
      const held = await pool.query(
        'SELECT status, bonus_minor FROM credit_station_volume_bonuses WHERE station_id=$1', [heldId]);
      expect(held.rows[0].status).toBe('held');
      // Sibling volume arrives after the held reservation consumed
      // the whole monthly cap; capRoom is 0 on rerun.
      await insertTx(siblingId, 'fix5-break-sibling');
      await pool.query("UPDATE credit_stations SET status='active' WHERE id=$1", [heldId]);
      const rerun = await stations.runVolumeBonuses({ periodMonth: period });
      const paidHeld = rerun.paid.filter((b) => b.station_id === heldId);
      expect(paidHeld).toHaveLength(1);
      expect(Number(paidHeld[0].bonus_minor)).toBe(500);

      // Void variant: held reservation consumed the cap, then its
      // volume reversed. Held-first ordering frees the reservation
      // before the lower-sorted rowless sibling is judged, so the
      // sibling pays in the same run instead of stranding.
      const owner2 = (await pool.query(
        `INSERT INTO users (email, password_hash, first_name, last_name, role)
         VALUES ($1,'x','Fix5VoidSibling','Test','customer') RETURNING id`,
        [`${tag}-fix5voidsibling@example.invalid`])).rows[0].id;
      const prefix2 = Math.floor(Math.random() * 0xffffffff).toString(16).padStart(8, '0');
      const sibling2Id = `${prefix2}-0000-4000-8000-00000000f501`;
      const held2Id = `${prefix2}-0000-4000-8000-00000000f502`;
      for (const [id, name, status] of [
        [sibling2Id, 'Fix5VoidSibling', 'active'], [held2Id, 'Fix5VoidHeld', 'suspended'],
      ]) {
        await pool.query(
          `INSERT INTO credit_stations (id, owner_user_id, name, country_code, status, tier, bond_currency)
           VALUES ($1,$2,$3,'US',$4,'starter','CAD')`,
          [id, owner2, `${tag} ${name}`, status]);
      }
      const heldTx = (await pool.query(
        `INSERT INTO credit_station_transactions
           (station_id, kind, amount_minor, currency_code, status, idempotency_key, created_at)
         VALUES ($1,'cash_in',100000,'CAD','completed',$2,$3) RETURNING id`,
        [held2Id, `${tag}-fix5-void-held`, `${period}-15T12:00:00Z`])).rows[0].id;
      await stations.runVolumeBonuses({ periodMonth: period });
      await pool.query(
        `INSERT INTO credit_station_transactions
           (station_id, kind, amount_minor, currency_code, status, idempotency_key, created_at)
         VALUES ($1,'cash_in',100000,'CAD','completed',$2,$3)`,
        [sibling2Id, `${tag}-fix5-void-sibling`, `${period}-15T12:00:00Z`]);
      await pool.query("UPDATE credit_station_transactions SET status='reversed' WHERE id=$1", [heldTx]);
      await pool.query("UPDATE credit_stations SET status='active' WHERE id=$1", [held2Id]);
      const rerun2 = await stations.runVolumeBonuses({ periodMonth: period });
      expect(rerun2.errors).toContainEqual(expect.objectContaining({
        stationId: held2Id, code: 'station_volume_held_void_shrunk',
      }));
      const paidSibling = rerun2.paid.filter((b) => b.station_id === sibling2Id);
      expect(paidSibling).toHaveLength(1);
      expect(Number(paidSibling[0].bonus_minor)).toBe(500);
    } finally {
      await cashback.setConfig({ key: 'station_volume_bonus_monthly_cap_minor', value: null, actorUserId: adminId });
    }
  });

  test('fix5 MED: forfeit undrawn foreign limit does not deadlock draw, unfreeze still counts it', async () => {
    const owner = (await pool.query(
      `INSERT INTO users (email, password_hash, first_name, last_name, role)
       VALUES ($1,'x','Fix5Exposure','Test','customer') RETURNING id`,
      [`${tag}-fix5exposure@example.invalid`])).rows[0].id;
    const station = await activeStation(owner, 'Fix5Exposure');
    await seedWallet(owner, 50000, 'CAD', 'seed-fix5exposure');
    await stations.adminVerifyStation({
      stationId: station.id, adminUserId: adminId, bondMinor: 10000, bondCurrency: 'CAD', tier: 'station',
    });
    await stations.floatLine({
      stationId: station.id, currencyCode: 'CAD', limitMinor: 4000, adminUserId: adminId,
    });
    await pool.query(
      `INSERT INTO credit_station_float_lines
         (station_id, currency_code, limit_minor, drawn_minor, status, frozen_reason)
       VALUES ($1,'EUR',100000,0,'frozen','forfeit')`, [station.id]);
    await pool.query(`DELETE FROM credit_station_fx_rates WHERE base_currency='EUR' AND quote_currency='CAD'`);
    // Zero drawn/effective EUR exposure needs no FX rate and the
    // forfeit undrawn limit does not block the CAD draw.
    const drawn = await stations.drawFloat({
      stationId: station.id, ownerUserId: owner, amountMinor: 1000,
      currencyCode: 'CAD', idempotencyKey: `${tag}-fix5-draw`,
    });
    expect(drawn.transaction.kind).toBe('float_draw');
    // Manual unfreeze is the path that would reopen the forfeit
    // line, so it still counts its full limit.
    await stations.setFxRate({
      baseCurrency: 'EUR', quoteCurrency: 'CAD', rateMicros: 1100000, spreadBps: 0, adminUserId: adminId,
    });
    await expect(stations.unfreezeFloatLines({ stationId: station.id, adminUserId: adminId }))
      .rejects.toMatchObject({ code: 'station_float_exceeds_bond' });
  });
});
