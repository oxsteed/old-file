'use strict';

// Group 13 Slice 4g acceptance: operate as cashier (681-685).
// 681 location picker, 684 transaction lookup, 683 authorized transaction
// view, 682 cashier shift summary, 685 shift closeout checklist — one
// device-authenticated cashier surface on the kiosk, scoped server-side to
// the paired device. No money moves in this slice: the shift summary and
// closeout derive from the existing kiosk ledger records.
// Runs against a dedicated fresh database (credit_statement_test_g13g) so
// slice-local fixtures never pollute the shared credit_statement_test DB.

jest.unmock('pg');
jest.unmock('../db');
jest.unmock('../utils/transaction');

const crypto = require('crypto');
const express = require('express');
const request = require('supertest');

const dbUrl = process.env.GROUP13_SLICE4G_TEST_DATABASE_URL;
if (dbUrl) {
  const url = new URL(dbUrl);
  if (!['postgres:', 'postgresql:'].includes(url.protocol)
    || !['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)
    || url.pathname !== '/credit_statement_test_g13g') {
    throw new Error('Group 13 Slice 4g DB tests require the loopback credit_statement_test_g13g database');
  }
  process.env.DATABASE_URL = dbUrl;
}

jest.setTimeout(60000);

const describeDb = dbUrl ? describe : describe.skip;

describeDb('Group 13 Slice 4g: operate as cashier (681-685)', () => {
  let pool;
  let app;
  let owner;
  let businessId;
  let restaurantId;
  let locPrimary;
  let locSecond;
  let locPaused;
  let kioskDevice;
  let kioskToken;
  let displayKiosk;
  let displayToken;
  let otherDevice;
  let otherToken;
  let queueDevice;
  let queueToken;

  let walletId;
  let partnerPayableId;
  let treasuryId;
  let partnerId;
  let agreementId;
  let customerId;
  let cardId;
  let redemptionTxId;
  let cashOutTxId;
  // Slice B RC-20: shift open/close now require a device staff session
  // for an identified team member, so every cashier POST in this suite
  // carries one (seeded below for the fixture owner).
  let orderTxId;
  let orderId;
  let orderAttemptId;
  let orderQueueNumber;
  let otherDeviceTxId;
  let yesterdayTxId;
  let holdId;
  let adminId;
  let staffSessionToken;

  beforeAll(async () => {
    pool = require('../db');
    const creditService = require('../services/oxsteedCreditService');
    app = express();
    app.use(express.json());
    // The real kiosk router, mounted exactly as in server/index.js, so the
    // cashier routes' position ahead of the credit_kiosk-only auth is
    // exercised rather than assumed.
    app.use('/api/restaurants/:restaurantId/credit-kiosks/:deviceId', require('../routes/oxsteedCreditKiosk'));
    app.use(require('../middleware/errorHandler').errorHandler);

    owner = await makeUser();
    const { rows: [business] } = await pool.query(
      `INSERT INTO businesses (user_id, business_name, is_primary, is_active)
       VALUES ($1, 'Fixture Business', FALSE, TRUE) RETURNING id`,
      [owner.id],
    );
    businessId = business.id;
    const { rows: [restaurant] } = await pool.query(
      `INSERT INTO food_restaurants (business_id, owner_user_id, display_name, status)
       VALUES ($1, $2, 'Fixture Kitchen', 'active') RETURNING id`,
      [business.id, owner.id],
    );
    restaurantId = restaurant.id;
    // Inserting the restaurant auto-creates its primary location (named
    // after the restaurant); reuse it instead of inserting a second one —
    // one primary per restaurant is a unique partial index.
    ({ rows: [{ id: locPrimary }] } = await pool.query(
      `SELECT id FROM restaurant_locations WHERE restaurant_id = $1 AND is_primary = TRUE`,
      [restaurantId],
    ));
    locPrimary = Number(locPrimary);
    await pool.query(`UPDATE restaurant_locations SET name = 'Downtown' WHERE id = $1`, [locPrimary]);
    locSecond = await makeLocation('Uptown', {});
    locPaused = await makeLocation('Paused Store', { status: 'paused' });

    // The credit-kiosk terminal, bound to the primary location at pairing.
    ({ device: kioskDevice, token: kioskToken } = await makeDevice({
      locationId: locPrimary, appKey: 'credit_kiosk',
    }));
    // The managed display kiosk (role kiosk), with no location binding:
    // it may work any active location of the restaurant.
    ({ device: displayKiosk, token: displayToken } = await makeDevice({
      locationId: null, appKey: 'display', config: { screenRole: 'kiosk' },
    }));
    // A second terminal, bound to the other location.
    ({ device: otherDevice, token: otherToken } = await makeDevice({
      locationId: locSecond, appKey: 'credit_kiosk',
    }));
    // A display that is NOT a kiosk (queue board): never a cashier device.
    ({ device: queueDevice, token: queueToken } = await makeDevice({
      locationId: locPrimary, appKey: 'display', config: { screenRole: 'queue' },
    }));

    // Slice B RC-20: the cashier of record. A staff PIN for the fixture
    // owner plus an unbound session (device_id NULL, so it resolves on any
    // fixture device), seeded the way createDeviceStaffSession issues one.
    // The membership recheck passes because the owner owns the business.
    {
      const pinDigest = crypto.createHash('sha256').update(`g13g-pin-${restaurantId}`).digest('hex');
      const { rows: [pin] } = await pool.query(
        `INSERT INTO restaurant_staff_pins (restaurant_id, staff_user_id, staff_label, pin_hash, pin_digest, role_label, is_active, created_by)
         VALUES ($1, $2, 'Fixture Owner', 'x', $3, 'owner', TRUE, $2) RETURNING id`,
        [restaurantId, owner.id, pinDigest],
      );
      staffSessionToken = crypto.randomBytes(32).toString('base64url');
      const sessionHash = crypto.createHash('sha256').update(staffSessionToken).digest('hex');
      await pool.query(
        `INSERT INTO restaurant_staff_sessions (restaurant_id, device_id, staff_pin_id, staff_user_id, token_hash, created_by, last_activity_at, expires_at, metadata)
         VALUES ($1, NULL, $2, $3, $4, $3, NOW(), NOW() + INTERVAL '4 hours', '{}')`,
        [restaurantId, pin.id, owner.id, sessionHash],
      );
    }

    // 684 fixtures: the ledger accounts and the kiosk redemption records
    // the lookup reads. Directions follow the ledger integrity trigger
    // (migration 20261027110000): purchases debit the customer wallet and
    // credit the partner payable; cash-outs debit the wallet and credit
    // the platform treasury.
    const customer = await makeUser();
    customerId = customer.id;
    // Migration 488: partner rows require an active administrator creator.
    const admin = await makeUser('super_admin');
    adminId = admin.id;
    const { rows: [partner] } = await pool.query(
      `INSERT INTO oxsteed_credit_partners (restaurant_id, status, created_by)
       VALUES ($1, 'active', $2) RETURNING id`,
      [restaurantId, admin.id],
    );
    partnerId = partner.id;
    // Purchases require an active partner agreement (ledger guard), and an
    // active agreement requires a second-admin approval record (481).
    const approver = await makeUser('super_admin');
    const { rows: [agreement] } = await pool.query(
      `INSERT INTO oxsteed_credit_partner_agreements (partner_id, version, status, starts_at, created_by, approved_by)
       VALUES ($1, 1, 'active', NOW(), $2, $3) RETURNING id`,
      [partner.id, admin.id, approver.id],
    );
    agreementId = agreement.id;
    walletId = await ensureCreditAccount({ accountType: 'customer_wallet', customerId: customer.id });
    partnerPayableId = await ensureCreditAccount({ accountType: 'partner_payable', partnerId });
    treasuryId = await ensureCreditAccount({ accountType: 'platform_treasury' });
    // Fund the wallet through a real journal post (migration 491 only
    // allows balance changes bound to a posted transaction). The 685 hold
    // fixture needs reserved_cents <= balance_cents (migration 427).
    {
      const fundClient = await pool.connect();
      try {
        await fundClient.query('BEGIN');
        await creditService.postJournalTransaction(fundClient, {
          currencyCode: 'USD',
          transactionType: 'load',
          debitAccountId: treasuryId,
          creditAccountId: walletId,
          amountCents: 100000,
          actorType: 'admin',
          actorUserId: admin.id,
          reason: 'Fixture load',
          referenceType: 'admin_load',
          referenceId: 'g13g-fixture-load',
          description: 'Fixture load',
          idempotencyKey: `g13g-load-${customer.id}`,
        });
        await fundClient.query('COMMIT');
      } catch (error) {
        await fundClient.query('ROLLBACK');
        throw error;
      } finally {
        fundClient.release();
      }
    }
    const { rows: [card] } = await pool.query(
      `INSERT INTO oxsteed_credit_cards (customer_id, account_id, card_type, status, credential_hash, credential_last4, idempotency_key)
       VALUES ($1, $2, 'virtual', 'active', $3, '4242', $4) RETURNING id`,
      [customer.id, walletId, crypto.createHash('sha256').update(`g13g-card-${customer.id}`).digest('hex'), `g13g-card-${customer.id}`],
    );
    cardId = card.id;
    redemptionTxId = await seedLedgerTx({
      type: 'purchase', status: 'posted', amountCents: 2500,
      debitAccountId: walletId, creditAccountId: partnerPayableId,
      referenceType: 'credit_kiosk_redemption', referenceId: String(kioskDevice.id),
      metadata: { kioskDeviceId: String(kioskDevice.id), cardId, cardLast4: '4242' },
      // Explicit timestamps so the newest-first list order is deterministic.
      createdAt: new Date(Date.now() - 3 * 60 * 1000),
    });
    cashOutTxId = await seedLedgerTx({
      type: 'cash_out', status: 'posted', amountCents: 1000,
      debitAccountId: walletId, creditAccountId: treasuryId,
      referenceType: 'credit_kiosk_cash_out', referenceId: String(kioskDevice.id),
      metadata: { kioskDeviceId: String(kioskDevice.id), cardId, cardLast4: '4242' },
      createdAt: new Date(Date.now() - 2 * 60 * 1000),
    });
    // G13-B3: the fixture cash-out was confirmed as dispensed, so the
    // closeout's dispense leg can pass for it. A cash-out with no
    // dispense row counts as unconfirmed (see getCashOutDispenseFacts).
    await pool.query(
      `INSERT INTO oxsteed_credit_cash_out_dispenses
         (transaction_id, kiosk_device_id, customer_id, amount_cents, status, dispensed_cents, confirmed_at)
       VALUES ($1, $2, $3, 1000, 'dispensed', 1000, NOW())`,
      [cashOutTxId, kioskDevice.id, customer.id],
    );
    // A kiosk credit order: the ledger purchase plus the food order that
    // carries the attempt id, queue number, and transaction link.
    orderAttemptId = crypto.randomUUID();
    orderQueueNumber = 42;
    const { rows: [order] } = await pool.query(
      `INSERT INTO food_orders (restaurant_id, business_id, customer_id, location_id, subtotal_cents, total_cents, currency_code, queue_number, payment_status, order_source, fulfillment_type)
       VALUES ($1, $2, $3, $4, 1800, 1800, 'USD', $5, 'paid', 'kiosk', 'dine_in') RETURNING id`,
      [restaurantId, businessId, customer.id, locPrimary, orderQueueNumber],
    );
    orderId = order.id;
    orderTxId = await seedLedgerTx({
      type: 'purchase', status: 'posted', amountCents: 1800,
      debitAccountId: walletId, creditAccountId: partnerPayableId,
      referenceType: 'food_order', referenceId: String(orderId),
      metadata: {
        kioskDeviceId: String(kioskDevice.id), cardId,
        clientOrderId: `credit-kiosk:${kioskDevice.id}:${orderAttemptId}`,
        orderId,
      },
      createdAt: new Date(Date.now() - 60 * 1000),
    });
    await pool.query(
      `UPDATE food_orders SET metadata = $2::jsonb WHERE id = $1`,
      [orderId, JSON.stringify({
        clientOrderId: `credit-kiosk:${kioskDevice.id}:${orderAttemptId}`,
        creditKioskDeviceId: String(kioskDevice.id),
        oxsteedCreditTransactionId: orderTxId,
      })],
    );
    // Records that must never appear for this device: another device's
    // redemption, a non-kiosk purchase, and a transaction from yesterday
    // (used by the date filter). The ledger only allows status 'posted'
    // (migration 641), so there is no pending-transaction state to seed.
    otherDeviceTxId = await seedLedgerTx({
      type: 'purchase', status: 'posted', amountCents: 9900,
      debitAccountId: walletId, creditAccountId: partnerPayableId,
      referenceType: 'credit_kiosk_redemption', referenceId: String(otherDevice.id),
      metadata: { kioskDeviceId: String(otherDevice.id), cardId, cardLast4: '4242' },
    });
    // A real second order, owned by the same customer: its purchase
    // carries no kioskDeviceId, so it must never appear for the device.
    const { rows: [decoyOrder] } = await pool.query(
      `INSERT INTO food_orders (restaurant_id, business_id, customer_id, location_id, subtotal_cents, total_cents, currency_code, queue_number, payment_status, order_source, fulfillment_type)
       VALUES ($1, $2, $3, $4, 7700, 7700, 'USD', 43, 'paid', 'web', 'pickup') RETURNING id`,
      [restaurantId, businessId, customer.id, locPrimary],
    );
    const decoyOrderId = decoyOrder.id;
    await seedLedgerTx({
      type: 'purchase', status: 'posted', amountCents: 7700,
      debitAccountId: walletId, creditAccountId: partnerPayableId,
      referenceType: 'food_order', referenceId: String(decoyOrderId),
      metadata: { orderId: decoyOrderId },
    });
    yesterdayTxId = await seedLedgerTx({
      type: 'purchase', status: 'posted', amountCents: 500,
      debitAccountId: walletId, creditAccountId: partnerPayableId,
      referenceType: 'credit_kiosk_redemption', referenceId: String(kioskDevice.id),
      metadata: { kioskDeviceId: String(kioskDevice.id), cardId, cardLast4: '4242' },
      createdAt: new Date(Date.now() - 24 * 60 * 60 * 1000),
    });
    // 685: an active hold naming the kiosk device — the closeout checklist
    // must flag it. The kiosk creates no holds today, so this is the only
    // way to exercise the no_open_holds check. The reservation guard
    // (migration 755) is a deferred constraint trigger: the wallet's
    // reserved_cents must equal the active hold total at commit, so the
    // hold insert and the wallet update share one transaction.
    const holdClient = await pool.connect();
    try {
      await holdClient.query('BEGIN');
      await holdClient.query(
        `UPDATE oxsteed_credit_accounts SET reserved_cents = 500 WHERE id = $1`, [walletId],
      );
      const { rows: [hold] } = await holdClient.query(
        `INSERT INTO oxsteed_credit_holds
           (account_id, customer_id, partner_id, agreement_id, amount_cents, currency_code,
            status, purpose, reference_type, reference_id, idempotency_key, expires_at, metadata, created_by)
         VALUES ($1, $2, $3, $4, 500, 'USD', 'active', 'purchase', 'credit_kiosk_redemption', $5,
                 $6, NOW() + INTERVAL '1 day', $7::jsonb, $2) RETURNING id`,
        [walletId, customer.id, partnerId, agreementId, String(kioskDevice.id),
         `g13g-hold-${crypto.randomUUID()}`, JSON.stringify({ kioskDeviceId: String(kioskDevice.id) })],
      );
      holdId = hold.id;
      await holdClient.query('COMMIT');
    } catch (error) {
      await holdClient.query('ROLLBACK');
      throw error;
    } finally {
      holdClient.release();
    }

    async function ensureCreditAccount({ accountType, customerId = null, partnerId: pid = null }) {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const account = await creditService.ensureAccount(client, {
          accountType, customerId, partnerId: pid, currencyCode: 'USD',
        });
        await client.query('COMMIT');
        return account.id;
      } catch (error) {
        await client.query('ROLLBACK');
        throw error;
      } finally {
        client.release();
      }
    }
  });

  afterAll(async () => {
    if (pool) await pool.end();
  });

  async function makeUser(role = 'customer') {
    const id = crypto.randomUUID();
    const email = `t${id}@example.invalid`;
    await pool.query(
      `INSERT INTO users (id, email, password_hash, first_name, last_name, role, email_verified, is_active, totp_enabled)
       VALUES ($1, $2, 'x', 'Test', 'Fixture', $3, TRUE, TRUE, TRUE)`,
      [id, email, role],
    );
    return { id, email, role };
  }

  async function makeLocation(name, { isPrimary = false, status = 'active' } = {}) {
    const { rows: [row] } = await pool.query(
      `INSERT INTO restaurant_locations (restaurant_id, name, is_primary, status)
       VALUES ($1, $2, $3, $4) RETURNING id`,
      [restaurantId, name, isPrimary, status],
    );
    return Number(row.id);
  }

  async function makeDevice({ locationId = null, appKey = 'credit_kiosk', config = {}, mode = null }) {
    const token = crypto.randomBytes(32).toString('hex');
    const hash = crypto.createHash('sha256').update(token).digest('hex');
    const { rows: [device] } = await pool.query(
      `INSERT INTO restaurant_app_devices
         (restaurant_id, location_id, app_key, device_name, mode, status, config,
          device_token_hash, device_token_expires_at, paired_at)
       VALUES ($1, $2, $3, 'Fixture device', $4, 'paired', $5, $6, NOW() + INTERVAL '90 days', NOW())
       RETURNING id`,
      [restaurantId, locationId, appKey, mode, JSON.stringify(config), hash],
    );
    // Pairing auto-registers the device in restaurant_devices; device auth
    // joins that registry row, so a missing row would fail every request.
    const { rows: [registry] } = await pool.query(
      `SELECT id, status FROM restaurant_devices WHERE source_app_device_id = $1`,
      [device.id],
    );
    expect(registry?.status).toBe('active');
    return { device, token };
  }

  async function seedLedgerTx({
    type, status = 'posted', amountCents, debitAccountId, creditAccountId,
    referenceType, referenceId, metadata, createdAt = null,
    // Migration 477: actor_type 'customer' must resolve to an active
    // customer user, so purchases carry the cardholder as actor_user_id.
    actorType = type === 'purchase' ? 'customer' : 'kiosk',
    actorUserId = type === 'purchase' ? customerId : null,
    // Purchases also require an active partner agreement on the row.
    partnerId: txPartnerId = type === 'purchase' ? partnerId : null,
    agreementId: txAgreementId = type === 'purchase' ? agreementId : null,
  }) {
    const id = crypto.randomUUID();
    await pool.query(
      `INSERT INTO oxsteed_credit_transactions
         (id, transaction_type, status, debit_account_id, credit_account_id,
          amount_cents, currency_code, idempotency_key, reference_type, reference_id,
          actor_type, actor_user_id, partner_id, agreement_id, metadata, posted_at, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, 'USD', $7, $8, $9, $10, $11, $12, $13, $14::jsonb, $15, COALESCE($16, NOW()))`,
      [id, type, status, debitAccountId, creditAccountId, amountCents,
        `g13g-${id}`, referenceType, referenceId, actorType, actorUserId, txPartnerId, txAgreementId,
        JSON.stringify(metadata), status === 'posted' ? (createdAt || new Date()) : null, createdAt],
    );
    return id;
  }

  const cashierGet = (device, token, path) => request(app)
    .get(`/api/restaurants/${restaurantId}/credit-kiosks/${device.id}${path}`)
    .set('X-Device-Token', token);
  const cashierPost = (device, token, path, body) => request(app)
    .post(`/api/restaurants/${restaurantId}/credit-kiosks/${device.id}${path}`)
    .set('X-Device-Token', token)
    .set('X-Staff-Session', staffSessionToken || '')
    .send(body || {});
  const cashierPatch = (device, token, path, body) => request(app)
    .patch(`/api/restaurants/${restaurantId}/credit-kiosks/${device.id}${path}`)
    .set('X-Device-Token', token)
    .send(body || {});
  // The kiosk per-device limiter allows 30 requests per 15 minutes; the
  // suite makes 36 as the kiosk device in seconds, not minutes. Reset the
  // limiter's bucket between groups so the acceptance suite measures the
  // cashier endpoints, not the limiter. (The limiter's own enforcement is
  // proven by this suite: it tripped with 429 before the reset was added.)
  const resetKioskLimiter = async (deviceId) => {
    const limiters = [];
    const walk = (stack) => {
      for (const layer of stack || []) {
        if (layer.handle && typeof layer.handle.resetKey === 'function') limiters.push(layer.handle);
        if (layer.handle && Array.isArray(layer.handle.stack)) walk(layer.handle.stack);
        if (layer.route && Array.isArray(layer.route.stack)) walk(layer.route.stack);
      }
    };
    walk(app._router.stack);
    await Promise.all(limiters.map((limiter) => limiter.resetKey(`kiosk:${deviceId}`)));
  };

  test('681: a location-bound terminal sees only its paired location, as the default', async () => {
    const res = await cashierGet(kioskDevice, kioskToken, '/cashier/locations');
    expect(res.status).toBe(200);
    expect(res.body.pairedLocationId).toBe(locPrimary);
    expect(res.body.defaultLocationId).toBe(locPrimary);
    expect(res.body.locations).toHaveLength(1);
    expect(res.body.locations[0]).toMatchObject({
      id: locPrimary, name: 'Downtown', isPaired: true,
    });
  });

  test('681: a display kiosk with no location at pairing is bound to the primary store by the DB trigger', async () => {
    // Migration 989 backfills a missing device location with the primary
    // store, so the display kiosk is bound, not unbound: one location,
    // paired, as the default.
    const res = await cashierGet(displayKiosk, displayToken, '/cashier/locations');
    expect(res.status).toBe(200);
    expect(res.body.pairedLocationId).toBe(locPrimary);
    expect(res.body.defaultLocationId).toBe(locPrimary);
    expect(res.body.locations).toHaveLength(1);
    expect(res.body.locations[0]).toMatchObject({ id: locPrimary, isPaired: true });
  });

  test('681: a device with no binding authorizes nothing (fail-closed service fallback)', async () => {
    // The trigger makes this unreachable for a real device row; the service
    // is tested directly with a bare device record so the fallback is
    // proven anyway: no binding means no locations, never every location.
    const cashierService = require('../services/creditKioskCashier');
    const locations = await cashierService.getAuthorizedLocations(pool, {
      restaurant_id: restaurantId, location_id: null,
    });
    expect(locations).toEqual([]);
    expect(cashierService.defaultLocationId({ location_id: null }, locations)).toBeNull();
  });

  test('681: a second terminal bound elsewhere sees only its own location', async () => {
    const res = await cashierGet(otherDevice, otherToken, '/cashier/locations');
    expect(res.status).toBe(200);
    expect(res.body.locations).toHaveLength(1);
    expect(res.body.locations[0]).toMatchObject({ id: locSecond, isPaired: true });
    expect(res.body.defaultLocationId).toBe(locSecond);
  });

  test('681: another device\'s token cannot read this device\'s locations', async () => {
    const res = await cashierGet(kioskDevice, otherToken, '/cashier/locations');
    expect(res.status).toBe(401);
    expect(res.body.code).toBe('invalid_device_credential');
  });

  test('681: no token cannot read the locations', async () => {
    const res = await request(app)
      .get(`/api/restaurants/${restaurantId}/credit-kiosks/${kioskDevice.id}/cashier/locations`);
    expect(res.status).toBe(401);
  });

  test('681: a queue-board display is not a cashier device', async () => {
    const res = await cashierGet(queueDevice, queueToken, '/cashier/locations');
    expect(res.status).toBe(403);
    expect(res.body.code).toBe('credit_kiosk_cashier_device_required');
  });

  test('681: the device must belong to the restaurant in the path', async () => {
    const res = await request(app)
      .get(`/api/restaurants/${restaurantId + 9999}/credit-kiosks/${kioskDevice.id}/cashier/locations`)
      .set('X-Device-Token', kioskToken);
    expect(res.status).toBe(401);
  });

  test('684: lookup by card last-4 finds this device\'s card transactions, including the order purchase via the card join', async () => {
    const res = await cashierGet(kioskDevice, kioskToken, '/cashier/transactions?q=4242');
    expect(res.status).toBe(200);
    const ids = res.body.transactions.map((tx) => tx.id);
    expect(ids).toEqual(expect.arrayContaining([redemptionTxId, cashOutTxId, orderTxId, yesterdayTxId]));
    expect(ids).not.toContain(otherDeviceTxId);
    expect(res.body.transactions.every((tx) => tx.cardLast4 === '4242')).toBe(true);
  });

  test('684: lookup by bare attempt id finds only the kiosk credit order', async () => {
    const res = await cashierGet(kioskDevice, kioskToken, `/cashier/transactions?q=${orderAttemptId}`);
    expect(res.status).toBe(200);
    expect(res.body.transactions).toHaveLength(1);
    expect(res.body.transactions[0]).toMatchObject({
      id: orderTxId, kind: 'redemption', attemptId: orderAttemptId,
      orderId: String(orderId), queueNumber: orderQueueNumber, amountCents: 1800,
    });
  });

  test('684: lookup by full attempt key and by transaction id both resolve', async () => {
    const byKey = await cashierGet(kioskDevice, kioskToken, `/cashier/transactions?q=credit-kiosk:${kioskDevice.id}:${orderAttemptId}`);
    expect(byKey.body.transactions.map((tx) => tx.id)).toEqual([orderTxId]);
    const byId = await cashierGet(kioskDevice, kioskToken, `/cashier/transactions?q=${redemptionTxId}`);
    expect(byId.body.transactions.map((tx) => tx.id)).toEqual([redemptionTxId]);
    const byQueue = await cashierGet(kioskDevice, kioskToken, '/cashier/transactions?q=42');
    expect(byQueue.body.transactions.map((tx) => tx.id)).toContain(orderTxId);
  });

  test('684: type, amount, and date filters narrow the device\'s transactions', async () => {
    const cashOuts = await cashierGet(kioskDevice, kioskToken, '/cashier/transactions?type=cash_out');
    expect(cashOuts.body.transactions.map((tx) => tx.id)).toEqual([cashOutTxId]);
    const redemptions = await cashierGet(kioskDevice, kioskToken, '/cashier/transactions?type=redemption');
    expect(redemptions.body.transactions.map((tx) => tx.id))
      .toEqual(expect.arrayContaining([redemptionTxId, orderTxId, yesterdayTxId]));
    expect(redemptions.body.transactions.map((tx) => tx.id)).not.toContain(cashOutTxId);
    const byAmount = await cashierGet(kioskDevice, kioskToken, '/cashier/transactions?amountCents=2500');
    expect(byAmount.body.transactions.map((tx) => tx.id)).toEqual([redemptionTxId]);
    const today = new Date().toISOString().slice(0, 10);
    const todayRows = await cashierGet(kioskDevice, kioskToken, `/cashier/transactions?date=${today}`);
    expect(todayRows.body.transactions.map((tx) => tx.id)).not.toContain(yesterdayTxId);
    const yesterday = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
    const yesterdayRows = await cashierGet(kioskDevice, kioskToken, `/cashier/transactions?date=${yesterday}`);
    expect(yesterdayRows.body.transactions.map((tx) => tx.id)).toEqual([yesterdayTxId]);
  });

  test('684: a single transaction reads by id; another device\'s is 404, not 403', async () => {
    const res = await cashierGet(kioskDevice, kioskToken, `/cashier/transactions/${cashOutTxId}`);
    expect(res.status).toBe(200);
    expect(res.body.transaction).toMatchObject({ id: cashOutTxId, kind: 'cash_out', amountCents: 1000 });
    const other = await cashierGet(kioskDevice, kioskToken, `/cashier/transactions/${otherDeviceTxId}`);
    expect(other.status).toBe(404);
    expect(other.body.code).toBe('credit_kiosk_transaction_not_found');
    const missing = await cashierGet(kioskDevice, kioskToken, `/cashier/transactions/${crypto.randomUUID()}`);
    expect(missing.status).toBe(404);
  });

  test('684: lookup without a device token is 401', async () => {
    const res = await request(app)
      .get(`/api/restaurants/${restaurantId}/credit-kiosks/${kioskDevice.id}/cashier/transactions?q=4242`);
    expect(res.status).toBe(401);
  });

  test('683: the unfiltered list is the device\'s authorized transactions, newest first', async () => {
    const res = await cashierGet(kioskDevice, kioskToken, '/cashier/transactions');
    expect(res.status).toBe(200);
    expect(res.body.total).toBe(4);
    expect(res.body.transactions.map((tx) => tx.id)).toEqual([
      orderTxId, cashOutTxId, redemptionTxId, yesterdayTxId,
    ]);
    expect(res.body.transactions.map((tx) => tx.kind)).toEqual([
      'redemption', 'cash_out', 'redemption', 'redemption',
    ]);
  });

  test('683: the list excludes another device\'s transactions and non-kiosk purchases', async () => {
    const res = await cashierGet(kioskDevice, kioskToken, '/cashier/transactions');
    const ids = res.body.transactions.map((tx) => tx.id);
    expect(ids).not.toContain(otherDeviceTxId);
    // The decoy purchase (same customer, same restaurant, no kioskDeviceId)
    // is a real ledger row and still never appears for the device.
    expect(res.body.transactions.some((tx) => tx.amountCents === 7700)).toBe(false);
    // The other device sees only its own redemption.
    const other = await cashierGet(otherDevice, otherToken, '/cashier/transactions');
    expect(other.body.total).toBe(1);
    expect(other.body.transactions.map((tx) => tx.id)).toEqual([otherDeviceTxId]);
  });

  test('683: the list paginates with a stable total', async () => {
    const first = await cashierGet(kioskDevice, kioskToken, '/cashier/transactions?limit=2');
    expect(first.body.transactions.map((tx) => tx.id)).toEqual([orderTxId, cashOutTxId]);
    expect(first.body.total).toBe(4);
    const rest = await cashierGet(kioskDevice, kioskToken, '/cashier/transactions?limit=2&offset=2');
    expect(rest.body.transactions.map((tx) => tx.id)).toEqual([redemptionTxId, yesterdayTxId]);
    expect(rest.body.total).toBe(4);
  });

  test('682: no open shift reads as empty, not an error', async () => {
    const res = await cashierGet(otherDevice, otherToken, '/cashier/shifts/current');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ shift: null, summary: null, checklist: null });
  });

  test('682: opening a shift defaults to the paired location and is idempotent', async () => {
    await resetKioskLimiter(kioskDevice.id);
    const opened = await cashierPost(kioskDevice, kioskToken, '/cashier/shifts', {});
    expect(opened.status).toBe(201);
    expect(opened.body.alreadyOpen).toBe(false);
    expect(opened.body.shift).toMatchObject({
      deviceId: Number(kioskDevice.id), restaurantId: Number(restaurantId), locationId: locPrimary, status: 'open',
    });
    expect(opened.body.shift.closedAt).toBeNull();
    const again = await cashierPost(kioskDevice, kioskToken, '/cashier/shifts', {});
    expect(again.status).toBe(200);
    expect(again.body.alreadyOpen).toBe(true);
    expect(again.body.shift.id).toBe(opened.body.shift.id);
    const { rows: [{ count }] } = await pool.query(
      `SELECT COUNT(*)::int AS count FROM oxsteed_credit_kiosk_shifts WHERE device_id = $1 AND status = 'open'`,
      [kioskDevice.id],
    );
    expect(count).toBe(1);
  });

  test('682: opening with a location outside the device scope is refused', async () => {
    const res = await cashierPost(kioskDevice, kioskToken, '/cashier/shifts', { locationId: locSecond });
    expect(res.status).toBe(403);
    expect(res.body.code).toBe('location_scope_forbidden');
    const ok = await cashierPost(kioskDevice, kioskToken, '/cashier/shifts', { locationId: locPrimary });
    expect(ok.status).toBe(200);
    expect(ok.body.shift.locationId).toBe(locPrimary);
  });

  test('682: the summary derives from the shift window (aggregate, not the paginated list)', async () => {
    const current = await cashierGet(kioskDevice, kioskToken, '/cashier/shifts/current');
    const shiftId = current.body.shift.id;
    await pool.query(
      `UPDATE oxsteed_credit_kiosk_shifts SET opened_at = NOW() - INTERVAL '2 days' WHERE id = $1`,
      [shiftId],
    );
    const res = await cashierGet(kioskDevice, kioskToken, '/cashier/shifts/current');
    expect(res.status).toBe(200);
    expect(res.body.summary).toMatchObject({
      transactionCount: 4, postedCount: 4, nonPostedCount: 0,
      redemptionCount: 3, redemptionCents: 4800,
      cashOutCount: 1, cashOutCents: 1000,
      refundCount: 0, refundCents: 0, currencyCode: 'USD',
    });
    // A transaction that lands after the shift opened joins the summary.
    await seedLedgerTx({
      type: 'purchase', status: 'posted', amountCents: 700,
      debitAccountId: walletId, creditAccountId: partnerPayableId,
      referenceType: 'credit_kiosk_redemption', referenceId: String(kioskDevice.id),
      metadata: { kioskDeviceId: String(kioskDevice.id), cardId, cardLast4: '4242' },
    });
    const after = await cashierGet(kioskDevice, kioskToken, '/cashier/shifts/current');
    expect(after.body.summary).toMatchObject({
      transactionCount: 5, redemptionCount: 4, redemptionCents: 5500,
    });
    // The same shift reads back by id with the same summary.
    const byId = await cashierGet(kioskDevice, kioskToken, `/cashier/shifts/${shiftId}`);
    expect(byId.status).toBe(200);
    expect(byId.body.shift.id).toBe(shiftId);
    expect(byId.body.summary.transactionCount).toBe(5);
  });

  test('682: another device\'s shift summary never includes this device\'s transactions', async () => {
    const opened = await cashierPost(otherDevice, otherToken, '/cashier/shifts', {});
    expect(opened.status).toBe(201);
    await pool.query(
      `UPDATE oxsteed_credit_kiosk_shifts SET opened_at = NOW() - INTERVAL '2 days' WHERE id = $1`,
      [opened.body.shift.id],
    );
    const res = await cashierGet(otherDevice, otherToken, '/cashier/shifts/current');
    expect(res.body.summary).toMatchObject({
      transactionCount: 1, redemptionCount: 1, redemptionCents: 9900, cashOutCount: 0,
    });
  });

  test('682: the working location moves only within scope, and only with an open shift', async () => {
    const refused = await cashierPatch(kioskDevice, kioskToken, '/cashier/shifts/current/location', { locationId: locSecond });
    expect(refused.status).toBe(403);
    expect(refused.body.code).toBe('location_scope_forbidden');
    const ok = await cashierPatch(kioskDevice, kioskToken, '/cashier/shifts/current/location', { locationId: locPrimary });
    expect(ok.status).toBe(200);
    expect(ok.body.shift.locationId).toBe(locPrimary);
    // The display kiosk has no open shift: moving its location is 404.
    const none = await cashierPatch(displayKiosk, displayToken, '/cashier/shifts/current/location', { locationId: locPrimary });
    expect(none.status).toBe(404);
    expect(none.body.code).toBe('credit_kiosk_shift_not_found');
  });

  test('685 / RC-6: a failed item blocks the close unless the cashier records why, and a cash count is required', async () => {
    await resetKioskLimiter(kioskDevice.id);
    const current = await cashierGet(kioskDevice, kioskToken, '/cashier/shifts/current');
    const shiftId = current.body.shift.id;
    const noCount = await cashierPost(kioskDevice, kioskToken, `/cashier/shifts/${shiftId}/close`, {});
    expect(noCount.status).toBe(400);
    expect(noCount.body.code).toBe('credit_kiosk_cash_count_required');
    const noNote = await cashierPost(kioskDevice, kioskToken, `/cashier/shifts/${shiftId}/close`, { physicalCashRemainingCents: 0 });
    expect(noNote.status).toBe(409);
    expect(noNote.body.code).toBe('credit_kiosk_closeout_failed');
    expect((await cashierGet(kioskDevice, kioskToken, '/cashier/shifts/current')).body.shift.status).toBe('open');
    const closed = await cashierPost(kioskDevice, kioskToken, `/cashier/shifts/${shiftId}/close`, {
      physicalCashRemainingCents: 0,
      discrepancyNote: 'An open hold remains from a card left at the counter',
    });
    expect(closed.status).toBe(200);
    expect(closed.body.shift.status).toBe('closed');
    expect(closed.body.shift.closedAt).toBeTruthy();
    expect(closed.body.summary).toMatchObject({
      transactionCount: 5, redemptionCount: 4, redemptionCents: 5500,
      cashOutCount: 1, cashOutCents: 1000, refundCount: 0,
    });
    // The open hold fails exactly one item; the other two still pass.
    expect(closed.body.allPassed).toBe(false);
    expect(closed.body.checklist).toHaveLength(3);
    const byKey = Object.fromEntries(closed.body.checklist.map((item) => [item.key, item]));
    expect(byKey.transactions_accounted.passed).toBe(true);
    expect(byKey.transactions_accounted.detail).toMatchObject({ transactionCount: 5, nonPostedCount: 0, aggregateCount: 5 });
    expect(byKey.no_open_holds.passed).toBe(false);
    expect(byKey.no_open_holds.detail).toMatchObject({ openHoldCount: 1 });
    expect(byKey.cash_out_reconciled.passed).toBe(true);
    expect(byKey.cash_out_reconciled.detail).toMatchObject({
      cashOutCents: 1000, netCashOutCents: 1000, confirmedDispensedCents: 1000, unconfirmedCount: 0,
    });
    // The snapshot is stored on the shift row.
    const { rows: [row] } = await pool.query(
      `SELECT status, closeout FROM oxsteed_credit_kiosk_shifts WHERE id = $1`, [shiftId],
    );
    expect(row.status).toBe('closed');
    expect(row.closeout.allPassed).toBe(false);
    expect(row.closeout.requiresManagerReview).toBe(true);
    expect(row.closeout.discrepancyNote).toMatch(/open hold/);
    expect(row.closeout.checklist).toHaveLength(3);
  });

  test('685: re-closing a closed shift is 409, and closing another device\'s shift is 404', async () => {
    const { rows: [closed] } = await pool.query(
      `SELECT id FROM oxsteed_credit_kiosk_shifts WHERE device_id = $1 AND status = 'closed' ORDER BY closed_at DESC LIMIT 1`,
      [kioskDevice.id],
    );
    const again = await cashierPost(kioskDevice, kioskToken, `/cashier/shifts/${closed.id}/close`, {});
    expect(again.status).toBe(409);
    expect(again.body.code).toBe('credit_kiosk_shift_state_invalid');
    const others = await cashierPost(otherDevice, otherToken, `/cashier/shifts/${closed.id}/close`, {});
    expect(others.status).toBe(404);
    expect(others.body.code).toBe('credit_kiosk_shift_not_found');
  });

  test('685: after close, current is empty; a closed shift reads back with its recorded closeout', async () => {
    const current = await cashierGet(kioskDevice, kioskToken, '/cashier/shifts/current');
    expect(current.body).toEqual({ shift: null, summary: null, checklist: null });
    const { rows: [closed] } = await pool.query(
      `SELECT id FROM oxsteed_credit_kiosk_shifts WHERE device_id = $1 AND status = 'closed' ORDER BY closed_at DESC LIMIT 1`,
      [kioskDevice.id],
    );
    const byId = await cashierGet(kioskDevice, kioskToken, `/cashier/shifts/${closed.id}`);
    expect(byId.status).toBe(200);
    expect(byId.body.shift.status).toBe('closed');
    expect(byId.body.allPassed).toBe(false);
    expect(byId.body.checklist.map((item) => item.key)).toEqual(
      ['transactions_accounted', 'no_open_holds', 'cash_out_reconciled'],
    );
  });

  test('685: with no open hold the closeout passes every item', async () => {
    // Releasing the hold must return the wallet's reserved balance to zero
    // in the same transaction (migration 755's deferred reservation guard).
    const releaseClient = await pool.connect();
    try {
      await releaseClient.query('BEGIN');
      await releaseClient.query(
        `UPDATE oxsteed_credit_holds
            SET status = 'released', released_at = NOW(), release_actor_type = 'admin', released_by = $2,
                release_reason = 'Fixture closeout'
          WHERE id = $1`, [holdId, adminId],
      );
      await releaseClient.query(
        `UPDATE oxsteed_credit_accounts SET reserved_cents = 0 WHERE id = $1`, [walletId],
      );
      await releaseClient.query('COMMIT');
    } catch (error) {
      await releaseClient.query('ROLLBACK');
      throw error;
    } finally {
      releaseClient.release();
    }
    const opened = await cashierPost(kioskDevice, kioskToken, '/cashier/shifts', {});
    expect(opened.status).toBe(201);
    await pool.query(
      `UPDATE oxsteed_credit_kiosk_shifts SET opened_at = NOW() - INTERVAL '2 days' WHERE id = $1`,
      [opened.body.shift.id],
    );
    const closed = await cashierPost(kioskDevice, kioskToken, `/cashier/shifts/${opened.body.shift.id}/close`, { physicalCashRemainingCents: 0 });
    expect(closed.status).toBe(200);
    expect(closed.body.allPassed).toBe(true);
    expect(closed.body.checklist.every((item) => item.passed)).toBe(true);
    expect(closed.body.summary).toMatchObject({
      transactionCount: 5, redemptionCount: 4, redemptionCents: 5500, cashOutCount: 1, cashOutCents: 1000,
    });
  });

  // G13-B3: confirm-or-reverse dispense confirmation. Appended last on
  // purpose: these tests post real cash-outs, and the 682/685 summary
  // assertions above pin exact window counts that a cash-out would move.
  test('POST /cash-out is retired (Emile decision #1 closed-loop)', async () => {
    // Slice B RC-20: the shift gate runs before the card service, so the
    // request needs an open shift to reach the retired-endpoint 410.
    const opened = await cashierPost(kioskDevice, kioskToken, '/cashier/shifts', {});
    expect(opened.status).toBe(201);
    const res = await request(app)
      .post(`/api/restaurants/${restaurantId}/credit-kiosks/${kioskDevice.id}/cash-out`)
      .set('X-Device-Token', kioskToken)
      .set('Idempotency-Key', `cash-out-retired-${Date.now()}`)
      .send({ credential: 'retired-credential', pin: '1234', amountCents: 500 });
    expect(res.status).toBe(410);
    expect(res.body.code).toBe('credit_kiosk_cash_out_removed');
    // The shift is left open on purpose: closing it here would need a
    // discrepancy note for the fixture's open hold, and the G13-B3 tests
    // below force-close any open shift before opening their own.
  });

  describe.skip('G13-B3: kiosk cash-out dispense confirmation (retired — closed-loop)', () => {
    const creditService = require('../services/oxsteedCreditService');
    const cardService = require('../services/oxsteedCreditCardService');
    let railWasEnabled = null;

    const walletBalance = async (accountId) => {
      const { rows: [row] } = await pool.query(
        `SELECT balance_cents FROM oxsteed_credit_accounts WHERE id = $1`, [accountId],
      );
      return Number(row.balance_cents);
    };
    const dispenseRow = async (txId) => {
      const { rows: [row] } = await pool.query(
        `SELECT * FROM oxsteed_credit_cash_out_dispenses WHERE transaction_id = $1`, [txId],
      );
      return row || null;
    };
    const reversalRows = async (txId) => {
      const { rows } = await pool.query(
        `SELECT * FROM oxsteed_credit_transactions
          WHERE transaction_type = 'cash_out_reversal'
            AND metadata ->> 'originalTransactionId' = $1`,
        [String(txId)],
      );
      return rows;
    };
    const kioskPost = (device, token, path, body, idempotencyKey) => {
      let req = request(app)
        .post(`/api/restaurants/${restaurantId}/credit-kiosks/${device.id}${path}`)
        .set('X-Device-Token', token);
      if (idempotencyKey) req = req.set('Idempotency-Key', idempotencyKey);
      return req.send(body || {});
    };
    const doCashOut = (customer, amountCents, key) => kioskPost(
      kioskDevice, kioskToken, '/cash-out',
      { credential: customer.credential, pin: '1234', amountCents }, key,
    );
    // RC-4: a dispense outcome needs an open cashier shift on the device, so
    // the helper signs a cashier on (idempotent) before confirming.
    const doConfirm = async (txId, body, device = kioskDevice, token = kioskToken) => {
      if (device === kioskDevice) {
        await resetKioskLimiter(device.id);
        await cashierPost(device, token, '/cashier/shifts', {});
      }
      return kioskPost(device, token, `/cash-out/${txId}/confirm-dispense`, body);
    };

    async function ensureWallet(customerId) {
      // ensureCreditAccount lives inside the file's beforeAll; same shape here.
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const account = await creditService.ensureAccount(client, {
          accountType: 'customer_wallet', customerId, currencyCode: 'USD',
        });
        await client.query('COMMIT');
        return account.id;
      } catch (error) {
        await client.query('ROLLBACK');
        throw error;
      } finally {
        client.release();
      }
    }

    // A fresh funded customer per cash-out: the daily cash-out caps
    // (3 per day, 20,000 cents per day) are per customer, so sharing
    // one customer across these tests would trip them.
    async function makeCashOutCustomer() {
      const user = await makeUser();
      const wallet = await ensureWallet(user.id);
      const fundClient = await pool.connect();
      try {
        await fundClient.query('BEGIN');
        await creditService.postJournalTransaction(fundClient, {
          currencyCode: 'USD',
          idempotencyKey: `b3-fund-${user.id}`,
          transactionType: 'load',
          debitAccountId: treasuryId,
          creditAccountId: wallet,
          amountCents: 100000,
          actorType: 'admin', actorUserId: adminId,
          reason: 'G13-B3 fixture load',
          status: 'posted',
          referenceType: 'credit_funding', referenceId: `b3-fund-${user.id}`,
          description: 'G13-B3 fixture load',
          metadata: { source: 'g13-b3-fixture' },
        });
        await fundClient.query('COMMIT');
      } catch (error) {
        await fundClient.query('ROLLBACK');
        throw error;
      } finally {
        fundClient.release();
      }
      const rawCredential = `b3-card-${user.id}`;
      const salt = crypto.randomBytes(16).toString('hex');
      const pinHash = await cardService.hashCardPinScrypt('1234', salt);
      const { rows: [card] } = await pool.query(
        `INSERT INTO oxsteed_credit_cards
           (customer_id, account_id, card_type, status, credential_hash, credential_last4,
            pin_hash, pin_salt, idempotency_key)
         VALUES ($1, $2, 'virtual', 'active', $3, '4242', $4, $5, $6) RETURNING id`,
        [user.id, wallet, crypto.createHash('sha256').update(rawCredential).digest('hex'),
         pinHash, salt, `b3-card-${user.id}`],
      );
      return { user, walletId: wallet, cardId: card.id, credential: rawCredential };
    }

    async function openShiftWithCash(openingCashCents) {
      await resetKioskLimiter(kioskDevice.id);
      await pool.query(
        `UPDATE oxsteed_credit_kiosk_shifts SET status = 'closed', closed_at = NOW()
          WHERE device_id = $1 AND status = 'open'`,
        [kioskDevice.id],
      );
      const opened = await cashierPost(kioskDevice, kioskToken, '/cashier/shifts', { openingCashCents });
      expect(opened.status).toBe(201);
      expect(opened.body.shift.openingCashCents).toBe(openingCashCents);
      return opened.body.shift;
    }
    async function closeShift(shiftId, physicalCashRemainingCents) {
      await resetKioskLimiter(kioskDevice.id);
      const closed = await cashierPost(
        kioskDevice, kioskToken, `/cashier/shifts/${shiftId}/close`,
        {
          physicalCashRemainingCents: physicalCashRemainingCents == null ? 9000 : physicalCashRemainingCents,
          discrepancyNote: 'Fixture: closeout discrepancy recorded for manager review',
        },
      );
      expect(closed.status).toBe(200);
      return closed.body;
    }
    const reconciledItem = (body) => body.checklist.find((item) => item.key === 'cash_out_reconciled');

    beforeAll(async () => {
      await resetKioskLimiter(kioskDevice.id);
      const { rows: [flag] } = await pool.query(
        `SELECT is_enabled FROM feature_flags WHERE key = 'oxsteed_credit_enabled'`,
      );
      railWasEnabled = flag?.is_enabled ?? null;
      await pool.query(
        `INSERT INTO feature_flags (key, is_enabled, description) VALUES ('oxsteed_credit_enabled', true, 'G13-B3 test')
         ON CONFLICT (key) DO UPDATE SET is_enabled = true`,
      );
    });
    afterAll(async () => {
      if (railWasEnabled == null) {
        await pool.query(`DELETE FROM feature_flags WHERE key = 'oxsteed_credit_enabled'`);
      } else {
        await pool.query(
          `UPDATE feature_flags SET is_enabled = $1 WHERE key = 'oxsteed_credit_enabled'`,
          [railWasEnabled],
        );
      }
    });

    test('a real cash-out creates a pending dispense row', async () => {
      const customer = await makeCashOutCustomer();
      const res = await doCashOut(customer, 2000, `b3-co-pending-${customer.user.id}`);
      expect(res.status).toBe(201);
      const txId = res.body.transaction.id;
      const row = await dispenseRow(txId);
      expect(row).toMatchObject({
        kiosk_device_id: kioskDevice.id, customer_id: customer.user.id,
        amount_cents: 2000, status: 'pending', dispensed_cents: 0,
      });
      expect(await walletBalance(customer.walletId)).toBe(98000);
    });

    test('confirming dispensed closes the row with no reversal', async () => {
      const customer = await makeCashOutCustomer();
      const res = await doCashOut(customer, 2000, `b3-co-dispensed-${customer.user.id}`);
      const txId = res.body.transaction.id;
      const confirmed = await doConfirm(txId, { status: 'dispensed', dispensedCents: 2000 });
      expect(confirmed.status).toBe(201);
      expect(confirmed.body).toMatchObject({ status: 'dispensed', dispensedCents: 2000, reversedCents: 0 });
      expect(confirmed.body.replayed).toBe(false);
      expect(await dispenseRow(txId)).toMatchObject({ status: 'dispensed', dispensed_cents: 2000 });
      expect(await reversalRows(txId)).toHaveLength(0);
      expect(await walletBalance(customer.walletId)).toBe(98000);
    });

    test('confirming failed reverses the full amount and records a critical incident', async () => {
      const customer = await makeCashOutCustomer();
      const res = await doCashOut(customer, 2000, `b3-co-failed-${customer.user.id}`);
      const txId = res.body.transaction.id;
      const confirmed = await doConfirm(txId, { status: 'failed', dispensedCents: 0 });
      expect(confirmed.status).toBe(201);
      expect(confirmed.body).toMatchObject({ status: 'failed', reversedCents: 2000 });
      const reversals = await reversalRows(txId);
      expect(reversals).toHaveLength(1);
      expect(reversals[0]).toMatchObject({ transaction_type: 'cash_out_reversal', status: 'posted' });
      expect(Number(reversals[0].amount_cents)).toBe(2000);
      expect(await walletBalance(customer.walletId)).toBe(100000);
      const { rows: [incident] } = await pool.query(
        `SELECT * FROM incident_log WHERE dedupe_key = $1`, [`credit-cash-out-dispense-failed:${txId}`],
      );
      expect(incident).toBeTruthy();
      expect(incident.severity).toBe('critical');
    });

    test('confirming partial reverses only the undispensed remainder', async () => {
      const customer = await makeCashOutCustomer();
      const res = await doCashOut(customer, 2000, `b3-co-partial-${customer.user.id}`);
      const txId = res.body.transaction.id;
      const confirmed = await doConfirm(txId, { status: 'partial', dispensedCents: 800 });
      expect(confirmed.status).toBe(201);
      expect(confirmed.body).toMatchObject({ status: 'partial', dispensedCents: 800, reversedCents: 1200 });
      const reversals = await reversalRows(txId);
      expect(reversals).toHaveLength(1);
      expect(Number(reversals[0].amount_cents)).toBe(1200);
      expect(await walletBalance(customer.walletId)).toBe(99200);
    });

    test('a second confirm replays without a second reversal', async () => {
      const customer = await makeCashOutCustomer();
      const res = await doCashOut(customer, 2000, `b3-co-replay-${customer.user.id}`);
      const txId = res.body.transaction.id;
      await doConfirm(txId, { status: 'failed', dispensedCents: 0 });
      const replay = await doConfirm(txId, { status: 'failed', dispensedCents: 0 });
      expect(replay.status).toBe(200);
      expect(replay.body.replayed).toBe(true);
      expect(replay.body).toMatchObject({ status: 'failed', reversedCents: 2000 });
      expect(await reversalRows(txId)).toHaveLength(1);
      expect(await walletBalance(customer.walletId)).toBe(100000);
    });

    test('RC-4: a dispense cannot be confirmed with no cashier shift open', async () => {
      const customer = await makeCashOutCustomer();
      const res = await doCashOut(customer, 1000, `b3-co-noshift-${customer.user.id}`);
      const txId = res.body.transaction.id;
      await pool.query(
        `UPDATE oxsteed_credit_kiosk_shifts SET status = 'closed', closed_at = NOW()
          WHERE device_id = $1 AND status = 'open'`,
        [kioskDevice.id],
      );
      await resetKioskLimiter(kioskDevice.id);
      const refused = await kioskPost(kioskDevice, kioskToken, `/cash-out/${txId}/confirm-dispense`,
        { status: 'dispensed', dispensedCents: 1000 });
      expect(refused.status).toBe(409);
      expect(refused.body.code).toBe('credit_kiosk_shift_required');
      expect(await dispenseRow(txId)).toMatchObject({ status: 'pending' });
      const confirmed = await doConfirm(txId, { status: 'dispensed', dispensedCents: 1000 });
      expect(confirmed.status).toBe(201);
      const { rows: [audit] } = await pool.query(
        `SELECT after_state FROM oxsteed_credit_audit_events
          WHERE action_type = 'credit.card.cash_out_dispense_confirmed' AND resource_id = $1`, [String(txId)],
      );
      expect(audit.after_state.confirmedUnderShiftId).toBeTruthy();
    });

    test('BO-10: Credit funded by a business can be spent but is held back from cash-out', async () => {
      const customer = await makeCashOutCustomer();
      const { rows: [business] } = await pool.query('SELECT id, user_id FROM businesses ORDER BY id LIMIT 1');
      await pool.query(
        `INSERT INTO oxsteed_credit_topups
           (customer_id, account_id, amount_cents, currency_code, status, idempotency_key, expires_at,
            funded_by_user_id, funded_by_business_id, funding_reason)
         VALUES ($1, $2, 95000, 'USD', 'completed', $3, NOW() + INTERVAL '1 day', $4, $5, 'BO-10 fixture')`,
        [customer.user.id, customer.walletId, `bo10-${customer.user.id}`, business.user_id, business.id],
      );
      // 100000 balance, 95000 of it business-funded: only 5000 is cashable.
      const tooMuch = await doCashOut(customer, 6000, `bo10-co-over-${customer.user.id}`);
      expect(tooMuch.status).toBe(409);
      expect(tooMuch.body.code).toBe('credit_business_funded_not_cashable');
      const ok = await doCashOut(customer, 5000, `bo10-co-ok-${customer.user.id}`);
      expect(ok.status).toBe(201);
    });

    test('another device cannot confirm a cash-out (404, never 403)', async () => {
      const customer = await makeCashOutCustomer();
      const res = await doCashOut(customer, 2000, `b3-co-wrongdev-${customer.user.id}`);
      const txId = res.body.transaction.id;
      const wrong = await doConfirm(txId, { status: 'dispensed', dispensedCents: 2000 }, otherDevice, otherToken);
      expect(wrong.status).toBe(404);
      expect(wrong.body.code).toBe('credit_kiosk_cash_out_not_found');
      expect(await dispenseRow(txId)).toMatchObject({ status: 'pending' });
    });

    test('a status/amount mismatch is 400', async () => {
      const customer = await makeCashOutCustomer();
      const res = await doCashOut(customer, 2000, `b3-co-bad-${customer.user.id}`);
      const txId = res.body.transaction.id;
      const bad = await doConfirm(txId, { status: 'failed', dispensedCents: 500 });
      expect(bad.status).toBe(400);
      expect(bad.body.code).toBe('credit_cash_out_dispense_invalid');
      expect(await dispenseRow(txId)).toMatchObject({ status: 'pending' });
      expect(await walletBalance(customer.walletId)).toBe(98000);
    });

    test('a pre-change cash-out with no dispense row is confirmable (lazy create)', async () => {
      const legacy = await seedLedgerTx({
        type: 'cash_out', status: 'posted', amountCents: 1500,
        debitAccountId: walletId, creditAccountId: treasuryId,
        referenceType: 'credit_kiosk_cash_out', referenceId: String(kioskDevice.id),
        metadata: { kioskDeviceId: String(kioskDevice.id), cardId, cardLast4: '4242' },
      });
      expect(await dispenseRow(legacy)).toBeNull();
      const confirmed = await doConfirm(legacy, { status: 'dispensed', dispensedCents: 1500 });
      expect(confirmed.status).toBe(201);
      expect(await dispenseRow(legacy)).toMatchObject({ status: 'dispensed', dispensed_cents: 1500 });
    });

    test('closeout: confirmed dispensed cash-out reconciles with the physical count', async () => {
      const customer = await makeCashOutCustomer();
      const shift = await openShiftWithCash(10000);
      const res = await doCashOut(customer, 2000, `b3-cl-pass-${customer.user.id}`);
      await doConfirm(res.body.transaction.id, { status: 'dispensed', dispensedCents: 2000 });
      const closed = await closeShift(shift.id, 8000);
      const item = reconciledItem(closed);
      expect(item.passed).toBe(true);
      expect(item.detail).toMatchObject({
        cashOutCents: 2000, netCashOutCents: 2000, confirmedDispensedCents: 2000,
        unconfirmedCount: 0, physicalCheckApplicable: true, physicalCheckPassed: true,
      });
    });

    test('closeout: an unconfirmed cash-out fails the dispense leg', async () => {
      const customer = await makeCashOutCustomer();
      const shift = await openShiftWithCash(10000);
      await doCashOut(customer, 1000, `b3-cl-unconf-${customer.user.id}`);
      const closed = await closeShift(shift.id, null);
      const item = reconciledItem(closed);
      expect(item.passed).toBe(false);
      expect(item.detail).toMatchObject({
        cashOutCents: 1000, netCashOutCents: 1000, confirmedDispensedCents: 0, unconfirmedCount: 1,
      });
      expect(closed.allPassed).toBe(false);
    });

    test('closeout: a physical-count mismatch fails even when the dispense leg agrees', async () => {
      const customer = await makeCashOutCustomer();
      const shift = await openShiftWithCash(10000);
      const res = await doCashOut(customer, 2000, `b3-cl-phys-${customer.user.id}`);
      await doConfirm(res.body.transaction.id, { status: 'dispensed', dispensedCents: 2000 });
      const closed = await closeShift(shift.id, 7000);
      const item = reconciledItem(closed);
      expect(item.passed).toBe(false);
      expect(item.detail).toMatchObject({
        unconfirmedCount: 0, confirmedDispensedCents: 2000,
        physicalCheckApplicable: true, physicalCheckPassed: false,
      });
    });

    test('closeout: a failed cash-out that was reversed keeps the physical math whole', async () => {
      const customer = await makeCashOutCustomer();
      const shift = await openShiftWithCash(10000);
      const res = await doCashOut(customer, 2000, `b3-cl-rev-${customer.user.id}`);
      await doConfirm(res.body.transaction.id, { status: 'failed', dispensedCents: 0 });
      const closed = await closeShift(shift.id, 10000);
      const item = reconciledItem(closed);
      expect(item.passed).toBe(true);
      expect(item.detail).toMatchObject({
        cashOutCents: 2000, reversedCents: 2000, netCashOutCents: 0,
        confirmedDispensedCents: 0, unconfirmedCount: 0, physicalCheckPassed: true,
      });
    });
  });
});
