'use strict';

/**
 * Slice B item 10 (RC-20): kiosk money moves only inside an open cashier
 * shift, and the shift records the staff member who opened and closed it.
 *
 * Repro (before the fix):
 *  - kioskCashOut / kioskRedeemCard move money with no open shift.
 *  - oxsteed_credit_kiosk_shifts has no cashier column; open/close are
 *    device-only.
 *
 * The money gate is tested at the controller level with the card service
 * mocked (the gate runs before any card/PIN/balance work). The cashier
 * identity is tested at the service level (open/close stamp the columns)
 * and at the controller level (open/close require a device staff session
 * for an identified team member).
 *
 * Runs against the shared credit_statement_test DB (explicit opt-in, same
 * pattern as credit25SliceA.settlementBusinessPartner.db.test.js).
 */

jest.unmock('pg');
jest.unmock('../db');
jest.unmock('../utils/transaction');

const databaseUrl = process.env.STATEMENT_TEST_DATABASE_URL;
const permitted = (() => {
  try {
    const u = new URL(databaseUrl);
    return ['postgres:', 'postgresql:'].includes(u.protocol)
      && ['127.0.0.1', 'localhost', '[::1]'].includes(u.hostname)
      && u.pathname === '/credit_statement_test';
  } catch { return false; }
})();
if (permitted) process.env.DATABASE_URL = databaseUrl;
const dbDescribe = permitted ? describe : describe.skip;

const crypto = require('crypto');

const mockCashOut = jest.fn(async () => ({ replayed: false, ok: true }));
const mockRedeem = jest.fn(async () => ({ replayed: false, ok: true }));
jest.mock('../services/oxsteedCreditCardService', () => ({
  cashOutWithCard: (...args) => mockCashOut(...args),
  redeemCardAtPartner: (...args) => mockRedeem(...args),
}));

jest.setTimeout(60000);

test('slice B kiosk-shift-gate DB suite requires explicit synthetic disposable database opt-in', () => {
  expect(permitted).toBe(Boolean(databaseUrl && permitted));
});

