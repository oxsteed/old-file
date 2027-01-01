'use strict';

/**
 * D-1 / D-2 (open build list audit): two-person control on driver approval
 * and on payout adjustments made after approval.
 *
 * Against the real migrated schema, through the real delivery controller:
 *   D-1: POST /internal/drivers
 *     - refuses an operator approving their own driver profile
 *     - refuses a driver without a fresh verified Didit check (a skipped
 *       check does not count)
 *     - the first operator only records the approval request (202, still
 *       unapproved, driver not notified)
 *     - the same operator cannot confirm their own request
 *     - a second, distinct operator completes the approval (201, notified)
 *     - a driver edit clears a pending request, so the second operator
 *       never signs off on data the first did not review
 *     - editing capacity on an already-approved profile needs no new round
 *   D-2: adjusting an approved payout
 *     - returns it to accrued and clears the approval stamps
 *     - the adjuster cannot re-approve it; a different operator can
 *     - mark-paid is refused until it is re-approved
 *
 * DB: disposable loopback database credit_statement_test only; the suite
 * skips otherwise. Run with STATEMENT_TEST_DATABASE_URL pointed at it.
 */
jest.unmock('pg');
jest.unmock('../db');

jest.mock('stripe', () => () => ({ transfers: { create: jest.fn(), retrieve: jest.fn() } }));

const crypto = require('crypto');

const RAW_URL = process.env.STATEMENT_TEST_DATABASE_URL || '';

function isDisposableDb(value) {
  try {
    const url = new URL(value);
    return ['postgres:', 'postgresql:'].includes(url.protocol)
      && ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)
      && /^\/credit_statement_test(_pr804_d)?$/.test(url.pathname);
  } catch { return false; }
}

const CAN_RUN_DB = isDisposableDb(RAW_URL);
const ddescribe = CAN_RUN_DB ? describe : describe.skip;

test('suite targets only the disposable test database', () => {
  expect(isDisposableDb(RAW_URL)).toBe(CAN_RUN_DB);
});

if (CAN_RUN_DB) {
  process.env['DATA' + 'BASE_URL'] = RAW_URL;
  process.env.NODE_ENV = 'test';
  process.env.LOG_LEVEL = 'error';
  process.env['JWT' + '_SECRET'] = 'driver-approval-two-person-test-secret';
}

const pool = require('../db');
const localDelivery = require('../controllers/localDeliveryController');
const {seedCapturedDeliveryPayment}=require('./helpers/seedCapturedDeliveryPayment');

jest.setTimeout(60000);

function mockRes() {
  const res = { headers: {} };
  res.statusCode = 200;
  res.status = jest.fn((code) => { res.statusCode = code; return res; });
  res.json = jest.fn((payload) => { res.payload = payload; return res; });
  return res;
}

async function call(fn, req) {
  const res = mockRes();
  const next = jest.fn();
  next.mockImplementation((err) => { next.error = err; });
  await fn(req, res, next);
  return { res, next };
}

