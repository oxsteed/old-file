'use strict';
// Group 4 rest (item 184): replacement handoff (helper hands a hired job back before it starts).
const raw = process.env.ACCESS_TEST_DATABASE_URL;
if (raw) {
  const parsed = new URL(raw);
  if (!['127.0.0.1', 'localhost'].includes(parsed.hostname)
    || !/^\/(credit_statement_test|pa_g\d+)$/.test(parsed.pathname)) throw new Error('Disposable database required');
  process.env.DATABASE_URL = raw;
}
jest.mock('../services/notificationService', () => ({ sendNotification: jest.fn().mockResolvedValue({ success: true }) }));
// D-1280 (G4-42): the Stripe platform-hold refund is mocked; the service
// calls require('stripe') lazily inside handBack.
const mockStripeRefundsCreate = jest.fn().mockResolvedValue({ id: 're_handback_test' });
jest.mock('stripe', () => jest.fn(() => ({ refunds: { create: mockStripeRefundsCreate } })));
jest.unmock('pg');
jest.unmock('../db');
jest.unmock('../utils/transaction');
const crypto = require('crypto');
const pool = require('../db');
const svc = require('../services/jobHandbackService');
const { sendNotification } = require('../services/notificationService');
const describeDb = raw ? describe : describe.skip;
const helper = crypto.randomUUID(), client = crypto.randomUUID(), other = crypto.randomUUID(), refused = crypto.randomUUID();
const jobIds = [];

async function hiredJob(extra = '') {
  const { rows: [j] } = await pool.query(`INSERT INTO jobs(client_id,assigned_helper_id,title,description,status,scheduled_time)
    VALUES($1,$2,'Hand-back job','Fixture','accepted',NOW() + interval '3 days') RETURNING id`, [client, helper]);
  jobIds.push(j.id);
  const hireAt = '2026-11-20T10:00:00Z';
  await pool.query(`INSERT INTO bids(job_id,helper_id,amount,currency_code,status,updated_at) VALUES
    ($1,$2,50,'USD','accepted',$5),($1,$3,60,'USD','rejected',$5),($1,$4,70,'USD','rejected','2026-11-19T10:00:00Z')`,
  [j.id, helper, other, refused, hireAt]);
  if (extra) await pool.query(extra, [j.id]);
  return j.id;
}

