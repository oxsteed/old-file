'use strict';
// Fix10 slice B (MED2 station key planting): user-supplied station
// idempotency keys were stored raw in the globally unique
// credit_station_transactions.idempotency_key column, shared across
// stations, kinds and owners and with internal system keys
// (station-session:<id>, reversal:<id>,
// volume-bonus:<stationId>:<period>:<currency>). An attacker station
// owner could plant a predictable/common key (or the fully
// predictable volume-bonus key for a victim station, whose id is
// public via the finder) with a 1-minor wholesale buy and block the
// victim operation with a 409 / unique violation forever. Keys must
// be scoped by station+kind (hashed), journal keys likewise, legacy
// raw rows must still replay for their own station/kind, and a
// non-owner must never receive another station's replay.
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
// Diaspora top-up rides the customer-transfer path, whose kill switch
// defaults off and is read at service module load.
process.env.OXSTEED_CREDIT_ALLOW_CUSTOMER_TRANSFERS = 'true';

describeDb('credit wiring fix10 B station key planting', () => {
  jest.setTimeout(60000);
  let pool; let cashback; let stations; let credit;
  let attackerId; let victimId; let customerId; let masterOwnerId; let subOwnerId; let adminId;
  let priorRail;
  const tag = `f10b${Date.now()}`;

  const walletBalance = async (uid, cur) => {
    const { rows } = await pool.query(
      `SELECT balance_cents FROM oxsteed_credit_accounts
        WHERE account_type='customer_wallet' AND customer_id=$1 AND currency_code=$2`, [uid, cur]);
    return rows[0] ? Number(rows[0].balance_cents) : 0;
  };
  const inventory = async (stationId, cur) => {
    const { rows } = await pool.query(
      'SELECT balance_minor FROM credit_station_inventory WHERE station_id=$1 AND currency_code=$2',
      [stationId, cur]);
    return rows[0] ? Number(rows[0].balance_minor) : 0;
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
    attackerId = await mk('attacker');
    victimId = await mk('victim');
    customerId = await mk('customer');
    masterOwnerId = await mk('master');
    subOwnerId = await mk('sub');
    adminId = await mk('admin', 'admin');
    process.env.OXSTEED_CREDIT_SERVICE_ADMIN_ID = adminId;
    await seedWallet(attackerId, 200000, 'NZD', 'seed-attacker');
    await seedWallet(victimId, 200000, 'NZD', 'seed-victim');
    await seedWallet(masterOwnerId, 200000, 'NZD', 'seed-master');
    await seedWallet(subOwnerId, 200000, 'NZD', 'seed-sub');
  });

  afterAll(async () => {
    if (priorRail !== null) {
      await pool.query(`UPDATE feature_flags SET is_enabled=$1 WHERE key='oxsteed_credit_enabled'`, [priorRail]).catch(() => {});
    }
  });

  test('same raw key across stations and kinds executes independently; replay and conflict stay scoped', async () => {
    const attackerStation = await activeStation(attackerId, 'Attacker');
    const victimStation = await activeStation(victimId, 'Victim');
    // A deterministic key an API/POS client might plausibly reuse
    // (date + sequence). No entropy is required by the API.
    const key = `${tag}-2026-12-16-001`;
    await stations.buyInventory({
      stationId: attackerStation.id, ownerUserId: attackerId, amountMinor: 10000,
      currencyCode: 'NZD', idempotencyKey: key,
    });
    // Pre-fix: 409 station_idempotency_conflict (planted by attacker).
    const victimBuy = await stations.buyInventory({
      stationId: victimStation.id, ownerUserId: victimId, amountMinor: 10000,
      currencyCode: 'NZD', idempotencyKey: key,
    });
    expect(victimBuy.replay).toBeFalsy();
    expect(await inventory(victimStation.id, 'NZD')).toBe(10000);
    expect(await inventory(attackerStation.id, 'NZD')).toBe(10000);
    // Stored keys are scoped/hashed, never the raw user key.
    expect(victimBuy.transaction.idempotency_key).not.toBe(key);
    expect(victimBuy.transaction.idempotency_key).not.toContain(key);

    // Same station+kind+amount+currency replay: no second movement.
    const victimWallet = await walletBalance(victimId, 'NZD');
    const replay = await stations.buyInventory({
      stationId: victimStation.id, ownerUserId: victimId, amountMinor: 10000,
      currencyCode: 'NZD', idempotencyKey: key,
    });
    expect(replay.replay).toBe(true);
    expect(replay.transaction.id).toBe(victimBuy.transaction.id);
    expect(await inventory(victimStation.id, 'NZD')).toBe(10000);
    expect(await walletBalance(victimId, 'NZD')).toBe(victimWallet);
    // UUID case must not change the scoped key: an uppercase station
    // id retry replays instead of buying twice.
    const upperReplay = await stations.buyInventory({
      stationId: victimStation.id.toUpperCase(), ownerUserId: victimId, amountMinor: 10000,
      currencyCode: 'NZD', idempotencyKey: key,
    });
    expect(upperReplay.replay).toBe(true);
    expect(await inventory(victimStation.id, 'NZD')).toBe(10000);
    // Same station+kind, different amount: conflict, never replay.
    await expect(stations.buyInventory({
      stationId: victimStation.id, ownerUserId: victimId, amountMinor: 5000,
      currencyCode: 'NZD', idempotencyKey: key,
    })).rejects.toMatchObject({ code: 'station_idempotency_conflict' });
    // A non-owner who knows the key gets 403, never the replay row.
    await expect(stations.buyInventory({
      stationId: victimStation.id, ownerUserId: attackerId, amountMinor: 10000,
      currencyCode: 'NZD', idempotencyKey: key,
    })).rejects.toMatchObject({ code: 'station_forbidden' });

    // Cross-kind on the same station with the same raw key: draw and
    // repay are independent namespaces from wholesale_buy.
    await stations.adminVerifyStation({
      stationId: victimStation.id, adminUserId: adminId, bondMinor: 50000,
      bondCurrency: 'NZD', tier: 'station',
    });
    await stations.floatLine({
      stationId: victimStation.id, currencyCode: 'NZD', limitMinor: 40000, adminUserId: adminId,
    });
    const drawn = await stations.drawFloat({
      stationId: victimStation.id, ownerUserId: victimId, amountMinor: 5000,
      currencyCode: 'NZD', idempotencyKey: key,
    });
    expect(drawn.replay).toBeFalsy();
    expect(await inventory(victimStation.id, 'NZD')).toBe(15000);
    const repaid = await stations.repayFloat({
      stationId: victimStation.id, ownerUserId: victimId, amountMinor: 5000,
      currencyCode: 'NZD', idempotencyKey: key,
    });
    expect(repaid.replay).toBeFalsy();
    expect(await inventory(victimStation.id, 'NZD')).toBe(10000);
    // Draw replay under its own kind still replays.
    const drawReplay = await stations.drawFloat({
      stationId: victimStation.id, ownerUserId: victimId, amountMinor: 5000,
      currencyCode: 'NZD', idempotencyKey: key,
    });
    expect(drawReplay.replay).toBe(true);
    expect(await inventory(victimStation.id, 'NZD')).toBe(10000);
  });

  test('master wholesale is not blocked by a planted key from another station or kind', async () => {
    const attackerStation = await activeStation(attackerId, 'AttackerMasterPlant');
    const master = await activeStation(masterOwnerId, 'Master');
    await stations.adminVerifyStation({
      stationId: master.id, adminUserId: adminId, bondMinor: 50000,
      bondCurrency: 'NZD', tier: 'master',
    });
    await stations.buyInventory({
      stationId: master.id, ownerUserId: masterOwnerId, amountMinor: 50000,
      currencyCode: 'NZD', idempotencyKey: `${tag}-master-inv`,
    });
    const sub = await activeStation(subOwnerId, 'Sub', { masterStationId: master.id });
    await stations.masterConsent({
      stationId: sub.id, masterOwnerUserId: masterOwnerId, approve: true,
    });
    const key = `${tag}-mw-daily-001`;
    await stations.buyInventory({
      stationId: attackerStation.id, ownerUserId: attackerId, amountMinor: 1000,
      currencyCode: 'NZD', idempotencyKey: key,
    });
    // Same raw key, same sub station, wholesale_buy kind first.
    await stations.buyInventory({
      stationId: sub.id, ownerUserId: subOwnerId, amountMinor: 1000,
      currencyCode: 'NZD', idempotencyKey: key,
    });
    const bought = await stations.masterWholesale({
      stationId: sub.id, ownerUserId: subOwnerId, amountMinor: 20000,
      currencyCode: 'NZD', idempotencyKey: key,
    });
    expect(bought.replay).toBeFalsy();
    expect(await inventory(sub.id, 'NZD')).toBe(21000);
    const replay = await stations.masterWholesale({
      stationId: sub.id, ownerUserId: subOwnerId, amountMinor: 20000,
      currencyCode: 'NZD', idempotencyKey: key,
    });
    expect(replay.replay).toBe(true);
    expect(await inventory(sub.id, 'NZD')).toBe(21000);
  });

  test('planted internal keys cannot block volume bonus, session confirm, or reversal', async () => {
    const attackerStation = await activeStation(attackerId, 'AttackerInternalPlant');
    const victimStation = await activeStation(victimId, 'VictimInternal');
    await stations.buyInventory({
      stationId: victimStation.id, ownerUserId: victimId, amountMinor: 50000,
      currencyCode: 'NZD', idempotencyKey: `${tag}-victim-internal-inv`,
    });

    // Volume bonus: station id is public (finder), period and
    // currency are predictable, so the legacy internal transaction
    // key volume-bonus:<station>:<period>:<currency> was plantable
    // with a 1-minor buy and permanently broke the bonus run for
    // that station/period/currency (unique violation after the
    // journal leg, whole transaction rolled back, every retry).
    const prev = new Date();
    prev.setUTCDate(1);
    prev.setUTCMonth(prev.getUTCMonth() - 1);
    const period = prev.toISOString().slice(0, 7);
    const periodKey = `${period}-01`;
    await stations.buyInventory({
      stationId: attackerStation.id, ownerUserId: attackerId, amountMinor: 1,
      currencyCode: 'NZD',
      idempotencyKey: `volume-bonus:${victimStation.id}:${periodKey}:NZD`,
    });
    await pool.query(
      `INSERT INTO credit_station_transactions
         (station_id, kind, amount_minor, currency_code, status, idempotency_key, created_at)
       VALUES ($1,'cash_in',20000,'NZD','completed',$2,$3)`,
      [victimStation.id, `${tag}-vol-genuine`, `${period}-15T12:00:00Z`]);
    const victimWalletBefore = await walletBalance(victimId, 'NZD');
    await stations.runVolumeBonuses({ periodMonth: period });
    const bonus = (await pool.query(
      `SELECT * FROM credit_station_volume_bonuses
        WHERE station_id=$1 AND period_month=$2::date AND currency_code='NZD'`,
      [victimStation.id, periodKey])).rows[0];
    expect(bonus).toBeTruthy();
    expect(bonus.status).toBe('paid');
    expect(Number(bonus.bonus_minor)).toBe(100); // 50bps of 20000
    expect(await walletBalance(victimId, 'NZD')).toBe(victimWalletBefore + 100);

    // Session confirm + reversal internal keys, even if the attacker
    // somehow learns the UUIDs, live in a namespace user keys cannot
    // spell.
    await stations.setPin({ userId: customerId, pin: '1234' });
    const session = await stations.createSession({
      stationId: victimStation.id, ownerUserId: victimId, kind: 'cash_in',
      amountMinor: 5000, currencyCode: 'NZD',
    });
    await stations.buyInventory({
      stationId: attackerStation.id, ownerUserId: attackerId, amountMinor: 1,
      currencyCode: 'NZD', idempotencyKey: `station-session:${session.sessionId}`,
    });
    const custBefore = await walletBalance(customerId, 'NZD');
    const done = await stations.confirmSession({
      token: session.token, consentToken: session.consentToken, agentCode: session.agentCode,
      customerUserId: customerId, pin: '1234',
    });
    expect(await walletBalance(customerId, 'NZD')).toBe(custBefore + 5000);
    await stations.buyInventory({
      stationId: attackerStation.id, ownerUserId: attackerId, amountMinor: 1,
      currencyCode: 'NZD', idempotencyKey: `reversal:${done.transaction.id}`,
    });
    const first = await stations.reverseSameDay({
      transactionId: done.transaction.id, actorUserId: customerId,
    });
    expect(first.pendingConfirmation).toBe(true);
    const second = await stations.reverseSameDay({
      transactionId: done.transaction.id, actorUserId: victimId,
    });
    expect(second.reversal.kind).toBe('reversal');
    expect(await walletBalance(customerId, 'NZD')).toBe(custBefore);
  });

  test('legacy raw-key rows replay for their own station/kind and block nobody else', async () => {
    const legacyStation = await activeStation(victimId, 'Legacy');
    const otherStation = await activeStation(attackerId, 'LegacyOther');
    const key = `${tag}-legacy-raw-1`;
    // Simulate a pre-fix completed wholesale buy stored under the raw
    // user key (journal leg already posted back then).
    await pool.query(
      `INSERT INTO credit_station_transactions
         (station_id, kind, amount_minor, fee_minor, currency_code, status, idempotency_key, metadata)
       VALUES ($1,'wholesale_buy',7000,210,'NZD','completed',$2,'{}'::jsonb)`,
      [legacyStation.id, key]);
    const walletBefore = await walletBalance(victimId, 'NZD');
    const replay = await stations.buyInventory({
      stationId: legacyStation.id, ownerUserId: victimId, amountMinor: 7000,
      currencyCode: 'NZD', idempotencyKey: key,
    });
    expect(replay.replay).toBe(true);
    expect(await walletBalance(victimId, 'NZD')).toBe(walletBefore);
    expect(await inventory(legacyStation.id, 'NZD')).toBe(0);
    // Same legacy key, same station/kind, different amount: conflict.
    await expect(stations.buyInventory({
      stationId: legacyStation.id, ownerUserId: victimId, amountMinor: 6000,
      currencyCode: 'NZD', idempotencyKey: key,
    })).rejects.toMatchObject({ code: 'station_idempotency_conflict' });
    // Another station using the same raw key executes normally; the
    // legacy row (or a planted one) does not block it.
    const other = await stations.buyInventory({
      stationId: otherStation.id, ownerUserId: attackerId, amountMinor: 7000,
      currencyCode: 'NZD', idempotencyKey: key,
    });
    expect(other.replay).toBeFalsy();
    expect(await inventory(otherStation.id, 'NZD')).toBe(7000);
    // And the legacy replay still resolves afterwards.
    const replayAgain = await stations.buyInventory({
      stationId: legacyStation.id, ownerUserId: victimId, amountMinor: 7000,
      currencyCode: 'NZD', idempotencyKey: key,
    });
    expect(replayAgain.replay).toBe(true);
  });

  test('diaspora top-up keys are scoped by sender', async () => {
    // Customer transfers screen both parties; manual_review hits
    // everyone, so seed fresh clear screenings like other suites.
    for (const subject of [attackerId, victimId, customerId]) {
      await pool.query(
        `INSERT INTO oxsteed_credit_sanctions_screenings (subject_type, subject_id, provider, result, payload_hash)
         VALUES ('customer', $1, 'manual_review', 'clear', $2)`,
        [subject, `${tag}-${subject}`]);
    }
    const key = `${tag}-diaspora-daily-001`;
    const first = await stations.diasporaTopup({
      senderUserId: attackerId, recipientUserId: customerId, amountMinor: 1000,
      currencyCode: 'NZD', purpose: 'family', idempotencyKey: key,
    });
    expect(first.replay).toBeFalsy();
    const custBefore = await walletBalance(customerId, 'NZD');
    const second = await stations.diasporaTopup({
      senderUserId: victimId, recipientUserId: customerId, amountMinor: 1000,
      currencyCode: 'NZD', purpose: 'family', idempotencyKey: key,
    });
    expect(second.replay).toBeFalsy();
    expect(await walletBalance(customerId, 'NZD')).toBe(custBefore + 1000);
    const replay = await stations.diasporaTopup({
      senderUserId: victimId, recipientUserId: customerId, amountMinor: 1000,
      currencyCode: 'NZD', purpose: 'family', idempotencyKey: key,
    });
    expect(replay.replay).toBe(true);
    expect(await walletBalance(customerId, 'NZD')).toBe(custBefore + 1000);
    await expect(stations.diasporaTopup({
      senderUserId: victimId, recipientUserId: customerId, amountMinor: 2000,
      currencyCode: 'NZD', purpose: 'family', idempotencyKey: key,
    })).rejects.toMatchObject({ code: 'diaspora_idempotency_conflict' });
  });
});
