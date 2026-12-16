'use strict';
// PR #1042 fix round 6 DB regressions: circle rotation past round
// one, circle close refunds, pending-leg sweep verify-only on a
// live job, superseded refund reconcile. Money fails closed.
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
process.env.OXSTEED_CREDIT_MAX_TOTAL_ISSUANCE_CENTS = '999999999';
if (valid) { process.env.DATABASE_URL = TEST_URL; }

describeDb('credit wiring fix round 6', () => {
  jest.setTimeout(60000);
  let pool; let cashback; let stations; let credit; let jobCashback;
  let adminId;
  const tag = `fx6${Date.now()}`;
  let seq = 0;
  const mkUser = async (role = 'customer') => {
    seq += 1;
    const { rows } = await pool.query(
      `INSERT INTO users (email, password_hash, first_name, last_name, role)
       VALUES ($1,'x',$2,'Test',$3) RETURNING id`,
      [`${tag}-${seq}@example.invalid`, `U${seq}`, role]);
    return rows[0].id;
  };
  const seed = async (uid, amount, key) => credit.loadCustomerCredit({
    customerId: uid, amountCents: amount, currencyCode: 'USD',
    idempotencyKey: `${tag}-${key}`, actorUserId: adminId,
    reason: 'Test seed', referenceType: 'test_seed', referenceId: tag,
  });
  const balance = async (uid) => {
    const { rows } = await pool.query(
      `SELECT balance_cents FROM oxsteed_credit_accounts
        WHERE account_type='customer_wallet' AND customer_id=$1 AND currency_code='USD'`, [uid]);
    return rows[0] ? Number(rows[0].balance_cents) : 0;
  };

  beforeAll(async () => {
    pool = require('../db');
    cashback = require('../services/creditCashbackService');
    stations = require('../services/creditStationsService');
    credit = require('../services/oxsteedCreditService');
    jobCashback = require('../services/jobCashbackService');
    await pool.query(
      `INSERT INTO feature_flags (key, is_enabled) VALUES ('oxsteed_credit_enabled', TRUE)
       ON CONFLICT (key) DO UPDATE SET is_enabled=TRUE`).catch(() => null);
    await cashback.setConfig({ key: 'enabled', value: true, actorUserId: null });
    adminId = await mkUser('admin');
    process.env.OXSTEED_CREDIT_SERVICE_ADMIN_ID = adminId;
  });

  test('circle rotation continues past round one and payout retry replays', async () => {
    const [a, b, c] = [await mkUser(), await mkUser(), await mkUser()];
    for (const [i, uid] of [a, b, c].entries()) await seed(uid, 10000, `rot-${i}`);
    const circle = await stations.createCircle({
      name: `${tag} rotation`, currencyCode: 'USD', contributionMinor: 1000,
      createdBy: a, memberUserIds: [b, c, b], idempotencyKey: `${tag}-rot-create`,
    });
    await stations.acceptCircleInvite({ circleId: circle.id, userId: b });
    await stations.acceptCircleInvite({ circleId: circle.id, userId: c });
    const recipients = [];
    for (let cycle = 1; cycle <= 7; cycle += 1) {
      for (const uid of [a, b, c]) {
        await stations.circleContribute({
          circleId: circle.id, userId: uid,
          idempotencyKey: `${tag}-rot-${cycle}-${uid}`,
          expectedCycle: cycle, expectedAmountMinor: 1000,
        });
      }
      const payout = await stations.circlePayout({
        circleId: circle.id, actorUserId: a, expectedCycle: cycle,
      });
      recipients.push(payout.recipientUserId);
      const retry = await stations.circlePayout({
        circleId: circle.id, actorUserId: a, expectedCycle: cycle,
      });
      expect(retry.replay).toBe(true);
      expect(retry.payout.id).toBe(payout.payout.id);
    }
    // Creator-last (D-2253): invitees in creator order, creator last.
    expect(recipients).toEqual([b, c, a, b, c, a, b]);
    await expect(stations.circleContribute({
      circleId: circle.id, userId: a, idempotencyKey: `${tag}-rot-bad-amount`,
      expectedCycle: 8, expectedAmountMinor: 999,
    })).rejects.toMatchObject({ code: 'circle_amount_mismatch' });
    const view = await stations.getCircle({ circleId: circle.id, userId: b });
    expect(view.members).toHaveLength(3);
    expect(Number(view.circle.contribution_minor)).toBe(1000);
  });

  test('circle close after deadline refunds partial cycle, creator default cannot trap', async () => {
    const [a, b, c] = [await mkUser(), await mkUser(), await mkUser()];
    for (const [i, uid] of [a, b, c].entries()) await seed(uid, 10000, `close-${i}`);
    const circle = await stations.createCircle({
      name: `${tag} close`, currencyCode: 'USD', contributionMinor: 1000, cycleDays: 1,
      createdBy: a, memberUserIds: [b, c], idempotencyKey: `${tag}-close-create`,
    });
    await stations.acceptCircleInvite({ circleId: circle.id, userId: b });
    await stations.acceptCircleInvite({ circleId: circle.id, userId: c });
    for (const uid of [a, b, c]) {
      await stations.circleContribute({
        circleId: circle.id, userId: uid, idempotencyKey: `${tag}-close-1-${uid}`,
      });
    }
    await stations.circlePayout({ circleId: circle.id, actorUserId: a });
    // Creator defaults in cycle 2; b and c contributed.
    await stations.circleContribute({
      circleId: circle.id, userId: b, idempotencyKey: `${tag}-close-2-b`,
    });
    await stations.circleContribute({
      circleId: circle.id, userId: c, idempotencyKey: `${tag}-close-2-c`,
    });
    await expect(stations.closeCircle({ circleId: circle.id, actorUserId: b }))
      .rejects.toMatchObject({ code: 'circle_close_too_early' });
    await pool.query(
      `UPDATE credit_savings_circles SET created_at = NOW() - INTERVAL '3 days' WHERE id=$1`,
      [circle.id]);
    await pool.query(
      `UPDATE credit_savings_circle_entries SET created_at = NOW() - INTERVAL '3 days'
        WHERE circle_id=$1 AND kind='payout'`, [circle.id]);
    const beforeB = await balance(b);
    const beforeC = await balance(c);
    const closed = await stations.closeCircle({ circleId: circle.id, actorUserId: b });
    expect(closed.circle.status).toBe('closed');
    expect(closed.refunded).toHaveLength(2);
    expect(await balance(b)).toBe(beforeB + 1000);
    expect(await balance(c)).toBe(beforeC + 1000);
    const replay = await stations.closeCircle({ circleId: circle.id, actorUserId: b });
    expect(replay.replay).toBe(true);
    expect(await balance(b)).toBe(beforeB + 1000);
  });

  test('pending-leg sweep verifies old leg only, never releases replacement Credit hold', async () => {
    const client = await mkUser();
    const helper = await mkUser();
    const { rows: [job] } = await pool.query(
      `INSERT INTO jobs (client_id, assigned_helper_id, status, transaction_mode, metadata,
          title, description, payment_rail, settlement_currency, currency_code,
          job_value_cents, final_price_cents, platform_fee_cents, bonus_paid_minor)
       VALUES ($1,$2,'accepted','direct','{}'::jsonb,'Job','Desc','credit','USD','USD',
          10000,10000,1500,800) RETURNING id`, [client, helper]);
    const { rows: [pending] } = await pool.query(
      `INSERT INTO payments (job_id, payer_id, payee_id, stripe_payment_intent_id,
              amount, currency, status, charge_model, metadata)
       VALUES ($1,$2,$3,$4,92,'usd','canceled','direct',$5::jsonb) RETURNING id`,
      [job.id, client, helper, `pi_fx6_pending_${tag}`,
       JSON.stringify({ bonusLegRetirePending: true, canceledBy: 'rail_switch' })]);
    // Replacement Credit hold row (status held) must survive.
    const { rows: [hold] } = await pool.query(
      `INSERT INTO oxsteed_credit_holds (customer_id, amount_cents, currency_code, status, reference_type, reference_id)
       VALUES ($1,9200,'USD','held','job',$2) RETURNING id`,
      [client, String(job.id)]).catch(() => ({ rows: [null] }));
    let creditPaymentId = null;
    if (hold) {
      const { rows: [cp] } = await pool.query(
        `INSERT INTO job_credit_payments (job_id, credit_hold_id, status, amount_cents, currency_code)
         VALUES ($1,$2,'held',9200,'USD') RETURNING id`, [job.id, hold.id])
        .catch(() => ({ rows: [null] }));
      creditPaymentId = cp?.id || null;
    }
    const stripeClient = {
      paymentIntents: {
        retrieve: async () => ({ id: `pi_fx6_pending_${tag}`, status: 'canceled' }),
        cancel: async () => ({ id: `pi_fx6_pending_${tag}`, status: 'canceled' }),
      },
    };
    const legs = await jobCashback.releaseJobMoneyLegs(job.id, {
      stripeClient, verifyPendingOnly: true,
    });
    expect(legs.retired).toBe(true);
    const { rows: [after] } = await pool.query(
      'SELECT metadata FROM payments WHERE id=$1', [pending.id]);
    expect(after.metadata.bonusLegRetiredVerified).toBe(true);
    expect(after.metadata.bonusLegRetirePending).toBeUndefined();
    if (creditPaymentId) {
      const { rows: [cpAfter] } = await pool.query(
        'SELECT status FROM job_credit_payments WHERE id=$1', [creditPaymentId]);
      expect(cpAfter.status).toBe('held');
    }
  });

  test('superseded refund does not claw replacement earn', async () => {
    const client = await mkUser();
    const helper = await mkUser();
    const { rows: [job] } = await pool.query(
      `INSERT INTO jobs (client_id, assigned_helper_id, status, transaction_mode, metadata,
          title, description, payment_rail, settlement_currency, currency_code,
          job_value_cents, final_price_cents, platform_fee_cents, completed_at)
       VALUES ($1,$2,'completed','direct','{}'::jsonb,'Job','Desc','stripe','USD','USD',
          10000,10000,1500,NOW()) RETURNING id`, [client, helper]);
    await pool.query(
      `INSERT INTO payments (job_id, payer_id, payee_id, stripe_payment_intent_id,
              amount, currency, status, charge_model, refunded_amount, refunded_at, metadata)
       VALUES ($1,$2,$3,$4,100,'usd','refunded','direct',100,NOW(),'{}'::jsonb)`,
      [job.id, client, helper, `pi_fx6_old_${tag}`]);
    await pool.query(
      `INSERT INTO payments (job_id, payer_id, payee_id, stripe_payment_intent_id,
              amount, currency, status, charge_model, captured_at, metadata)
       VALUES ($1,$2,$3,$4,100,'usd','captured','direct',NOW(),$5::jsonb)`,
      [job.id, client, helper, `pi_fx6_new_${tag}`,
       JSON.stringify({ platform_fee_cents: 1500 })]);
    const reconcile = await jobCashback.reconcileJobRefund(job.id);
    expect(reconcile.skipped).toBe('no_refund');
  });
});