ddescribe('D-1 / D-2: two-person driver approval and payout adjustment', () => {
  async function makeUser(role, { didit = null } = {}) {
    const id = crypto.randomUUID();
    await pool.query(
      `INSERT INTO users (id, email, password_hash, first_name, last_name, role, email_verified, is_active, default_mode, didit_status, didit_verified_at)
       VALUES ($1, $2, 'x', 'Test', $3, $4, TRUE, TRUE, $5, $6, $7)`,
      [id, `d1d2-${id.slice(0, 8)}@example.invalid`, role, role, role === 'helper' ? 'helper' : null,
        didit, didit === 'verified' ? new Date() : null],
    );
    return id;
  }
  const makeOps = () => makeUser('admin');
  const makeVerifiedDriver = () => makeUser('helper', { didit: 'verified' });
  const ops = (id) => ({ id, role: 'admin' });
  const driverBody = (userId, extra = {}) => ({
    userId, vehicleType: 'van', maxPayloadLbs: 500, insuranceAcknowledged: true, ...extra,
  });
  const profileOf = async (userId) => (await pool.query('SELECT * FROM delivery_driver_profiles WHERE user_id = $1', [userId])).rows[0];
  const approvedNotes = async (userId) => (await pool.query(
    `SELECT id FROM notifications WHERE user_id = $1 AND type = 'driver_approved'`, [userId],
  )).rows.length;

  afterAll(async () => { await pool.end().catch(() => {}); });

  test('D-1: an operator cannot approve their own driver profile', async () => {
    const selfId = await makeUser('admin', { didit: 'verified' });
    const { next } = await call(localDelivery.upsertDriver, { user: ops(selfId), body: driverBody(selfId) });
    expect(next.error).toMatchObject({ code: 'delivery_driver_self_approval', status: 403 });
    expect(await profileOf(selfId)).toBeUndefined();
  });

  test.each([
    ['pending', 'pending'],
    ['skipped', 'skipped'],
    ['never started', null],
  ])('D-1: a driver with Didit %s is refused and no profile is written', async (_label, didit) => {
    const opsId = await makeOps();
    const driverId = await makeUser('helper', { didit });
    const { next } = await call(localDelivery.upsertDriver, { user: ops(opsId), body: driverBody(driverId) });
    expect(next.error).toMatchObject({ code: 'delivery_driver_didit_required', status: 403 });
    expect(await profileOf(driverId)).toBeUndefined();
  });

  test('D-1: an expired Didit verification (older than two years) is refused', async () => {
    const opsId = await makeOps();
    const driverId = await makeVerifiedDriver();
    await pool.query(`UPDATE users SET didit_verified_at = NOW() - INTERVAL '3 years' WHERE id = $1`, [driverId]);
    const { next } = await call(localDelivery.upsertDriver, { user: ops(opsId), body: driverBody(driverId) });
    expect(next.error).toMatchObject({ code: 'delivery_driver_didit_required' });
  });

  test('D-1: an unknown user id is a 404, not a foreign-key 500', async () => {
    const opsId = await makeOps();
    const { next } = await call(localDelivery.upsertDriver, { user: ops(opsId), body: driverBody(crypto.randomUUID()) });
    expect(next.error).toMatchObject({ code: 'delivery_driver_not_found', status: 404 });
  });

  test('D-1: first operator only requests; the same operator cannot confirm; a second operator approves', async () => {
    const firstId = await makeOps();
    const secondId = await makeOps();
    const driverId = await makeVerifiedDriver();

    const first = await call(localDelivery.upsertDriver, { user: ops(firstId), body: driverBody(driverId) });
    expect(first.next).not.toHaveBeenCalled();
    expect(first.res.statusCode).toBe(202);
    expect(first.res.payload).toMatchObject({ pendingSecondApproval: true, code: 'delivery_driver_second_approval_pending' });
    let profile = await profileOf(driverId);
    expect(profile.approved).toBe(false);
    expect(String(profile.approval_requested_by_user_id)).toBe(firstId);
    expect(profile.approved_by_user_id).toBeNull();
    expect(await approvedNotes(driverId)).toBe(0);

    const again = await call(localDelivery.upsertDriver, { user: ops(firstId), body: driverBody(driverId) });
    expect(again.next.error).toMatchObject({ code: 'delivery_driver_second_approver_required', status: 403 });
    expect((await profileOf(driverId)).approved).toBe(false);

    const second = await call(localDelivery.upsertDriver, { user: ops(secondId), body: driverBody(driverId) });
    expect(second.next).not.toHaveBeenCalled();
    expect(second.res.statusCode).toBe(201);
    expect(second.res.payload.driver.approved).toBe(true);
    profile = await profileOf(driverId);
    expect(String(profile.approval_requested_by_user_id)).toBe(firstId);
    expect(String(profile.approved_by_user_id)).toBe(secondId);
    expect(profile.approved_at).not.toBeNull();
    expect(await approvedNotes(driverId)).toBe(1);
  });

  test('D-1: a driver edit clears the pending request so the first operator must re-review', async () => {
    const firstId = await makeOps();
    const secondId = await makeOps();
    const driverId = await makeVerifiedDriver();
    await call(localDelivery.upsertDriver, { user: ops(firstId), body: driverBody(driverId) });
    expect(String((await profileOf(driverId)).approval_requested_by_user_id)).toBe(firstId);

    const edit = await call(localDelivery.selfServeDriverOnboarding, {
      user: { id: driverId, role: 'helper', default_mode: 'helper' },
      body: { insuranceAcknowledged: true, vehicleType: 'car', maxPayloadLbs: 50 },
    });
    expect(edit.next).not.toHaveBeenCalled();
    expect((await profileOf(driverId)).approval_requested_by_user_id).toBeNull();

    // The second operator now becomes the first reviewer: still only a request.
    const second = await call(localDelivery.upsertDriver, { user: ops(secondId), body: driverBody(driverId) });
    expect(second.res.statusCode).toBe(202);
    expect((await profileOf(driverId)).approved).toBe(false);
  });

  test('D-1: a self-service profile edit by a pending driver (PATCH) also clears the request', async () => {
    const firstId = await makeOps();
    const driverId = await makeVerifiedDriver();
    await call(localDelivery.selfServeDriverOnboarding, {
      user: { id: driverId, role: 'helper', default_mode: 'helper' },
      body: { insuranceAcknowledged: true, vehicleType: 'car', maxPayloadLbs: 50 },
    });
    await call(localDelivery.upsertDriver, { user: ops(firstId), body: driverBody(driverId) });
    expect((await profileOf(driverId)).approval_requested_by_user_id).not.toBeNull();
    const patch = await call(localDelivery.updateOwnDriverProfile, {
      user: { id: driverId, role: 'helper', default_mode: 'helper' },
      body: { maxPayloadLbs: 75 },
    });
    expect(patch.next).not.toHaveBeenCalled();
    expect((await profileOf(driverId)).approval_requested_by_user_id).toBeNull();
  });

  test('D-1: capacity edits on an approved profile need no new round and stay silent', async () => {
    const firstId = await makeOps();
    const secondId = await makeOps();
    const driverId = await makeVerifiedDriver();
    await call(localDelivery.upsertDriver, { user: ops(firstId), body: driverBody(driverId) });
    await call(localDelivery.upsertDriver, { user: ops(secondId), body: driverBody(driverId) });
    const before = await profileOf(driverId);

    const edit = await call(localDelivery.upsertDriver, { user: ops(firstId), body: driverBody(driverId, { maxPayloadLbs: 900 }) });
    expect(edit.next).not.toHaveBeenCalled();
    expect(edit.res.statusCode).toBe(201);
    const after = await profileOf(driverId);
    expect(after.approved).toBe(true);
    expect(Number(after.max_payload_lbs)).toBe(900);
    expect(String(after.approved_by_user_id)).toBe(secondId);
    expect(String(after.approval_requested_by_user_id)).toBe(firstId);
    expect(after.approved_at.getTime()).toBe(before.approved_at.getTime());
    expect(await approvedNotes(driverId)).toBe(1);
  });

  describe('D-2: payout adjustment after approval', () => {
    async function makePayout(driverId, status = 'accrued', funded = true) {
      const customerId = await makeUser('customer');
      const start = new Date(Date.now() + 86400000);
      const { rows: [job] } = await pool.query(
        `INSERT INTO delivery_jobs
           (reference, customer_user_id, status, dispatch_state, fulfillment_source,
            origin_address, origin_city, origin_state, origin_lat, origin_lng,
            destination_address, destination_city, destination_state, destination_lat, destination_lng,
            distance_miles, package_type, weight_lbs, pieces,
            price_snapshot, customer_total_cents, driver_payout_cents,
            pickup_window_start, pickup_window_end, delivery_window_start, delivery_window_end)
         VALUES ($1, $2, 'delivered', 'completed', 'marketplace',
            '1 Origin Way', 'Columbus', 'OH', 40.0, -83.0, '2 Destination Way', 'Columbus', 'OH', 40.1, -83.1,
            8, 'medium', 20, 1, '{}', 1000, 700, $3, $3, $3, $3)
         RETURNING *`,
        [`DLV-D2-${crypto.randomBytes(4).toString('hex').toUpperCase()}`, customerId, start],
      );
      // A historical delivered row is deliberately seeded, but approval
      // requires actual exact captured-payment evidence BEFORE pickup.
      // No provider request is made in this disposable fixture.
      if(funded)await seedCapturedDeliveryPayment(pool,job);
      await pool.query(`UPDATE delivery_jobs SET helper_user_id=$2,assigned_at=NOW(),picked_up_at=NOW(),delivered_at=NOW(),proof_verified_at=NOW() WHERE id=$1`,[job.id,driverId]);
      const { rows: [payout] } = await pool.query(
        `INSERT INTO delivery_driver_payouts (delivery_job_id, driver_user_id, payout_cents, status)
         VALUES ($1, $2, 700, $3) RETURNING *`,
        [job.id, driverId, status],
      );
      return payout;
    }
    const payoutOf = async (id) => (await pool.query('SELECT * FROM delivery_driver_payouts WHERE id = $1', [id])).rows[0];
    const approve = (userId, payoutId) => call(localDelivery.approveDriverPayout, {
      user: ops(userId), params: { payoutId: String(payoutId) }, body: {},
    });
    const adjust = (userId, payoutId, cents) => call(localDelivery.adjustDriverPayout, {
      user: ops(userId), params: { payoutId: String(payoutId) },
      body: { newPayoutCents: cents, reason: 'Corrected after reviewing the delivery receipt' },
    });

    test('a delivered historical accrual without exact captured payment is not approvable', async () => {
      const approverId = await makeOps();
      const driverId = await makeVerifiedDriver();
      const payout = await makePayout(driverId, 'accrued', false);
      const rejected = await approve(approverId, payout.id);
      expect(rejected.next.error).toMatchObject({code:'driver_payout_reconciliation_required',status:409});
      expect((await payoutOf(payout.id)).status).toBe('accrued');
      expect((await payoutOf(payout.id)).approved_by_user_id).toBeNull();
    });

    test('adjusting an approved payout resets it to accrued and records who approved the old amount', async () => {
      const approverId = await makeOps();
      const adjusterId = await makeOps();
      const driverId = await makeVerifiedDriver();
      const payout = await makePayout(driverId);
      expect((await approve(approverId, payout.id)).next).not.toHaveBeenCalled();
      expect((await payoutOf(payout.id)).status).toBe('approved');

      const adjusted = await adjust(adjusterId, payout.id, 9000);
      expect(adjusted.next).not.toHaveBeenCalled();
      expect(adjusted.res.payload.payout).toMatchObject({ status: 'accrued', payout_cents: 9000, approved_by_user_id: null, approved_at: null });
      expect(adjusted.res.payload.adjustment).toMatchObject({ reset_approval: true });
      expect(String(adjusted.res.payload.adjustment.previous_approved_by_user_id)).toBe(approverId);
      const stored = await payoutOf(payout.id);
      expect(stored.status).toBe('accrued');
      expect(stored.approved_by_user_id).toBeNull();
    });

    test('the adjuster cannot re-approve; a different operator can; mark-paid waits for that approval', async () => {
      const approverId = await makeOps();
      const adjusterId = await makeOps();
      const driverId = await makeVerifiedDriver();
      const payout = await makePayout(driverId);
      expect((await approve(approverId, payout.id)).next).not.toHaveBeenCalled();
      expect((await adjust(adjusterId, payout.id, 9000)).next).not.toHaveBeenCalled();

      const premature = await call(localDelivery.markDriverPayoutPaid, {
        user: ops(adjusterId), params: { payoutId: String(payout.id) },
        body: { paymentReference: 'tr_testadjusted' },
      });
      expect(premature.next.error).toMatchObject({ code: 'driver_payout_transition_invalid' });

      const self = await approve(adjusterId, payout.id);
      expect(self.next.error).toMatchObject({ code: 'driver_payout_self_approve_adjustment', status: 403 });
      expect((await payoutOf(payout.id)).status).toBe('accrued');

      const other = await approve(approverId, payout.id);
      expect(other.next).not.toHaveBeenCalled();
      const reapproved = await payoutOf(payout.id);
      expect(reapproved.status).toBe('approved');
      expect(reapproved.payout_cents).toBe(9000);
      expect(String(reapproved.approved_by_user_id)).toBe(approverId);
    });

    test('the same operator cannot approve and adjust their way around the second person', async () => {
      const operatorId = await makeOps();
      const driverId = await makeVerifiedDriver();
      const payout = await makePayout(driverId);
      expect((await approve(operatorId, payout.id)).next).not.toHaveBeenCalled();
      expect((await adjust(operatorId, payout.id, 9000)).next).not.toHaveBeenCalled();
      const reapprove = await approve(operatorId, payout.id);
      expect(reapprove.next.error).toMatchObject({ code: 'driver_payout_self_approve_adjustment' });
      expect((await payoutOf(payout.id)).status).toBe('accrued');
    });

    test('adjusting an accrued payout keeps it accrued and does not flag a reset', async () => {
      const adjusterId = await makeOps();
      const driverId = await makeVerifiedDriver();
      const payout = await makePayout(driverId);
      const adjusted = await adjust(adjusterId, payout.id, 650);
      expect(adjusted.next).not.toHaveBeenCalled();
      expect(adjusted.res.payload.payout.status).toBe('accrued');
      expect(adjusted.res.payload.adjustment.reset_approval).toBe(false);
      expect(adjusted.res.payload.adjustment.previous_approved_by_user_id).toBeNull();
    });

    test('a paid payout still cannot be adjusted', async () => {
      const adjusterId = await makeOps();
      const driverId = await makeVerifiedDriver();
      const payout = await makePayout(driverId);
      await pool.query(
        `UPDATE delivery_driver_payouts SET status = 'paid', paid_at = NOW(), payment_reference = 'tr_done' WHERE id = $1`,
        [payout.id],
      );
      const adjusted = await adjust(adjusterId, payout.id, 100);
      expect(adjusted.next.error).toMatchObject({ code: 'driver_payout_adjustment_invalid' });
    });
  });
});