dbDescribe('Slice B RC-20: kiosk money needs an open shift; shifts name their cashier', () => {
  const runId = crypto.randomUUID().slice(0, 8);
  const ADMIN_ID = crypto.randomUUID();
  const CASHIER_ID = crypto.randomUUID();

  let pool;
  let restaurantId;
  let locationId;
  let deviceId;
  let device;

  const { kioskCashOut, kioskRedeemCard } = require('../controllers/oxsteedCreditCardController');
  const cashierCtrl = require('../controllers/creditKioskCashierController');
  const cashier = require('../services/creditKioskCashier');

  function fakeKioskReq({ body = {}, idempotencyKey = `slice-b-${runId}` } = {}) {
    const headers = { 'Idempotency-Key': idempotencyKey };
    return {
      body,
      ip: '127.0.0.1',
      correlationId: `slice-b-kiosk-${runId}`,
      creditKioskDevice: { id: deviceId },
      creditKioskRestaurantId: restaurantId,
      cashierKioskDevice: device,
      cashierKioskRestaurantId: restaurantId,
      // authenticateCashierKiosk sets this too (staff sessions resolve
      // against req.restaurantDevice).
      restaurantDevice: device,
      get: (name) => headers[name] || null,
    };
  }

  function callHandler(handler, req) {
    return new Promise((resolve, reject) => {
      const res = {
        statusCode: 200,
        body: null,
        status(code) { this.statusCode = code; return this; },
        json(payload) { this.body = payload; resolve(this); return this; },
      };
      handler(req, res, (err) => (err ? reject(err) : resolve(res)));
    });
  }

  beforeAll(async () => {
    pool = require('../db');
    await pool.query(
      `INSERT INTO users (id, email, password_hash, first_name, last_name, role, email_verified, is_active, totp_enabled)
       VALUES ($1, $2, 'x', 'Slice', 'Admin', 'super_admin', TRUE, TRUE, TRUE)`,
      [ADMIN_ID, `slice-b-admin-${runId}@example.invalid`],
    );
    // The cashier is the business owner, so the staff-session membership
    // recheck passes without a business_members row.
    await pool.query(
      `INSERT INTO users (id, email, password_hash, first_name, last_name, role, email_verified, is_active, totp_enabled)
       VALUES ($1, $2, 'x', 'Slice', 'Cashier', 'helper', TRUE, TRUE, TRUE)`,
      [CASHIER_ID, `slice-b-cashier-${runId}@example.invalid`],
    );
    const { rows: [business] } = await pool.query(
      `INSERT INTO businesses (user_id, business_name) VALUES ($1, $2) RETURNING id`,
      [CASHIER_ID, `Slice B Kiosk Business ${runId}`],
    );
    const { rows: [restaurant] } = await pool.query(
      `INSERT INTO food_restaurants (business_id, owner_user_id, display_name, status)
       VALUES ($1, $2, $3, 'active') RETURNING id`,
      [business.id, CASHIER_ID, `Slice B Kiosk ${runId}`],
    );
    restaurantId = restaurant.id;
    ({ rows: [{ id: locationId }] } = await pool.query(
      `SELECT id FROM restaurant_locations WHERE restaurant_id = $1 AND is_primary = TRUE`,
      [restaurantId],
    ));
    locationId = Number(locationId);
    const tokenHash = crypto.createHash('sha256').update(`slice-b-token-${runId}`).digest('hex');
    const { rows: [dev] } = await pool.query(
      `INSERT INTO restaurant_app_devices
         (restaurant_id, location_id, app_key, device_name, mode, status, config,
          device_token_hash, device_token_expires_at, paired_at)
       VALUES ($1, $2, 'credit_kiosk', 'Slice B kiosk', NULL, 'paired', '{}', $3, NOW() + INTERVAL '90 days', NOW())
       RETURNING *`,
      [restaurantId, locationId, tokenHash],
    );
    deviceId = dev.id;
    device = dev;
    // Migration 488: partner rows require an active administrator creator.
    await pool.query(
      `INSERT INTO oxsteed_credit_partners (restaurant_id, business_id, settlement_currency_code, status, created_by)
       VALUES ($1, $2, 'USD', 'active', $3)`,
      [restaurantId, business.id, ADMIN_ID],
    );
  });

  beforeEach(() => {
    mockCashOut.mockClear();
    mockRedeem.mockClear();
  });

  test('RC-20: cash-out with no open shift is refused and moves no money', async () => {
    const open = await cashier.getOpenShift(pool, deviceId);
    expect(open).toBeNull();
    await expect(callHandler(kioskCashOut, fakeKioskReq({
      body: { credential: 'x', pin: '0000', amountCents: 100, currencyCode: 'USD' },
    }))).rejects.toMatchObject({ code: 'credit_kiosk_shift_required' });
    expect(mockCashOut).not.toHaveBeenCalled();
  });

  test('RC-20: redeem with no open shift is refused and moves no money', async () => {
    await expect(callHandler(kioskRedeemCard, fakeKioskReq({
      body: { credential: 'x', pin: '0000', amountCents: 100, currencyCode: 'USD' },
    }))).rejects.toMatchObject({ code: 'credit_kiosk_shift_required' });
    expect(mockRedeem).not.toHaveBeenCalled();
  });

  test('RC-20: opening a shift without a staff session is refused', async () => {
    await expect(callHandler(cashierCtrl.openShift, fakeKioskReq({
      body: { locationId },
    }))).rejects.toMatchObject({ code: 'credit_kiosk_staff_session_required' });
  });

  test('RC-20: with an open shift, cash-out and redeem reach the card service; close stamps the closer', async () => {
    // Seed a device staff session for the cashier (PIN row + session row),
    // the way createDeviceStaffSession issues one after a PIN check.
    const pinDigest = crypto.createHash('sha256').update(`pin-${runId}`).digest('hex');
    const { rows: [pin] } = await pool.query(
      `INSERT INTO restaurant_staff_pins (restaurant_id, staff_user_id, staff_label, pin_hash, pin_digest, role_label, is_active, created_by, location_id)
       VALUES ($1, $2, 'Slice B Cashier', 'x', $3, 'cashier', TRUE, $2, $4) RETURNING id`,
      [restaurantId, CASHIER_ID, pinDigest, locationId],
    );
    const sessionToken = `slice-b-staff-session-${runId}`;
    const sessionHash = crypto.createHash('sha256').update(sessionToken).digest('hex');
    await pool.query(
      `INSERT INTO restaurant_staff_sessions (restaurant_id, device_id, staff_pin_id, staff_user_id, token_hash, created_by, last_activity_at, expires_at, metadata)
       VALUES ($1, $2, $3, $4, $5, $4, NOW(), NOW() + INTERVAL '1 hour', '{}')`,
      [restaurantId, deviceId, pin.id, CASHIER_ID, sessionHash],
    );
    const authedReq = () => {
      const req = fakeKioskReq({ body: { locationId } });
      const headers = { 'Idempotency-Key': `slice-b-${runId}`, 'X-Staff-Session': sessionToken };
      req.get = (name) => headers[name] || null;
      return req;
    };

    const opened = await callHandler(cashierCtrl.openShift, authedReq());
    expect(opened.statusCode).toBe(201);
    expect(String(opened.body.shift.openedByUserId)).toBe(String(CASHIER_ID));

    // Money now moves: the gate sees the open shift.
    await callHandler(kioskCashOut, fakeKioskReq({
      body: { credential: 'x', pin: '0000', amountCents: 100, currencyCode: 'USD' },
      idempotencyKey: `slice-b-cashout-${runId}`,
    }));
    expect(mockCashOut).toHaveBeenCalledTimes(1);
    await callHandler(kioskRedeemCard, fakeKioskReq({
      body: { credential: 'x', pin: '0000', amountCents: 100, currencyCode: 'USD' },
      idempotencyKey: `slice-b-redeem-${runId}`,
    }));
    expect(mockRedeem).toHaveBeenCalledTimes(1);

    // Close stamps the closer; the shift then gates money again.
    const shiftId = opened.body.shift.id;
    const closedReq = authedReq();
    closedReq.body = {};
    closedReq.params = { shiftId };
    const closed = await callHandler(cashierCtrl.closeShift, closedReq);
    expect(String(closed.body.shift.closedByUserId)).toBe(String(CASHIER_ID));
    expect(closed.body.shift.status).toBe('closed');

    await expect(callHandler(kioskCashOut, fakeKioskReq({
      body: { credential: 'x', pin: '0000', amountCents: 100, currencyCode: 'USD' },
      idempotencyKey: `slice-b-cashout-2-${runId}`,
    }))).rejects.toMatchObject({ code: 'credit_kiosk_shift_required' });
  });
});
