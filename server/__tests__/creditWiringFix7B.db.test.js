'use strict';
// PR #1042 fix round 7 slice B DB regressions: second rail
// switch pending gate, precedence metadata, sweep replacement
// survival, intent rail/status gate, reauth marker strip, net
// bind, switch money-moved refusal, handback refund exactly
// once. Money fails closed.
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

describeDb('credit wiring fix round 7 slice B', () => {
  jest.setTimeout(60000);
  let pool; let railSwitch; let jobCashback; let paymentController;
  let stripeMock;
  const tag = `fx7b${Date.now()}`;
  let seq = 0;

  const mkUser = async (role = 'customer') => {
    seq += 1;
    const { rows } = await pool.query(
      `INSERT INTO users (email, password_hash, first_name, last_name, role, country)
       VALUES ($1,'x',$2,'Test',$3,'US') RETURNING id`,
      [`${tag}-${seq}@example.invalid`, `U${seq}`, role]);
    return rows[0].id;
  };
  const mkJob = async ({
    client, helper, rail = 'stripe', status = 'accepted', bonus = 800,
    value = 10000, metadata = {}, currency = 'USD',
  }) => {
    const { rows: [job] } = await pool.query(
      `INSERT INTO jobs (client_id, assigned_helper_id, status, transaction_mode, metadata,
          title, description, payment_rail, settlement_currency, currency_code,
          location_country_code, job_value, job_value_cents, final_price_cents,
          platform_fee_cents, bonus_paid_minor, bonus_spend_reference)
       VALUES ($1,$2,$3,'direct',$4::jsonb,'Job','Desc',$5,$6,$6,'US',$7,$8,$8,1500,$9,$10)
       RETURNING id`,
      [client, helper, status, JSON.stringify(metadata), rail, currency,
        value / 100, value, bonus, bonus > 0 ? 'job/x' : null]);
    return job.id;
  };
  const seedAllocation = async (userId, jobId, {
    amount = 800, restored = 0, currency = 'USD',
  } = {}) => {
    seq += 1;
    const { rows: [lot] } = await pool.query(
      `INSERT INTO credit_bonus_lots
         (user_id, currency_code, source, status, amount_minor, remaining_minor,
          idempotency_key, vested_at, metadata)
       VALUES ($1,$2,'cashback','vested',10000,$3,$4,NOW(),'{}'::jsonb) RETURNING id`,
      [userId, currency, 10000 - (amount - restored), `${tag}-lot-${seq}`]);
    await pool.query(
      `INSERT INTO credit_bonus_spend_allocations
         (lot_id, user_id, currency_code, amount_minor, restored_minor,
          reference_type, reference_id, spend_idempotency_key)
       VALUES ($1,$2,$3,$4,$5,'job',$6,$7)`,
      [lot.id, userId, currency, amount, restored, String(jobId),
        `bonus-tender:job:${jobId}`]);
    return lot.id;
  };
  const mkPayment = async (jobId, client, helper, {
    status = 'authorized', model = 'direct', metadata = {}, amount = 92,
    currency = 'usd', refunded = 0, capturedAt = null,
  } = {}) => {
    seq += 1;
    const { rows: [payment] } = await pool.query(
      `INSERT INTO payments (job_id, payer_id, payee_id, stripe_payment_intent_id,
              stripe_account_id, destination_account_id, amount, currency, status,
              charge_model, metadata, refunded_amount, captured_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11::jsonb,$12,$13) RETURNING id`,
      [jobId, client, helper, `pi_${tag}_${seq}`,
        model === 'direct' ? 'acct_test' : null,
        model === 'direct' ? null : 'acct_test',
        amount, currency, status, model, JSON.stringify(metadata),
        refunded, capturedAt]);
    return payment.id;
  };
  const mkSwitch = async (jobId, from, to, requestedBy) => {
    const { rows: [request] } = await pool.query(
      `INSERT INTO job_rail_switch_requests
         (job_id, from_rail, to_rail, requested_by, offline_ack_requester, expires_at)
       VALUES ($1,$2,$3,$4,true,NOW() + INTERVAL '48 hours') RETURNING id`,
      [jobId, from, to, requestedBy]);
    return request.id;
  };
  const jobRow = async (jobId) => (await pool.query(
    'SELECT * FROM jobs WHERE id = $1', [jobId])).rows[0];
  const paymentRow = async (id) => (await pool.query(
    'SELECT * FROM payments WHERE id = $1', [id])).rows[0];
  const allocation = async (jobId) => (await pool.query(
    `SELECT * FROM credit_bonus_spend_allocations
      WHERE reference_type = 'job' AND reference_id = $1 ORDER BY id DESC LIMIT 1`,
    [String(jobId)])).rows[0];

  beforeAll(async () => {
    process.env.FEATURE_PAYMENT_RAILS = 'true';
    process.env.FEATURE_RAIL_CREDIT = 'true';
    pool = require('../db');
    railSwitch = require('../services/paymentRails/railSwitch');
    jobCashback = require('../services/jobCashbackService');
    paymentController = require('../controllers/paymentController');
    stripeMock = require('stripe')();
    await require('../services/creditCashbackService')
      .setConfig({ key: 'enabled', value: true, actorUserId: null });
  });
  afterAll(() => { delete process.env.FEATURE_PAYMENT_RAILS; delete process.env.FEATURE_RAIL_CREDIT; });
  beforeEach(() => {
    delete stripeMock.paymentIntents.cancel;
    stripeMock.refunds.create.mockReset();
    stripeMock.paymentIntents.retrieve.mockReset();
  });

  test('precedence: switch stamps pending and deletes verified; second switch refused', async () => {
    const client = await mkUser(); const helper = await mkUser('helper');
    const jobId = await mkJob({ client, helper });
    await seedAllocation(client, jobId);
    const paymentId = await mkPayment(jobId, client, helper, {
      metadata: { bonusLegRetiredVerified: true },
    });
    const requestId = await mkSwitch(jobId, 'stripe', 'offline', client);
    const accepted = await railSwitch.respondToSwitch({
      jobId, requestId, user: { id: helper }, accept: true, offlineAck: true,
    });
    expect(accepted).toMatchObject({ status: 'accepted', rail: 'offline' });
    const payment = await paymentRow(paymentId);
    // The unparenthesized || ... - 'bonusLegRetiredVerified'
    // never deleted the marker; pending + verified together
    // made every later gate trust a leg still capturable.
    expect(payment.metadata.bonusLegRetirePending).toBe(true);
    expect(payment.metadata.bonusLegRetiredVerified).toBeUndefined();
    const job = await jobRow(jobId);
    expect(job.bonus_paid_minor).toBeNull();
    expect(job.metadata.bonusRestorePendingRailSwitch).toBeTruthy();
    expect(Number((await allocation(jobId)).restored_minor)).toBe(0);

    // Stripe->Offline pending ->Stripe: refuse accept retryable.
    const backId = await mkSwitch(jobId, 'offline', 'stripe', client);
    await expect(railSwitch.respondToSwitch({
      jobId, requestId: backId, user: { id: helper }, accept: true,
    })).rejects.toMatchObject({ code: 'bonus_leg_retire_pending', statusCode: 409 });
    expect((await jobRow(jobId)).payment_rail).toBe('offline');
  });

  test('second switch Stripe->Credit pending ->Offline refused', async () => {
    const client = await mkUser(); const helper = await mkUser('helper');
    const jobId = await mkJob({ client, helper, rail: 'credit' });
    await seedAllocation(client, jobId);
    await mkPayment(jobId, client, helper, {
      status: 'canceled',
      metadata: { canceledBy: 'rail_switch', bonusLegRetirePending: true },
    });
    const requestId = await mkSwitch(jobId, 'credit', 'offline', client);
    await expect(railSwitch.respondToSwitch({
      jobId, requestId, user: { id: helper }, accept: true, offlineAck: true,
    })).rejects.toMatchObject({ code: 'bonus_leg_retire_pending' });
    expect(Number((await allocation(jobId)).restored_minor)).toBe(0);
  });

  test('rail-pending sweep on a switched job verifies old leg only, replacement survives, no restore', async () => {
    const client = await mkUser(); const helper = await mkUser('helper');
    const jobId = await mkJob({
      client, helper, rail: 'stripe', bonus: null,
      metadata: { bonusRestorePendingRailSwitch: { reason: 'rail_switch_offline' } },
    });
    await seedAllocation(client, jobId);
    const oldId = await mkPayment(jobId, client, helper, {
      status: 'canceled',
      metadata: { canceledBy: 'rail_switch', bonusLegRetirePending: 'true' },
    });
    const replacementId = await mkPayment(jobId, client, helper, { status: 'authorized' });
    const stripeClient = {
      paymentIntents: {
        retrieve: async () => ({ status: 'canceled' }),
        cancel: async () => ({ status: 'canceled' }),
      },
    };
    const sweep = await jobCashback.sweepRailPendingRestores({ jobId, stripeClient });
    expect(sweep).toMatchObject({ scanned: 1, failed: 0 });
    const job = await jobRow(jobId);
    expect(job.metadata.bonusRestorePendingRailSwitch).toBeUndefined();
    expect((await paymentRow(replacementId)).status).toBe('authorized');
    const old = await paymentRow(oldId);
    expect(old.metadata.bonusLegRetiredVerified).toBe(true);
    expect(old.metadata.bonusLegRetirePending).toBeUndefined();
    // Tender stays bound to the replacement leg.
    expect(Number((await allocation(jobId)).restored_minor)).toBe(0);
  });

  test('rail-pending sweep offline restores and clears pending marker', async () => {
    const client = await mkUser(); const helper = await mkUser('helper');
    const jobId = await mkJob({
      client, helper, rail: 'offline', bonus: null,
      metadata: { bonusRestorePendingRailSwitch: { reason: 'rail_switch_offline' } },
    });
    const lotId = await seedAllocation(client, jobId);
    const oldId = await mkPayment(jobId, client, helper, {
      status: 'refunded', model: 'platform_hold', refunded: 92,
      metadata: {
        canceledBy: 'rail_switch', bonusLegRetirePending: true,
        bonusLegRetiredVerified: true,
      },
    });
    await pool.query(
      'UPDATE payments SET refunded_at = NOW() WHERE id = $1', [oldId]);
    const sweep = await jobCashback.sweepRailPendingRestores({ jobId });
    expect(sweep).toMatchObject({ scanned: 1, restored: 1, failed: 0 });
    expect(Number((await allocation(jobId)).restored_minor)).toBe(800);
    const { rows: [lot] } = await pool.query(
      'SELECT remaining_minor FROM credit_bonus_lots WHERE id = $1', [lotId]);
    expect(Number(lot.remaining_minor)).toBe(10000);
    const old = await paymentRow(oldId);
    expect(old.metadata.bonusLegRetirePending).toBeUndefined();
  });

  test('intent refused on credit, offline and published jobs', async () => {
    const client = await mkUser(); const helper = await mkUser('helper');
    const cases = [
      { rail: 'credit', status: 'accepted', code: 'payment_rail_mismatch' },
      { rail: 'offline', status: 'accepted', code: 'payment_rail_mismatch' },
      { rail: 'stripe', status: 'published', code: 'job_not_payable' },
    ];
    for (const c of cases) {
      const jobId = await mkJob({ client, helper, rail: c.rail, status: c.status });
      const err = await new Promise((resolve) => {
        paymentController.createPaymentIntent(
          { body: { job_id: jobId }, user: { id: client } },
          { status: () => ({ json: () => resolve(null) }), json: () => resolve(null) },
          resolve);
      });
      expect(err?.code).toBe(c.code);
    }
  });

  test('switch accept serializes on the job lock (intent race gate)', async () => {
    const client = await mkUser(); const helper = await mkUser('helper');
    const jobId = await mkJob({ client, helper });
    await seedAllocation(client, jobId);
    const paymentId = await mkPayment(jobId, client, helper);
    const requestId = await mkSwitch(jobId, 'stripe', 'offline', client);
    const locker = await pool.connect();
    try {
      await locker.query('BEGIN');
      await locker.query('SELECT id FROM jobs WHERE id = $1 FOR UPDATE', [jobId]);
      let settled = false;
      const pending = railSwitch.respondToSwitch({
        jobId, requestId, user: { id: helper }, accept: true, offlineAck: true,
      }).then((r) => { settled = true; return r; });
      await new Promise((r) => setTimeout(r, 300));
      expect(settled).toBe(false);
      await locker.query('ROLLBACK');
      const accepted = await pending;
      expect(accepted.status).toBe('accepted');
    } finally {
      locker.release();
    }
    expect((await paymentRow(paymentId)).metadata.bonusLegRetirePending).toBe(true);
  });

  test('reauth finalize strips retire markers from the replacement leg', async () => {
    const client = await mkUser(); const helper = await mkUser('helper');
    const jobId = await mkJob({ client, helper });
    await seedAllocation(client, jobId);
    const paymentId = await mkPayment(jobId, client, helper, {
      metadata: {
        bonus_paid_minor: 800, platform_fee_cents: 1500,
        bonusLegRetirePending: true, bonusLegRetiredVerified: true,
        canceledBy: 'rail_switch',
      },
    });
    seq += 1;
    const { rows: [attempt] } = await pool.query(
      `INSERT INTO job_payment_reauthorizations
         (job_id, payment_id, requested_by, method, kind, status, attempt,
          amount_cents, previous_authorized_cents, stripe_payment_intent_id,
          stripe_account_id, previous_payment_intent_id, expires_at, charge_model)
       VALUES ($1,$2,$3,'card','replacement','pending',1,9200,9200,$4,'acct_test',$5,
               NOW() + INTERVAL '24 hours','direct') RETURNING *`,
      [jobId, paymentId, client, `pi_${tag}_reauth_${seq}`, `pi_${tag}_old_${seq}`]);
    const reauth = require('../services/jobPaymentReauthorizationService');
    const tx = await pool.connect();
    try {
      await tx.query('BEGIN');
      const finalized = await reauth.finalizeAuthorizedInTransaction(
        tx, attempt,
        { id: attempt.stripe_payment_intent_id, status: 'requires_capture', amount_capturable: 9200 },
        {});
      expect(finalized.attempt.status).toBe('authorized');
      await tx.query('COMMIT');
    } catch (err) {
      await tx.query('ROLLBACK');
      throw err;
    } finally { tx.release(); }
    const payment = await paymentRow(paymentId);
    expect(payment.stripe_payment_intent_id).toBe(attempt.stripe_payment_intent_id);
    expect(payment.metadata.bonusLegRetirePending).toBeUndefined();
    expect(payment.metadata.bonusLegRetiredVerified).toBeUndefined();
    expect(payment.metadata.canceledBy).toBeUndefined();
    expect(payment.metadata.bonus_paid_minor).toBe(800);
  });

  test('net bind after full restore binds zero and rewrites stamp; switch below bonus refused', async () => {
    const client = await mkUser(); const helper = await mkUser('helper');
    const jobId = await mkJob({ client, helper });
    await seedAllocation(client, jobId, { restored: 800 });
    const { bindNetJobBonus } = require('../services/jobBonusNet');
    const tx = await pool.connect();
    try {
      await tx.query('BEGIN');
      const { rows: [job] } = await tx.query(
        'SELECT * FROM jobs WHERE id = $1 FOR UPDATE', [jobId]);
      const bound = await bindNetJobBonus(tx, {
        job, currencyCode: 'USD', capMinor: 9950,
      });
      expect(bound.boundMinor).toBe(0);
      await tx.query('COMMIT');
    } finally { tx.release(); }
    expect(Number((await jobRow(jobId)).bonus_paid_minor)).toBe(0);

    const job2 = await mkJob({ client, helper, value: 700, bonus: 800 });
    await seedAllocation(client, job2);
    const requestId = await mkSwitch(job2, 'stripe', 'credit', helper);
    await expect(railSwitch.respondToSwitch({
      jobId: job2, requestId, user: { id: client }, accept: true,
    })).rejects.toMatchObject({ code: 'rail_switch_below_bonus_tender' });
  });

  test('switch refused when money already moved (captured, confirmed offline)', async () => {
    const client = await mkUser(); const helper = await mkUser('helper');
    const jobId = await mkJob({ client, helper });
    await mkPayment(jobId, client, helper, {
      status: 'captured', capturedAt: new Date(),
    });
    const requestId = await mkSwitch(jobId, 'stripe', 'offline', client);
    await expect(railSwitch.respondToSwitch({
      jobId, requestId, user: { id: helper }, accept: true, offlineAck: true,
    })).rejects.toMatchObject({ code: 'rail_switch_money_moved' });

    const job2 = await mkJob({ client, helper, rail: 'offline', bonus: 0 });
    await pool.query(
      `INSERT INTO offline_payment_confirmations
         (job_id, amount_minor, currency, customer_confirmed_at)
       VALUES ($1,10000,'USD',NOW())`, [job2]);
    const request2 = await mkSwitch(job2, 'offline', 'stripe', client);
    await expect(railSwitch.respondToSwitch({
      jobId: job2, requestId: request2, user: { id: helper }, accept: true,
    })).rejects.toMatchObject({ code: 'rail_switch_money_moved' });
  });

  test('handback refund then switch: refund and restore exactly once, canonical key', async () => {
    const client = await mkUser(); const helper = await mkUser('helper');
    const jobId = await mkJob({ client, helper });
    await seedAllocation(client, jobId);
    const paymentId = await mkPayment(jobId, client, helper, {
      model: 'platform_hold',
    });
    stripeMock.refunds.create.mockResolvedValue({ id: 're_test', status: 'succeeded' });
    const { handBack } = require('../services/jobHandbackService');
    const out = await handBack(helper, jobId, { reasonCode: 'schedule_conflict' });
    expect(out.jobId).toBe(jobId);
    expect(stripeMock.refunds.create).toHaveBeenCalledTimes(1);
    expect(stripeMock.refunds.create.mock.calls[0][1].idempotencyKey)
      .toBe(`payment-hold-release:${paymentId}`);
    let payment = await paymentRow(paymentId);
    expect(payment.status).toBe('refunded');
    expect(payment.metadata.bonusLegRetiredVerified).toBe(true);
    // Tender stays bound for the re-hire.
    expect(Number((await allocation(jobId)).restored_minor)).toBe(0);

    // Re-hire on Stripe, then switch offline: the refunded leg
    // is proven retired, no second refund, restore lands once.
    await pool.query(
      `UPDATE jobs SET status = 'accepted', assigned_helper_id = $2,
              payment_rail = 'stripe' WHERE id = $1`, [jobId, helper]);
    const requestId = await mkSwitch(jobId, 'stripe', 'offline', client);
    const accepted = await railSwitch.respondToSwitch({
      jobId, requestId, user: { id: helper }, accept: true, offlineAck: true,
    });
    expect(accepted.status).toBe('accepted');
    expect(stripeMock.refunds.create).toHaveBeenCalledTimes(1);
    expect(Number((await allocation(jobId)).restored_minor)).toBe(800);
    payment = await paymentRow(paymentId);
    expect(payment.metadata.bonusLegRetirePending).toBeUndefined();
  });

  test('cancelled sweep restores with cleared stamp', async () => {
    const client = await mkUser(); const helper = await mkUser('helper');
    const jobId = await mkJob({
      client, helper, status: 'cancelled', bonus: null,
    });
    await seedAllocation(client, jobId);
    const sweep = await jobCashback.sweepCancelledRestores({ jobId });
    expect(sweep).toMatchObject({ scanned: 1, restored: 1, failed: 0 });
    expect(Number((await allocation(jobId)).restored_minor)).toBe(800);
  });

  test('applyChargeRefund exponent and marker completion (JPY)', async () => {
    const client = await mkUser(); const helper = await mkUser('helper');
    const jobId = await mkJob({ client, helper, currency: 'JPY', bonus: 0 });
    const paymentId = await mkPayment(jobId, client, helper, {
      status: 'canceled', model: 'platform_hold', amount: 8000, currency: 'jpy',
      metadata: { canceledBy: 'rail_switch', bonusLegRetirePending: true },
    });
    const payment = await paymentRow(paymentId);
    const { applyChargeRefund } = require('../services/paymentRefundStateService');
    const { rows } = await applyChargeRefund(pool, {
      id: `ch_${tag}`, amount: 8000, amount_refunded: 8000, currency: 'jpy',
      payment_intent: payment.stripe_payment_intent_id,
    });
    expect(rows).toHaveLength(1);
    const after = await paymentRow(paymentId);
    expect(after.status).toBe('refunded');
    expect(Number(after.refunded_amount)).toBe(8000);
    expect(after.metadata.bonusLegRetiredVerified).toBe(true);
    expect(after.metadata.bonusLegRetirePending).toBeUndefined();
  });

  test('parked: fresh spend after full restore replays zero, balance intact', async () => {
    const client = await mkUser(); const helper = await mkUser('helper');
    const jobId = await mkJob({ client, helper, bonus: 0 });
    seq += 1;
    await pool.query(
      `INSERT INTO credit_bonus_lots
         (user_id, currency_code, source, status, amount_minor, remaining_minor,
          idempotency_key, vested_at, metadata)
       VALUES ($1,'USD','cashback','vested',5000,5000,$2,NOW(),'{}'::jsonb)`,
      [client, `${tag}-park-${seq}`]);
    const tender = require('../services/bonusTenderService');
    const first = await tender.spendBonusTender({
      userId: client, currencyCode: 'USD', amountMinor: 800,
      referenceType: 'job', referenceId: jobId,
    });
    expect(first.spentMinor).toBe(800);
    await tender.restoreBonusTenderFull({
      userId: client, currencyCode: 'USD', referenceType: 'job',
      referenceId: String(jobId), reason: 'rail_switch_offline',
    });
    const again = await tender.spendBonusTender({
      userId: client, currencyCode: 'USD', amountMinor: 800,
      referenceType: 'job', referenceId: jobId,
    });
    expect(again.spentMinor).toBe(0);
    const bal = await require('../services/creditCashbackService')
      .bonusBalance(pool, client, 'USD');
    expect(bal.spendableMinor).toBe(5000);
  });
});