describeDb('Group 4 rest: replacement handoff (184)', () => {
  // D-1280 (G4-42): a real Credit hold chain (business -> restaurant ->
  // partner -> agreement -> wallet -> hold) so the release paths move
  // real reserved money. The partner insert rides the self-serve
  // carve-out (pending + active creator); the agreement insert needs an
  // active admin creator (migration 488).
  const admin = crypto.randomUUID();
  const creditFixture = {};
  // D-1280 (G4-42): one customer wallet per customer+currency
  // (uq_oxsteed_credit_customer_account), so both fixture holds share a
  // single wallet funded once with their combined total.
  async function fundWallet(walletId, amountCents) {
    const tx = await pool.connect();
    try {
      await tx.query('BEGIN');
      const { rows: balances } = await tx.query(
        'SELECT id, balance_cents, ledger_version, last_entry_hash FROM oxsteed_credit_accounts WHERE id = ANY($1::bigint[]) ORDER BY id FOR UPDATE',
        [[creditFixture.treasuryId, walletId]]);
      const treasury = balances.find((r) => Number(r.id) === creditFixture.treasuryId);
      const wallet = balances.find((r) => Number(r.id) === Number(walletId));
      const txId = crypto.randomUUID();
      const now = new Date().toISOString();
      await tx.query(
        `INSERT INTO oxsteed_credit_transactions
           (id, transaction_type, status, debit_account_id, credit_account_id,
            amount_cents, currency_code, idempotency_key, actor_type, actor_user_id, posted_at)
         VALUES ($1, 'funding', 'posted', $2, $3, $4, 'USD', $5, 'admin', $6, $7)`,
        [txId, creditFixture.treasuryId, walletId, amountCents, `g4h-fund-${txId}`, admin, now]);
      await tx.query("SELECT set_config('oxsteed.credit_ledger_transaction_id', $1, TRUE)", [txId]);
      for (const [acct, side, sign] of [[treasury, 'debit', -1n], [wallet, 'credit', 1n]]) {
        const balance = BigInt(acct.balance_cents) + sign * BigInt(amountCents);
        const sequence = BigInt(acct.ledger_version) + 1n;
        const entryHash = crypto.createHash('sha256').update(`${txId}:${acct.id}`).digest('hex');
        await tx.query(
          `INSERT INTO oxsteed_credit_transaction_entries
             (transaction_id, account_id, entry_side, amount_cents, balance_after_cents,
              sequence, previous_entry_hash, entry_hash, created_at)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
          [txId, acct.id, side, amountCents, String(balance), String(sequence), acct.last_entry_hash, entryHash, now]);
        await tx.query(
          `UPDATE oxsteed_credit_accounts
              SET balance_cents = $2, ledger_version = $3, last_entry_hash = $4, last_posted_at = $5
            WHERE id = $1`,
          [acct.id, String(balance), String(sequence), entryHash, now]);
      }
      await tx.query('COMMIT');
    } catch (error) {
      await tx.query('ROLLBACK');
      throw error;
    } finally {
      tx.release();
    }
  }

  async function makeRealHold(amountCents) {
    // The reserved-balance guard (migration 750) is deferred to commit:
    // the hold insert and the reserved_cents bump must land in one
    // transaction so reserved equals the active hold total when it fires.
    // Funding goes through a posted journal transaction, the only path
    // the ledger-write guard (migration 491) allows; the treasury source
    // account is allowed to go negative. (Funding pattern copied from
    // creditReservationGuard.db.test.js.)
    const tx = await pool.connect();
    try {
      await tx.query('BEGIN');
      const { rows: [hold] } = await tx.query(
        `INSERT INTO oxsteed_credit_holds
           (account_id, customer_id, partner_id, agreement_id, amount_cents, currency_code,
            idempotency_key, expires_at, created_by)
         VALUES ($1,$2,$3,$4,$5,'USD',$6, NOW() + interval '1 hour', $2) RETURNING id`,
        [creditFixture.walletId, client, creditFixture.partnerId, creditFixture.agreementId, amountCents, `g4h-hold-${crypto.randomUUID()}`]);
      await tx.query('UPDATE oxsteed_credit_accounts SET reserved_cents = reserved_cents + $2 WHERE id = $1', [creditFixture.walletId, amountCents]);
      await tx.query('COMMIT');
      return { holdId: hold.id, accountId: creditFixture.walletId };
    } catch (error) {
      await tx.query('ROLLBACK');
      throw error;
    } finally {
      tx.release();
    }
  }

  beforeAll(async () => {
    for (const id of [helper, client, other, refused]) {
      await pool.query(`INSERT INTO users(id,email,password_hash,first_name,last_name,role,is_active,email_verified,id_verified,terms_accepted,terms_accepted_at,terms_version)
        VALUES($1,$2,'x','Hand','Fixture','customer',TRUE,TRUE,TRUE,TRUE,NOW(),'g4r-test')`, [id, `g4h-${id}@example.invalid`]);
    }
    await pool.query(`INSERT INTO users(id,email,password_hash,first_name,last_name,role,is_active,email_verified)
      VALUES($1,$2,'x','Hand','Admin','super_admin',TRUE,TRUE)`, [admin, `g4h-admin-${admin}@example.invalid`]);
    const { rows: [biz] } = await pool.query(`INSERT INTO businesses(user_id,business_name,business_type,industry_category,
        business_mode,address_city,address_state,address_country,description)
      VALUES($1,'G4 Handback Fixture','Restaurant','food','food','Springfield','OH','US','Fixture.') RETURNING id`, [client]);
    creditFixture.businessId = biz.id;
    const { rows: [rest] } = await pool.query(
      `INSERT INTO food_restaurants(business_id,owner_user_id,display_name) VALUES($1,$2,'G4 Handback Fixture') RETURNING id`,
      [biz.id, client]);
    creditFixture.restaurantId = rest.id;
    const { rows: [partner] } = await pool.query(
      `INSERT INTO oxsteed_credit_partners(restaurant_id,settlement_currency_code,created_by,status)
       VALUES($1,'USD',$2,'pending') RETURNING id`, [rest.id, client]);
    creditFixture.partnerId = partner.id;
    const { rows: [agreement] } = await pool.query(
      `INSERT INTO oxsteed_credit_partner_agreements(partner_id,version,status,starts_at,created_by)
       VALUES($1,1,'draft',NOW(),$2) RETURNING id`, [partner.id, admin]);
    creditFixture.agreementId = agreement.id;
    const { rows: [treasury] } = await pool.query(
      `INSERT INTO oxsteed_credit_accounts (account_type, currency_code, balance_cents, reserved_cents)
       VALUES ('platform_treasury', 'USD', 0, 0)
       ON CONFLICT DO NOTHING RETURNING id`);
    if (treasury) {
      creditFixture.treasuryId = Number(treasury.id);
    } else {
      const { rows: [existing] } = await pool.query(
        `SELECT id FROM oxsteed_credit_accounts
          WHERE account_type = 'platform_treasury' AND currency_code = 'USD' LIMIT 1`);
      creditFixture.treasuryId = Number(existing.id);
    }
    const { rows: [wallet] } = await pool.query(
      `INSERT INTO oxsteed_credit_accounts (account_type, customer_id, currency_code, balance_cents, reserved_cents)
       VALUES ('customer_wallet', $1, 'USD', 0, 0) RETURNING id`, [client]);
    creditFixture.walletId = wallet.id;
    await fundWallet(wallet.id, 8000);
  });
  afterAll(async () => {
    await pool.query('DELETE FROM appointments WHERE customer_id = $1', [client]);
    await pool.query('DELETE FROM payments WHERE job_id = ANY($1::uuid[])', [jobIds]);
    await pool.query('DELETE FROM job_credit_payments WHERE job_id = ANY($1::uuid[])', [jobIds]);
    // Credit holds are append-only (a delete raises) and their RESTRICT
    // foreign keys pin the related accounts, agreements, partners and
    // restaurants, so that cleanup is best-effort; every fixture uses
    // unique synthetic ids, so re-runs do not collide.
    for (const [sql, params] of [
      ['DELETE FROM oxsteed_credit_transaction_entries WHERE account_id = $1', [creditFixture.walletId]],
      ['DELETE FROM oxsteed_credit_transactions WHERE debit_account_id = $1 OR credit_account_id = $1', [creditFixture.walletId]],
      ['DELETE FROM oxsteed_credit_accounts WHERE id = $1', [creditFixture.walletId]],
      ['DELETE FROM oxsteed_credit_partner_agreements WHERE partner_id = $1', [creditFixture.partnerId]],
      ['DELETE FROM oxsteed_credit_partners WHERE id = $1', [creditFixture.partnerId]],
      ['DELETE FROM food_restaurants WHERE id = $1', [creditFixture.restaurantId]],
      ['DELETE FROM businesses WHERE id = $1', [creditFixture.businessId]],
    ]) {
      try { await pool.query(sql, params); } catch { /* pinned by append-only holds */ }
    }
    await pool.query('DELETE FROM jobs WHERE id = ANY($1::uuid[])', [jobIds]);
    await pool.end();
  });

  test('reopens the job, withdraws the helper bid, revives only bids rejected by this hire, detaches the appointment', async () => {
    const jobId = await hiredJob();
    const { rows: [appt] } = await pool.query(`INSERT INTO appointments (job_id, customer_id, helper_id, status, service_description, scheduled_start_time, scheduled_end_time)
      VALUES ($1,$2,$3,'confirmed','x',NOW() + interval '3 days',NOW() + interval '3 days 1 hour') RETURNING id`, [jobId, client, helper]);
    await expect(svc.handBack(client, jobId, { reasonCode: 'illness' })).rejects.toMatchObject({ statusCode: 404 });
    await expect(svc.handBack(helper, jobId, { reasonCode: 'other' })).rejects.toMatchObject({ statusCode: 400 });
    const out = await svc.handBack(helper, jobId, { reasonCode: 'schedule_conflict' });
    expect(out.reopenedBidCount).toBe(1);
    const { rows: [job] } = await pool.query('SELECT status, assigned_helper_id FROM jobs WHERE id=$1', [jobId]);
    expect(job).toEqual({ status: 'published', assigned_helper_id: null });
    const { rows: bids } = await pool.query('SELECT helper_id, status FROM bids WHERE job_id=$1', [jobId]);
    const by = Object.fromEntries(bids.map((b) => [b.helper_id, b.status]));
    expect(by).toEqual({ [helper]: 'withdrawn', [other]: 'pending', [refused]: 'rejected' });
    const { rows: [a] } = await pool.query('SELECT job_id, status, cancelled_by FROM appointments WHERE id=$1', [appt.id]);
    expect(a).toEqual({ job_id: null, status: 'cancelled', cancelled_by: 'helper' });
    expect(sendNotification).toHaveBeenCalledWith(expect.objectContaining({ userId: client, type: 'job_handed_back' }));
    await expect(svc.handBack(helper, jobId, { reasonCode: 'illness' })).rejects.toMatchObject({ statusCode: 404 });
    // Private Trust & Safety log (admin-only reader); not part of ratings.
    const oversight = await require('../services/helperHandbackOversightService').forHelper(helper);
    expect(oversight.counts).toMatchObject({ total: 1, last30: 1, last90: 1 });
    expect(oversight.handbacks[0]).toMatchObject({ jobId, reasonCode: 'schedule_conflict', reopenedBidCount: 1 });
    const fs = require('fs'), path = require('path');
    for (const f of ['services/helperReputationService.js', 'controllers/helpersController.js']) {
      expect(fs.readFileSync(path.join(__dirname, '..', f), 'utf8')).not.toContain('job_handbacks');
    }
  });

  test('refuses when money already moved, the agreement is signed, or the helper has arrived', async () => {
    // D-1280 (G4-42): a captured Credit payment is money moved, not money
    // parked, so it still refuses.
    const captured = await hiredJob();
    await pool.query(`INSERT INTO job_credit_payments (job_id, customer_id, helper_id, credit_hold_id, amount_minor, currency, settlement_amount_minor, settlement_currency, status)
      VALUES ($1,$2,$3,$4,5000,'USD',5000,'USD','captured')`, [captured, client, helper, crypto.randomUUID()]);
    await expect(svc.handBack(helper, captured, { reasonCode: 'travel' })).rejects.toMatchObject({ code: 'handback_money_on_job' });
    // A live non-hold payment (direct charge, succeeded) still refuses.
    const charged = await hiredJob();
    await pool.query(`INSERT INTO payments (job_id, payer_id, payee_id, stripe_payment_intent_id, amount, currency, status, charge_model)
      VALUES ($1,$2,$3,'pi_g4h_charged',50,'usd','succeeded','direct')`, [charged, client, helper]);
    await expect(svc.handBack(helper, charged, { reasonCode: 'travel' })).rejects.toMatchObject({ code: 'handback_money_on_job' });
    // A confirmed off-platform payment still refuses.
    const offline = await hiredJob();
    await pool.query(`INSERT INTO offline_payment_confirmations (job_id, amount_minor, currency, customer_confirmed_at)
      VALUES ($1,5000,'USD',NOW())`, [offline]);
    await expect(svc.handBack(helper, offline, { reasonCode: 'travel' })).rejects.toMatchObject({ code: 'handback_money_on_job' });
    const signed = await hiredJob();
    await pool.query("INSERT INTO work_agreements (job_id, helper_id, customer_id, status) VALUES ($1,$2,$3,'active')", [signed, helper, client]);
    await expect(svc.handBack(helper, signed, { reasonCode: 'travel' })).rejects.toMatchObject({ code: 'handback_agreement_signed' });
    const arrived = await hiredJob('UPDATE jobs SET arrived_at = NOW() WHERE id = $1');
    await expect(svc.handBack(helper, arrived, { reasonCode: 'travel' })).rejects.toMatchObject({ code: 'handback_not_allowed' });
    const late = await hiredJob("UPDATE jobs SET scheduled_time = NOW() - interval '1 hour' WHERE id = $1");
    await expect(svc.handBack(helper, late, { reasonCode: 'travel' })).rejects.toMatchObject({ code: 'handback_after_start' });
    const { rows } = await pool.query("SELECT count(*)::int AS n FROM jobs WHERE id = ANY($1::uuid[]) AND status = 'accepted'", [[captured, charged, offline, signed, arrived, late]]);
    expect(rows[0].n).toBe(6);
  });

  test('releases held Credit money and a Stripe platform hold, then reopens with bids restored', async () => {
    // D-1280 (G4-42): a held Credit payment and a Credit collateral hold
    // are real reserved money; both must come back to the customer in the
    // same transaction as the reopen, and the Stripe platform hold must be
    // refunded (mocked) and marked refunded.
    const paymentHold = await makeRealHold(5000);
    const collateralHold = await makeRealHold(3000);
    const jobId = await hiredJob();
    await pool.query(`INSERT INTO job_credit_payments (job_id, customer_id, helper_id, credit_hold_id, amount_minor, currency, settlement_amount_minor, settlement_currency, status)
      VALUES ($1,$2,$3,$4,5000,'USD',5000,'USD','held')`, [jobId, client, helper, paymentHold.holdId]);
    await pool.query(`UPDATE jobs SET metadata = $2::jsonb WHERE id = $1`,
      [jobId, JSON.stringify({ creditCollateralHoldId: collateralHold.holdId, creditCollateralKey: `g4h-key-${collateralHold.holdId}` })]);
    await pool.query(`INSERT INTO payments (job_id, payer_id, payee_id, stripe_payment_intent_id, amount, currency, status, charge_model)
      VALUES ($1,$2,$3,'pi_g4h_hold',50,'usd','authorized','platform_hold')`, [jobId, client, helper]);

    const out = await svc.handBack(helper, jobId, { reasonCode: 'schedule_conflict' });
    expect(out.reopenedBidCount).toBe(1);
    const { rows: [job] } = await pool.query('SELECT status, assigned_helper_id, metadata FROM jobs WHERE id=$1', [jobId]);
    expect(job.status).toBe('published');
    expect(job.assigned_helper_id).toBeNull();
    expect(job.metadata || {}).not.toHaveProperty('creditCollateralHoldId');
    expect(job.metadata || {}).not.toHaveProperty('creditCollateralKey');
    const { rows: [cp] } = await pool.query('SELECT status FROM job_credit_payments WHERE job_id=$1', [jobId]);
    expect(cp.status).toBe('released');
    const { rows: holds } = await pool.query('SELECT id, status FROM oxsteed_credit_holds WHERE id = ANY($1::uuid[]) ORDER BY id', [[paymentHold.holdId, collateralHold.holdId]]);
    expect(holds).toEqual(expect.arrayContaining([{ id: paymentHold.holdId, status: 'released' }, { id: collateralHold.holdId, status: 'released' }]));
    const { rows: [account] } = await pool.query('SELECT reserved_cents FROM oxsteed_credit_accounts WHERE id = $1', [creditFixture.walletId]);
    expect(account.reserved_cents).toBe('0');
    const { rows: [p] } = await pool.query("SELECT status, payment_hold_status, metadata FROM payments WHERE job_id=$1 AND charge_model='platform_hold'", [jobId]);
    expect(p.status).toBe('refunded');
    expect(p.payment_hold_status).toBe('released');
    // Fix5: phase 3 stamps the verified-release marker so the
    // cashback refund sweep never reads this pre-capture release
    // as a captured refund.
    expect(p.metadata).toMatchObject({
      bonusLegRetiredVerified: true, bonusLegReleaseReason: 'handback',
    });
    // Fix7: canonical release key shared by every hold-release path
    // (hand-back, no-show, rail switch, cancel, sweep), replacing the
    // handback-specific key so cross-path replays cannot refund twice.
    expect(mockStripeRefundsCreate).toHaveBeenCalledWith(
      { payment_intent: 'pi_g4h_hold', reason: 'requested_by_customer' },
      expect.objectContaining({ idempotencyKey: expect.stringContaining('payment-hold-release:') }));
    const { rows: bids } = await pool.query('SELECT helper_id, status FROM bids WHERE job_id=$1', [jobId]);
    expect(Object.fromEntries(bids.map((b) => [b.helper_id, b.status]))[other]).toBe('pending');
  });

  test('fix4: pending platform-hold refund aborts hand-back, retry replays and reopens', async () => {
    const jobId = await hiredJob();
    await pool.query(`INSERT INTO payments (job_id, payer_id, payee_id, stripe_payment_intent_id, amount, currency, status, charge_model)
      VALUES ($1,$2,$3,'pi_g4h_pending',50,'usd','authorized','platform_hold')`, [jobId, client, helper]);
    mockStripeRefundsCreate.mockResolvedValueOnce({ id: 're_pending', status: 'pending' });
    await expect(svc.handBack(helper, jobId, { reasonCode: 'illness' }))
      .rejects.toMatchObject({ code: 'handback_refund_pending' });
    const { rows: [jobAfter] } = await pool.query('SELECT status, assigned_helper_id FROM jobs WHERE id=$1', [jobId]);
    expect(jobAfter.status).toBe('accepted');
    expect(jobAfter.assigned_helper_id).toBe(helper);
    const { rows: [payAfter] } = await pool.query(
      "SELECT status FROM payments WHERE job_id=$1 AND charge_model='platform_hold'", [jobId]);
    expect(payAfter.status).toBe('authorized');
    // Fix5 MED: the scheduled start passes while the refund is
    // pending; the initiated hand-back may still finish on retry
    // instead of stranding accepted forever.
    await pool.query(
      "UPDATE jobs SET scheduled_time = NOW() - interval '1 hour' WHERE id = $1", [jobId]);
    // Retry replays the same idempotency key; settled refund reopens.
    mockStripeRefundsCreate.mockResolvedValueOnce({ id: 're_pending', status: 'succeeded' });
    const out = await svc.handBack(helper, jobId, { reasonCode: 'illness' });
    expect(out.jobId).toBe(jobId);
    const { rows: [jobFinal] } = await pool.query('SELECT status FROM jobs WHERE id=$1', [jobId]);
    expect(jobFinal.status).toBe('published');
    const keys = mockStripeRefundsCreate.mock.calls.slice(-2).map((c) => c[1].idempotencyKey);
    expect(keys[0]).toBe(keys[1]);
  });
});
