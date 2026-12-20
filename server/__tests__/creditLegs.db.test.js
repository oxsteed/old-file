'use strict';
// Credit legs DB suite (D-2373..D-2379): claim-code escrow,
// PIN-bound single-use redemption, cancel/expiry return, mystery
// flag. Money fails closed; inventory and wallet are the proof.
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

describeDb('credit legs claim codes and mystery (D-2373..D-2379)', () => {
  jest.setTimeout(60000);
  let pool; let cashback; let stations; let legs; let credit;
  let ownerId; let customerId; let adminId; let priorRail;
  const tag = `cl${Date.now()}`;
  const CUR = 'NZD';

  const walletBalance = async (uid) => {
    const { rows } = await pool.query(
      `SELECT balance_cents FROM oxsteed_credit_accounts
        WHERE account_type='customer_wallet' AND customer_id=$1 AND currency_code=$2`, [uid, CUR]);
    return rows[0] ? Number(rows[0].balance_cents) : 0;
  };
  const inventoryBalance = async (stationId) => {
    const { rows } = await pool.query(
      'SELECT balance_minor FROM credit_station_inventory WHERE station_id=$1 AND currency_code=$2',
      [stationId, CUR]);
    return rows[0] ? Number(rows[0].balance_minor) : 0;
  };

  beforeAll(async () => {
    pool = require('../db');
    cashback = require('../services/creditCashbackService');
    stations = require('../services/creditStationsService');
    legs = require('../services/creditLegsService');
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
    // Shared test DB hygiene: a prior wind-down suite can leave an
    // uncleared rail freeze that blocks every money path.
    await pool.query(`UPDATE oxsteed_credit_rail_freezes SET cleared_at = NOW() WHERE cleared_at IS NULL`).catch(() => {});
    const mk = async (name, role = 'customer') => {
      const { rows } = await pool.query(
        `INSERT INTO users (email, password_hash, first_name, last_name, role)
         VALUES ($1,'x',$2,'Test',$3) RETURNING id`,
        [`${tag}-${name}@example.invalid`, name, role]);
      return rows[0].id;
    };
    ownerId = await mk('owner');
    customerId = await mk('customer');
    adminId = await mk('admin', 'admin');
    process.env.OXSTEED_CREDIT_SERVICE_ADMIN_ID = adminId;
    await pool.query(
      'INSERT INTO credit_user_pins (user_id, pin_hash) VALUES ($1,$2) ON CONFLICT (user_id) DO UPDATE SET pin_hash=EXCLUDED.pin_hash, failed_attempts=0, locked_until=NULL',
      [customerId, stations.hashPin('2468')]);
    await pool.query(
      'INSERT INTO credit_user_pins (user_id, pin_hash) VALUES ($1,$2) ON CONFLICT (user_id) DO UPDATE SET pin_hash=EXCLUDED.pin_hash, failed_attempts=0, locked_until=NULL',
      [ownerId, stations.hashPin('1357')]);
  });

  afterAll(async () => {
    if (priorRail !== null) {
      await pool.query(`UPDATE feature_flags SET is_enabled=$1 WHERE key='oxsteed_credit_enabled'`, [priorRail]).catch(() => {});
    }
  });

  test('claim issue escrows inventory, redeem credits wallet once, cancel and expiry return escrow', async () => {
    const registered = await stations.registerStation({
      ownerUserId: ownerId, name: `${tag} Claims`, countryCode: 'US',
    });
    const station = await stations.adminVerifyStation({
      stationId: registered.id, adminUserId: adminId, trainingCompleted: true, identityVerified: true,
    });
    await credit.loadCustomerCredit({
      customerId: ownerId, amountCents: 100000, currencyCode: CUR,
      idempotencyKey: `${tag}-seed-owner`, actorUserId: adminId,
      reason: 'Test seed', referenceType: 'test_seed', referenceId: tag,
    });
    await stations.buyInventory({
      stationId: station.id, ownerUserId: ownerId, amountMinor: 10000,
      currencyCode: CUR, idempotencyKey: `${tag}-buy`,
    });
    expect(await inventoryBalance(station.id)).toBe(10000);

    // Issue escrows exactly the claim amount; replay shows no code.
    const issued = await legs.issueClaimCode({
      stationId: station.id, ownerUserId: ownerId, amountMinor: 2500,
      currencyCode: CUR, idempotencyKey: `${tag}-claim-1`,
    });
    expect(issued.code).toMatch(/^[0-9A-HJKMNP-TV-Z]{4}(-[0-9A-HJKMNP-TV-Z]{4}){3}$/);
    expect(await inventoryBalance(station.id)).toBe(7500);
    const replay = await legs.issueClaimCode({
      stationId: station.id, ownerUserId: ownerId, amountMinor: 2500,
      currencyCode: CUR, idempotencyKey: `${tag}-claim-1`,
    });
    expect(replay).toMatchObject({ replay: true, code: null });
    expect(await inventoryBalance(station.id)).toBe(7500);
    await expect(legs.issueClaimCode({
      stationId: station.id, ownerUserId: ownerId, amountMinor: 8000,
      currencyCode: CUR, idempotencyKey: `${tag}-claim-too-big`,
    })).rejects.toMatchObject({ code: 'station_inventory_insufficient' });

    // Wrong PIN and owner self-redeem move nothing.
    const walletBefore = await walletBalance(customerId);
    await expect(legs.redeemClaimCode({
      code: issued.code, customerUserId: customerId, pin: '0000',
    })).rejects.toMatchObject({ code: 'pin_incorrect' });
    await expect(legs.redeemClaimCode({
      code: issued.code, customerUserId: ownerId, pin: '1357',
    })).rejects.toMatchObject({ code: 'station_self_transaction' });
    expect(await walletBalance(customerId)).toBe(walletBefore);

    // Redeem credits the wallet at par exactly once.
    const redeemed = await legs.redeemClaimCode({
      code: issued.code.toLowerCase(), customerUserId: customerId, pin: '2468',
    });
    expect(redeemed.claim.status).toBe('redeemed');
    expect(await walletBalance(customerId)).toBe(walletBefore + 2500);
    expect(await inventoryBalance(station.id)).toBe(7500);
    await expect(legs.redeemClaimCode({
      code: issued.code, customerUserId: customerId, pin: '2468',
    })).rejects.toMatchObject({ code: 'station_claim_closed' });
    expect(await walletBalance(customerId)).toBe(walletBefore + 2500);

    // Cancel returns escrow; a cancelled code cannot redeem.
    const second = await legs.issueClaimCode({
      stationId: station.id, ownerUserId: ownerId, amountMinor: 1000,
      currencyCode: CUR, idempotencyKey: `${tag}-claim-2`,
    });
    expect(await inventoryBalance(station.id)).toBe(6500);
    const cancelled = await legs.cancelClaimCode({ claimId: second.claim.id, ownerUserId: ownerId });
    expect(cancelled.claim.status).toBe('cancelled');
    expect(await inventoryBalance(station.id)).toBe(7500);
    await expect(legs.redeemClaimCode({
      code: second.code, customerUserId: customerId, pin: '2468',
    })).rejects.toMatchObject({ code: 'station_claim_closed' });

    // Expiry sweep returns escrow exactly once.
    const third = await legs.issueClaimCode({
      stationId: station.id, ownerUserId: ownerId, amountMinor: 500,
      currencyCode: CUR, idempotencyKey: `${tag}-claim-3`,
    });
    expect(await inventoryBalance(station.id)).toBe(7000);
    await pool.query(
      `UPDATE credit_station_claim_codes SET expires_at = NOW() - INTERVAL '1 day' WHERE id=$1`,
      [third.claim.id]);
    const swept = await legs.expireClaimCodes({});
    expect(swept.expired).toBeGreaterThanOrEqual(1);
    expect(await inventoryBalance(station.id)).toBe(7500);
    const again = await legs.expireClaimCodes({});
    expect(again.expired).toBe(0);
    expect(await inventoryBalance(station.id)).toBe(7500);

    // Mystery failure flags for review, station stays active.
    const { check } = await legs.scheduleMysteryCheck({
      stationId: station.id, adminUserId: adminId, kind: 'cash_in',
    });
    const recorded = await legs.recordMysteryCheck({
      checkId: check.id, adminUserId: adminId,
      outcome: {
        parPricingHonored: false, receiptGiven: true,
        pinNotRequested: true, availabilityHonest: true,
      },
    });
    expect(recorded.check.status).toBe('failed');
    const { rows: flags } = await pool.query(
      `SELECT reason_code FROM credit_station_aml_flags
        WHERE station_id=$1 AND reason_code='mystery_check_failed'`, [station.id]);
    expect(flags).toHaveLength(1);
    const { rows: stationRows } = await pool.query(
      'SELECT status FROM credit_stations WHERE id=$1', [station.id]);
    expect(stationRows[0].status).toBe('active');
    await expect(legs.recordMysteryCheck({
      checkId: check.id, adminUserId: adminId,
      outcome: {
        parPricingHonored: true, receiptGiven: true,
        pinNotRequested: true, availabilityHonest: true,
      },
    })).rejects.toMatchObject({ code: 'station_mystery_closed' });

    // Liquidity forecast reads the real flow without inventing cover.
    const forecast = await legs.adminLiquidityForecast({ windowDays: 28 });
    const mine = forecast.stations.find((s) => s.stationId === station.id && s.currencyCode === CUR);
    expect(mine).toBeTruthy();
    expect(mine.availableMinor).toBe(7500);
    expect(['critical', 'low', 'ok', 'surplus']).toContain(mine.risk);
  });
});
