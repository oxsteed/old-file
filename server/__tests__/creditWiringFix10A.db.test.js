'use strict';
// PR #1042 fix round 10 slice A: hand-back phantom collateral.
// Quality over speed; money fails closed.
//
// Defect pinned: the hire-time Credit escrow collateral hold used
// the spend adapter's deterministic key
// credit-spend:jobs:job_escrow_collateral:<jobId> with no hire
// epoch. A hand-back releases that hold and reopens the job for a
// replacement, but the re-hire replayed the same key against
// the RELEASED first-hire hold: the terminal hold row still
// occupied the job's collateral identity, so the replacement
// hire failed the replay-match check (different partner and/or
// price) and rolled back. The phantom hold left the reopened
// job unhireable on the Stripe rail. The
// collateral key must be scoped to the accepted bid, exactly like
// the Credit payment hold key already is; a bid row is accepted
// at most once, so the bid is a sound hire epoch.
jest.unmock('pg');
jest.unmock('../db');
jest.unmock('../utils/transaction');
jest.mock('../services/notificationService', () => ({
  sendNotification: jest.fn().mockResolvedValue({ success: true }),
}));
jest.mock('../services/socketService', () => ({
  broadcastToUser: jest.fn(), emitToUser: jest.fn(), getIO: () => null,
}));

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
if (valid) process.env.DATABASE_URL = TEST_URL;

const crypto = require('node:crypto');
const { acceptCurrentConsents } = require('./helpers/currentConsents');

