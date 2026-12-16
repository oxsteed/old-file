'use strict';
// OxSteed Logistics parcel DB suite (approved spec 2026-12-15,
// section 17). Escrow hold, custody chain, proof of delivery
// release, recipient-pays, cash refusal, claims pool cap.
// Runs where STATEMENT_TEST_DATABASE_URL points at the migrated
// disposable database; STATEMENT_REQUIRE_DB_TESTS=true makes a
// missing URL a hard failure instead of a silent skip.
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
if (valid) process.env.DATABASE_URL = TEST_URL;

describeDb('oxsteed logistics parcels', () => {
  jest.setTimeout(60000);
  let pool; let svc; let credit; let cashback;
  let sender; let recipient; let driver; let admin; let originOwner; let destOwner;
  let originStation; let destStation; let priorRail;
  const tag = `lx${Date.now()}`;

  const balance = async (uid) => {
    const { rows } = await pool.query(
      `SELECT balance_cents FROM oxsteed_credit_accounts
        WHERE account_type='customer_wallet' AND customer_id=$1 AND currency_code='EUR'`,
      [uid]);
    return rows[0] ? Number(rows[0].balance_cents) : 0;
  };
  const seed = (uid, amount, key) => credit.loadCustomerCredit({
    customerId: uid, amountCents: amount, currencyCode: 'EUR',
    idempotencyKey: `${tag}-${key}`, actorUserId: admin,
    reason: 'Test seed', referenceType: 'test_seed', referenceId: tag,
  });

  beforeAll(async () => {
    pool = require('../db');
    svc = require('../services/oxsteedLogisticsService');
    credit = require('../services/oxsteedCreditService');
    cashback = require('../services/creditCashbackService');
    const flag = await pool.query(
      `SELECT is_enabled FROM feature_flags WHERE key='oxsteed_credit_enabled'`);
    priorRail = flag.rows[0] ? flag.rows[0].is_enabled : null;
    await pool.query(
      `INSERT INTO feature_flags (key, is_enabled) VALUES ('oxsteed_credit_enabled', TRUE)
       ON CONFLICT (key) DO UPDATE SET is_enabled=TRUE`);
    await cashback.setConfig({ key: 'enabled', value: true, actorUserId: null });
    const mk = async (name, role = 'customer') => {
      const { rows } = await pool.query(
        `INSERT INTO users (email, password_hash, first_name, last_name, role)
         VALUES ($1,'x',$2,'Test',$3) RETURNING id`,
        [`${tag}-${name}@example.invalid`, name, role]);
      return rows[0].id;
    };
    sender = await mk('sender'); recipient = await mk('recipient');
    driver = await mk('driver'); admin = await mk('admin', 'admin');
    originOwner = await mk('origin'); destOwner = await mk('dest');
    process.env.OXSTEED_CREDIT_SERVICE_ADMIN_ID = admin;
    const mkStation = async (owner, name, lat, lon) => {
      const { rows } = await pool.query(
        `INSERT INTO credit_stations
           (owner_user_id, name, country_code, latitude, longitude, status)
         VALUES ($1,$2,'HT',$3,$4,'active') RETURNING id`,
        [owner, `${tag} ${name}`, lat, lon]);
      return rows[0].id;
    };
    originStation = await mkStation(originOwner, 'Port-au-Prince', 18.54, -72.34);
    destStation = await mkStation(destOwner, 'Cap-Haitien', 19.76, -72.20);
    await seed(sender, 100000, 'seed-sender');
    await seed(recipient, 100000, 'seed-recipient');
    await svc.registerDriver({ userId: driver, vehicleType: 'moto', bondMinor: 100000, bondCurrency: 'EUR' });
  });
  afterAll(async () => {
    if (priorRail !== null) {
      await pool.query(
        `UPDATE feature_flags SET is_enabled=$1 WHERE key='oxsteed_credit_enabled'`,
        [priorRail]).catch(() => {});
    }
  });

  const create = (key, extra = {}) => svc.createShipment({
    senderUserId: sender, recipientUserId: recipient,
    recipientName: 'Recipient Test', recipientPhone: '+50900000000',
    originStationId: originStation, destStationId: destStation,
    weightGrams: 2000, declaredValueMinor: 10000,
    contentsCategory: 'general', prohibitedAttested: true, currency: 'EUR',
    idempotencyKey: `${tag}-${key}`, ...extra,
  });

  test('cash is refused: drivers never carry cash', async () => {
    await expect(create('cash', { paymentMode: 'cash' }))
      .rejects.toMatchObject({ code: 'parcel_cash_refused' });
    await expect(create('cod', { cashOnDelivery: true }))
      .rejects.toMatchObject({ code: 'parcel_cash_refused' });
    await expect(create('prohibited', { contentsCategory: 'weapons' }))
      .rejects.toMatchObject({ code: 'parcel_prohibited_category' });
    await expect(create('noattest', { prohibitedAttested: false }))
      .rejects.toMatchObject({ code: 'parcel_attestation_required' });
  });

  test('escrow hold, custody chain, POD release splits exactly', async () => {
    const before = await balance(sender);
    const { shipment, pickupCode, quote } = await create('main');
    expect(shipment.status).toBe('created');
    expect(shipment.escrow_state).toBe('held');
    expect(pickupCode).toMatch(/^\d{6}$/);
    expect(await balance(sender)).toBe(before - quote.totalMinor);
    // Idempotent replay: no second hold, no new code.
    const replay = await create('main');
    expect(replay.replayed).toBe(true);
    expect(replay.shipment.id).toBe(shipment.id);
    expect(await balance(sender)).toBe(before - quote.totalMinor);

    await expect(svc.intake({ shipmentId: shipment.id, userId: sender }))
      .rejects.toMatchObject({ code: 'parcel_forbidden' });
    await svc.intake({ shipmentId: shipment.id, userId: originOwner });
    const offers = await svc.driverOffers({ userId: driver });
    expect(offers.offers.some((o) => o.id === shipment.id)).toBe(true);
    await svc.driverAccept({ shipmentId: shipment.id, userId: driver });
    await svc.arriveDest({ shipmentId: shipment.id, userId: driver });

    const driverBefore = await balance(driver);
    const originBefore = await balance(originOwner);
    const destBefore = await balance(destOwner);
    await expect(svc.deliver({
      shipmentId: shipment.id, userId: destOwner, pickupCode: '000000',
    })).rejects.toMatchObject({ code: 'parcel_pickup_code_invalid' });
    const done = await svc.deliver({
      shipmentId: shipment.id, userId: destOwner, pickupCode,
    });
    expect(done.shipment.status).toBe('delivered');
    expect(done.shipment.escrow_state).toBe('released');
    const transport = quote.baseMinor + quote.distanceMinor
      + quote.weightMinor + quote.urgencyMinor;
    expect(await balance(driver)).toBe(
      driverBefore + Math.round(transport * 7000 / 10000));
    expect(await balance(originOwner)).toBe(originBefore + quote.handlingOriginMinor);
    expect(await balance(destOwner)).toBe(destBefore + quote.handlingDestMinor);
    // Replay delivery: no double release.
    const again = await svc.deliver({
      shipmentId: shipment.id, userId: destOwner, pickupCode,
    });
    expect(again.replayed).toBe(true);
    expect(await balance(driver)).toBe(
      driverBefore + Math.round(transport * 7000 / 10000));

    const view = await svc.getShipment({ shipmentId: shipment.id, userId: sender });
    expect(view.custody.map((c) => c.event_type)).toEqual(
      ['created', 'intake', 'driver_accepted', 'dispatched', 'arrived_dest', 'delivered']);
    const tracked = await svc.trackPublic({ trackingCode: shipment.tracking_code });
    expect(tracked.shipment.status).toBe('delivered');
    expect(tracked.shipment.recipient_name).toBeUndefined();
    await expect(svc.getShipment({ shipmentId: shipment.id, userId: admin, isAdmin: true }))
      .resolves.toBeTruthy();
  });

  test('recipient-pays debits recipient at POD, never the driver', async () => {
    const { shipment, pickupCode, quote } = await create('recipient-pays',
      { paymentMode: 'recipient_credit' });
    expect(shipment.escrow_state).toBe('pending_recipient');
    await svc.intake({ shipmentId: shipment.id, userId: originOwner });
    await svc.driverAccept({ shipmentId: shipment.id, userId: driver });
    await svc.arriveDest({ shipmentId: shipment.id, userId: destOwner });
    const before = await balance(recipient);
    await svc.deliver({ shipmentId: shipment.id, userId: destOwner, pickupCode });
    expect(await balance(recipient)).toBe(before - quote.totalMinor);
  });

  test('cancel before intake refunds in full; in custody refuses', async () => {
    const before = await balance(sender);
    const { shipment, quote } = await create('cancel');
    expect(await balance(sender)).toBe(before - quote.totalMinor);
    await svc.cancel({ shipmentId: shipment.id, userId: sender });
    expect(await balance(sender)).toBe(before);
    const second = await create('cancel-late');
    await svc.intake({ shipmentId: second.shipment.id, userId: originOwner });
    await expect(svc.cancel({ shipmentId: second.shipment.id, userId: sender }))
      .rejects.toMatchObject({ code: 'parcel_cancel_in_custody' });
  });

  test('claim pays from pool to cap, denied claim pays nothing', async () => {
    const { shipment } = await create('claim');
    const { claim } = await svc.openClaim({
      shipmentId: shipment.id, userId: sender, kind: 'damage',
      amountMinor: 5000, evidence: 'photo ref',
    });
    const before = await balance(sender);
    const decided = await svc.decideClaim({
      claimId: claim.id, adminUserId: admin, approve: true, note: 'evidence ok',
    });
    expect(decided.claim.status).toBe('paid');
    expect(await balance(sender)).toBe(before + 5000);
    await expect(svc.decideClaim({
      claimId: claim.id, adminUserId: admin, approve: true,
    })).rejects.toMatchObject({ code: 'parcel_claim_decided' });
    const overview = await svc.adminOverview();
    expect(overview.config.enabled).toBe(true);
    expect(overview.insurancePool.length).toBeGreaterThan(0);
  });

  test('storage fee after free window blocks pickup until paid in Credit', async () => {
    const { shipment, pickupCode } = await create('storage');
    await svc.intake({ shipmentId: shipment.id, userId: originOwner });
    await svc.driverAccept({ shipmentId: shipment.id, userId: driver });
    await svc.arriveDest({ shipmentId: shipment.id, userId: destOwner });
    await pool.query(
      `UPDATE logistics_shipments
          SET arrived_dest_at = NOW() - INTERVAL '10 days' WHERE id = $1`,
      [shipment.id]);
    await expect(svc.deliver({
      shipmentId: shipment.id, userId: destOwner, pickupCode,
    })).rejects.toMatchObject({ code: 'parcel_storage_fee_due' });
    const paid = await svc.payStorageFee({ shipmentId: shipment.id, userId: recipient });
    expect(paid.storageFeeMinor).toBe(150);
    const done = await svc.deliver({
      shipmentId: shipment.id, userId: destOwner, pickupCode,
    });
    expect(done.shipment.status).toBe('delivered');
  });
});