describeDb('credit wiring fix10A hand-back phantom collateral', () => {
  jest.setTimeout(60000);
  let pool; let jobController; let handback; let creditService; let railPolicy;
  const customer = crypto.randomUUID();
  const helper1 = crypto.randomUUID();
  const helper2 = crypto.randomUUID();
  const helper3 = crypto.randomUUID();
  const helper4 = crypto.randomUUID();
  const admin = crypto.randomUUID();
  const userIds = [customer, helper1, helper2, helper3,helper4, admin];
  const partnerIds = [];
  const jobIds = [];
  let savedUsPolicy; let savedCreditFlag; let savedIssuanceCap;
  let replacementJobId = null;
  const savedEnv = {};

  async function makeUser(id, role, { helper = false } = {}) {
    await pool.query(
      `INSERT INTO users (id, email, password_hash, first_name, last_name, role,
                          id_verified, identity_verified, didit_status, didit_verified_at,
                          terms_accepted, terms_accepted_at, terms_version, w9_completed)
       VALUES ($1, $2, 'x', 'Fix10A', 'Test', $3, TRUE, TRUE, 'verified', NOW(),
               TRUE, NOW(), '2026-10-13', FALSE)`,
      [id, `fx10a-${id}@example.invalid`, role]);
    await acceptCurrentConsents(pool, id);
    if (helper) {
      await pool.query(
        `INSERT INTO access_grants (user_id, capability, subject_type, subject_key, status, provenance, policy_version)
         VALUES ($1, 'helper.offer_services', 'self', 'self', 'active', 'legacy_backfill', 'helper-policy-1')`,
        [id]);
      await pool.query(
        `INSERT INTO helper_cancellation_policies (helper_id, oxsteed_enabled, custom_enabled, custom_policy)
         VALUES ($1, TRUE, TRUE, '{"payment_mode": "direct"}')`,
        [id]);
    }
  }

  async function enrollHelperParticipant(helperId) {
    const { rows: [partner] } = await pool.query(
      `INSERT INTO oxsteed_credit_partners (status, settlement_currency_code, created_by)
       VALUES ('active', 'USD', $1) RETURNING id`, [admin]);
    partnerIds.push(partner.id);
    await pool.query(
      `INSERT INTO oxsteed_credit_partner_agreements
         (partner_id, version, status, starts_at, allowed_order_types, allowed_categories, created_by, approved_by)
       VALUES ($1, 1, 'active', NOW() - INTERVAL '1 day', '{}', '{}', $2, $2)`,
      [partner.id, admin]);
    await pool.query(
      `INSERT INTO credit_participants (partner_id, participant_type, user_id, status, didit_verified, didit_verified_at, allowed_surfaces)
       VALUES ($1, 'helper', $2, 'active', TRUE, NOW(), '{jobs}')`,
      [partner.id, helperId]);
    return partner.id;
  }

  async function makeJob() {
    const { rows: [job] } = await pool.query(
      `INSERT INTO jobs (client_id, title, description, status, budget_type, budget_min_cents, budget_max_cents,
                         location_city, location_country, location_country_code, currency_code)
       VALUES ($1, 'Fix the garden fence', $2, 'published', 'fixed', 20000, 20000, 'Town', 'US', 'US', 'USD')
       RETURNING *`,
      [customer, 'Two coats of exterior paint. '.repeat(4)]);
    jobIds.push(job.id);
    return job;
  }

  async function makeBid(jobId, helperId, amountMinor) {
    const { rows: [bid] } = await pool.query(
      `INSERT INTO bids (job_id, helper_id, amount, amount_cents, currency_code, status, job_revision, expires_at)
       VALUES ($1, $2, $3, $4, 'USD', 'pending', 1, NOW() + INTERVAL '7 days') RETURNING *`,
      [jobId, helperId, amountMinor / 100, amountMinor]);
    return bid;
  }

  // Drive the real assignHelper controller on the Stripe rail: the
  // legacy collateral hold is placed inside its transaction.
  async function hire(bidId, reviewed = null) {
    let status = null; let body = null; let error = null;
    const req = {
      user: { id: customer, role: 'customer' },
      body: { ...(reviewed||await require('./helpers/reviewedBid').reviewBid(pool,bidId)),bid_id: bidId, payment_rail: 'stripe', payment_method: 'oxsteed' },
      headers: {},
      get: () => undefined,
    };
    const res = {
      status(code) { status = code; return this; },
      json(payload) { body = payload; if (status == null) status = 200; return this; },
      set() { return this; },
    };
    await jobController.assignHelper(req, res, (err) => { error = err; });
    return { status, body, error };
  }

  async function collateralState(jobId) {
    const { rows: [job] } = await pool.query(
      'SELECT status, assigned_helper_id, metadata FROM jobs WHERE id = $1', [jobId]);
    const holdId = job.metadata?.creditCollateralHoldId || null;
    let hold = null;
    if (holdId) {
      const { rows } = await pool.query(
        'SELECT id, status, amount_cents, partner_id, idempotency_key FROM oxsteed_credit_holds WHERE id = $1',
        [holdId]);
      hold = rows[0] || null;
    }
    const { rows: [wallet] } = await pool.query(
      `SELECT balance_cents, reserved_cents FROM oxsteed_credit_accounts
        WHERE account_type = 'customer_wallet' AND customer_id = $1 AND currency_code = 'USD'`,
      [customer]);
    return {
      job, holdId, hold,
      reserved: Number(wallet?.reserved_cents || 0),
    };
  }

  beforeAll(async () => {
    for (const key of ['FEATURE_PAYMENT_RAILS', 'FEATURE_RAIL_CREDIT',
      'FEATURE_PAYMENTS_ENABLED', 'OXSTEED_CREDIT_MAX_TOTAL_ISSUANCE_CENTS']) {
      savedEnv[key] = process.env[key];
    }
    process.env.FEATURE_PAYMENT_RAILS = 'true';
    process.env.FEATURE_RAIL_CREDIT = 'true';
    process.env.FEATURE_PAYMENTS_ENABLED = 'true';
    savedIssuanceCap = process.env.OXSTEED_CREDIT_MAX_TOTAL_ISSUANCE_CENTS;
    process.env.OXSTEED_CREDIT_MAX_TOTAL_ISSUANCE_CENTS = '100000000';
    pool = require('../db');
    jobController = require('../controllers/jobController');
    handback = require('../services/jobHandbackService');
    creditService = require('../services/oxsteedCreditService');
    railPolicy = require('../services/paymentRailPolicy');

    const { rows: [flag] } = await pool.query(
      "SELECT is_enabled FROM feature_flags WHERE key = 'oxsteed_credit_enabled'");
    savedCreditFlag = flag ? flag.is_enabled : null;
    await pool.query(
      `INSERT INTO feature_flags (key, is_enabled)
       SELECT 'oxsteed_credit_enabled', TRUE
        WHERE NOT EXISTS (SELECT 1 FROM feature_flags WHERE key = 'oxsteed_credit_enabled')`);
    await pool.query(
      "UPDATE feature_flags SET is_enabled = TRUE WHERE key = 'oxsteed_credit_enabled'");
    await makeUser(admin, 'admin');
    try {
      await creditService.unfreezeCreditRail({ reason: 'fix10a suite start', actorUserId: admin });
    } catch { /* already unfrozen */ }
    const { rows: [us] } = await pool.query(
      "SELECT * FROM payment_country_policies WHERE country_code = 'US'");
    savedUsPolicy = us;
    await pool.query(
      `UPDATE payment_country_policies
          SET enabled = TRUE, tax_review_cleared = TRUE, stripe_rail_enabled = TRUE,
              credit_rail_enabled = TRUE, credit_payment_legal_cleared = TRUE
        WHERE country_code = 'US'`);
    railPolicy.clearPolicyCache();

    await makeUser(customer, 'customer');
    await makeUser(helper1, 'helper', { helper: true });
    await makeUser(helper2, 'helper', { helper: true });
    await makeUser(helper3, 'helper', { helper: true });
    await makeUser(helper4, 'helper', { helper: true });
    await enrollHelperParticipant(helper1);
    await enrollHelperParticipant(helper2);
    await enrollHelperParticipant(helper3);
    await creditService.adjustCustomerCredit({
      customerId: customer,
      amountCents: 200000,
      currencyCode: 'USD',
      direction: 'credit',
      idempotencyKey: `fx10a-fund-${crypto.randomBytes(6).toString('hex')}`,
      actorType: 'admin',
      actorUserId: admin,
      reason: 'fix10a test funding',
      referenceId: `fx10a-fund-${crypto.randomBytes(6).toString('hex')}`,
    });
  }, 60000);

  afterAll(async () => {
    if (savedUsPolicy) {
      await pool.query(
        `UPDATE payment_country_policies
            SET enabled = $2, tax_review_cleared = $3, stripe_rail_enabled = $4,
                credit_rail_enabled = $5, credit_payment_legal_cleared = $6, offline_rail_enabled = $7
          WHERE country_code = 'US'`,
        ['US', savedUsPolicy.enabled, savedUsPolicy.tax_review_cleared,
          savedUsPolicy.stripe_rail_enabled, savedUsPolicy.credit_rail_enabled,
          savedUsPolicy.credit_payment_legal_cleared, savedUsPolicy.offline_rail_enabled],
      ).catch(() => {});
      railPolicy.clearPolicyCache();
    }
    if (savedCreditFlag !== null && savedCreditFlag !== undefined) {
      await pool.query(
        "UPDATE feature_flags SET is_enabled = $1 WHERE key = 'oxsteed_credit_enabled'",
        [savedCreditFlag]).catch(() => {});
    }
    for (const [key, value] of Object.entries(savedEnv)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    await pool.end();
  }, 60000);

  test('replacement re-hire after hand-back places a fresh active collateral hold', async () => {
    const job = await makeJob();
    const bid1 = await makeBid(job.id, helper1, 15000);
    const bid2 = await makeBid(job.id, helper2, 16000);
    const refused = await makeBid(job.id, helper3, 19000);
    await pool.query("UPDATE bids SET status='rejected' WHERE id=$1",[refused.id]);
    const originallyReviewed = await require('./helpers/reviewedBid').reviewBid(pool,bid2.id);

    const first = await hire(bid1.id);
    expect(first.error).toBeNull();
    expect(first.status).toBe(200);
    const hired = await collateralState(job.id);
    expect(hired.hold?.status).toBe('active');
    expect(Number(hired.hold.amount_cents)).toBe(15000);
    expect(hired.reserved).toBe(15000);
    // The exact hire marker, not per-row revision time, identifies this
    // alternative. A pre-existing rejected bid must not be resurrected.
    const {rows:[marked]}=await pool.query('SELECT auto_rejected_hire_id FROM bids WHERE id=$1',[bid2.id]);
    const {rows:[winner]}=await pool.query('SELECT hire_provenance_id FROM bids WHERE id=$1',[bid1.id]);
    expect(winner.hire_provenance_id).toMatch(/^[0-9a-f-]{36}$/);
    expect(marked.auto_rejected_hire_id).toBe(winner.hire_provenance_id);
    expect(first.body.bid).not.toHaveProperty('hire_provenance_id');
    expect(first.body.bid).not.toHaveProperty('auto_rejected_hire_id');
    let helperRead,readError;
    await require('../controllers/bidController').getMyBids(
      {user:{id:helper2,role:'helper'},query:{status:'rejected'}},
      {set(){return this;},json(body){helperRead=body;return this;}},
      err=>{readError=err;});
    expect(readError).toBeUndefined();
    const rejectedView=helperRead.find(row=>row.id===bid2.id);
    expect(rejectedView.status).toBe('rejected');
    expect(rejectedView).not.toHaveProperty('hire_provenance_id');
    expect(rejectedView).not.toHaveProperty('auto_rejected_hire_id');
    // Even a coincidentally equal timestamp on a non-provenance rejection
    // must not revive it for a new hire.
    const {rows:[coincident]}=await pool.query(`INSERT INTO bids(job_id,helper_id,amount,amount_cents,currency_code,status,updated_at)
      SELECT job_id,$2,170,17000,'USD','rejected',updated_at FROM bids WHERE id=$1 RETURNING id`,[bid1.id,helper4]);

    await handback.handBack(helper1, job.id, { reasonCode: 'schedule_conflict' });
    const reopened = await collateralState(job.id);
    expect(reopened.job.status).toBe('published');
    expect(reopened.holdId).toBeNull();
    expect(reopened.reserved).toBe(0);
    const { rows: [oldHold] } = await pool.query(
      'SELECT status FROM oxsteed_credit_holds WHERE id = $1', [hired.holdId]);
    expect(oldHold.status).toBe('released');
    const { rows: [revived] } = await pool.query(
      'SELECT status,auto_rejected_hire_id FROM bids WHERE id = $1', [bid2.id]);
    expect(revived).toEqual({status:'pending',auto_rejected_hire_id:null});
    const {rows:[stillRefused]}=await pool.query('SELECT status,auto_rejected_hire_id FROM bids WHERE id=$1',[refused.id]);
    expect(stillRefused).toEqual({status:'rejected',auto_rejected_hire_id:null});
    expect((await pool.query('SELECT status FROM bids WHERE id=$1',[coincident.id])).rows[0].status).toBe('rejected');
    const stale = await hire(bid2.id, originallyReviewed);
    expect(stale.error?.code).toBe('bid_changed');
    expect((await collateralState(job.id)).reserved).toBe(0);

    // The designed replacement flow: a different helper at a
    // different price. Pre-fix this hire died on the collateral
    // replay-match check against the released first-hire hold.
    const second = await hire(bid2.id);
    expect(second.error).toBeNull();
    expect(second.status).toBe(200);
    const rehired = await collateralState(job.id);
    expect(rehired.job.assigned_helper_id).toBe(helper2);
    expect(rehired.holdId).not.toBe(hired.holdId);
    expect(rehired.hold?.status).toBe('active');
    expect(Number(rehired.hold.amount_cents)).toBe(16000);
    expect(rehired.reserved).toBe(16000);
    replacementJobId = job.id;
  });

  test('a captured Credit leg beside a held leg refuses hand-back', async () => {
    const job = await makeJob();
    await pool.query(
      `UPDATE jobs SET status = 'accepted', assigned_helper_id = $2,
              scheduled_time = NOW() + INTERVAL '3 days' WHERE id = $1`,
      [job.id, helper1]);
    // Held row first by id: an unordered LIMIT 1 classify could
    // return it and wave the captured leg through the reopen.
    for (const status of ['held', 'captured']) {
      await pool.query(
        `INSERT INTO job_credit_payments
           (job_id, customer_id, helper_id, credit_hold_id, amount_minor, currency,
            settlement_amount_minor, settlement_currency, status)
         VALUES ($1, $2, $3, $4, 5000, 'USD', 5000, 'USD', $5)`,
        [job.id, customer, helper1, crypto.randomUUID(), status]);
    }
    await expect(handback.handBack(helper1, job.id, { reasonCode: 'travel' }))
      .rejects.toMatchObject({ code: 'handback_money_on_job' });
    const { rows: [after] } = await pool.query(
      'SELECT status, assigned_helper_id FROM jobs WHERE id = $1', [job.id]);
    expect(after.status).toBe('accepted');
    expect(after.assigned_helper_id).toBe(helper1);
    const { rows } = await pool.query(
      'SELECT status FROM job_credit_payments WHERE job_id = $1 ORDER BY id', [job.id]);
    expect(rows.map((r) => r.status)).toEqual(['held', 'captured']);
  });

  test('repeated hand-back cycles place exactly one active collateral hold per hire', async () => {
    if (replacementJobId) {
      await handback.handBack(helper2, replacementJobId, { reasonCode: 'travel' });
      expect((await collateralState(replacementJobId)).reserved).toBe(0);
    }
    const job = await makeJob();
    const bid1 = await makeBid(job.id, helper1, 15000);
    const bid2 = await makeBid(job.id, helper2, 15000);
    const bid3 = await makeBid(job.id, helper3, 17000);
    const holdIds = [];
    for (const [bid, helper, amount] of [
      [bid1, helper1, 15000], [bid2, helper2, 15000], [bid3, helper3, 17000],
    ]) {
      const res = await hire(bid.id);
      expect(res.error).toBeNull();
      expect(res.status).toBe(200);
      const state = await collateralState(job.id);
      expect(state.job.assigned_helper_id).toBe(helper);
      expect(state.hold?.status).toBe('active');
      expect(Number(state.hold.amount_cents)).toBe(amount);
      expect(state.reserved).toBe(amount);
      expect(holdIds).not.toContain(state.holdId);
      holdIds.push(state.holdId);
      if (helper !== helper3) {
        await handback.handBack(helper, job.id, { reasonCode: 'illness' });
        expect((await collateralState(job.id)).reserved).toBe(0);
      }
    }
    const { rows } = await pool.query(
      'SELECT id, status FROM oxsteed_credit_holds WHERE id = ANY($1::uuid[])', [holdIds]);
    expect(rows.filter((r) => r.status === 'active')).toHaveLength(1);
    expect(rows.filter((r) => r.status === 'released')).toHaveLength(2);
  });
});
