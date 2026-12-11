'use strict';

// Group 15 Slice 6d checkpoint 3 (D-831): statement dispute intake
// (769) — real-database execution tests.
//
// Verify-first: the `disputes` table is job-bound (job_id NOT NULL),
// so a statement dispute cannot live there. This intake mirrors the
// D-825 correction-request shape: an owner asks, an admin decides in
// one transaction (FOR UPDATE, 409 on a second decision, admin-audit
// row in-transaction), and the dispute never changes the statement.
//
// Explicit opt-in to the shared disposable synthetic database; never load
// .env. Controllers are invoked directly (no HTTP, no capability
// middleware), the same pattern as affiliateReferralOutcomes.db.test.js.
jest.unmock('pg');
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

const pool = require('../db');
const {
  createAffiliateProgram,
  createStatementDispute,
  listStatementDisputes,
  listAdminStatementDisputes,
  decideStatementDispute,
  withdrawStatementDispute,
} = require('../controllers/affiliatePayoutsController');
const { PARTNER_PROGRAM_TERMS_VERSION } = require('../services/affiliateProgramReadiness');

test('affiliate statement disputes DB suite requires explicit synthetic disposable database opt-in', () => {
  expect(permitted).toBe(Boolean(databaseUrl && permitted));
});

dbDescribe('statement dispute intake against the real database', () => {
  const tag = crypto.randomBytes(8).toString('hex');
  let owner;
  let stranger;
  let admin;
  let program;
  let payoutId;

  function makeRes() {
    const res = {
      statusCode: 200,
      body: null,
      status(code) { this.statusCode = code; return this; },
      json(payload) { this.body = payload; return this; },
    };
    return res;
  }

  async function makeUser(role = 'helper') {
    const id = crypto.randomUUID();
    const label = `affdisp-${tag}-${id.slice(0, 8)}`;
    const { rows: [u] } = await pool.query(
      `INSERT INTO users(id, email, password_hash, first_name, last_name, role, email_verified, is_active,
         w9_completed, didit_status, didit_verified_at, referral_code)
       VALUES ($1, $2, 'synthetic-fixture', 'Synthetic', 'Disp', $3, true, true,
         false, 'pending', NULL, $4)
       RETURNING id`,
      [id, `${label}@example.test`, role, crypto.randomBytes(6).toString('hex')]
    );
    return u;
  }

  async function openDispute(userId, body, payout = payoutId) {
    const res = makeRes();
    await createStatementDispute(
      { user: { id: userId }, params: { programId: program.id, payoutId: payout }, body },
      res
    );
    return res;
  }

  beforeAll(async () => {
    // G15-A1 (D-898): enrollment needs an admin-configured rate;
    // seed the payable types' rates before any makeProgram runs.
    await pool.query(
      `INSERT INTO affiliate_program_rate_configs (program_type, commission_rate) VALUES ('custom', 5), ('home_depot', 7.5)
       ON CONFLICT (program_type) DO UPDATE SET commission_rate = EXCLUDED.commission_rate`
    );
    owner = await makeUser();
    stranger = await makeUser();
    admin = await makeUser('admin');
    const res = makeRes();
    await createAffiliateProgram(
      {
        user: { id: owner.id },
        body: {
          program_type: 'custom', commission_rate: 7.5,
          termsAccepted: true, termsVersion: PARTNER_PROGRAM_TERMS_VERSION,
        },
      },
      res
    );
    expect(res.statusCode).toBe(200);
    program = res.body.data;
    const { rows: [payout] } = await pool.query(
      `INSERT INTO affiliate_payouts
           (affiliate_program_id, period_start, period_end, total_commission_cents,
            commission_count, status)
         VALUES ($1, '2026-09-01', '2026-10-01', 1200, 3, 'completed')
         RETURNING id`,
      [program.id]
    );
    payoutId = payout.id;
  }, 120000);

  afterAll(async () => {
    // Fixture users are left in place: deleting any user from this DB fails
    // with "referential integrity query ... gave unexpected result" (the
    // no-delete RULE on oxsteed_credit_partner_funding_records; see
    // affiliateProgramEnrollment.db.test.js). Only the owned rows are
    // removed; each is tied to a unique synthetic user, so nothing leaks
    // into other suites.
    await pool.query(`DELETE FROM affiliate_statement_disputes WHERE affiliate_program_id = $1`, [program.id]);
    await pool.query(`DELETE FROM affiliate_payouts WHERE affiliate_program_id = $1`, [program.id]);
    await pool.query(`DELETE FROM affiliate_programs WHERE id = $1`, [program.id]);
  });

  test('769: owner opens a dispute; a second open dispute on the same statement is 409', async () => {
    const res = await openDispute(owner.id, { reason: 'wrong_total', description: 'The total is short by one commission.' });
    expect(res.statusCode).toBe(201);
    expect(res.body.data.status).toBe('open');
    expect(res.body.data.reason).toBe('wrong_total');
    expect(res.body.data.payout_id).toBe(payoutId);

    const second = await openDispute(owner.id, { reason: 'other', description: 'Also wrong.' });
    expect(second.statusCode).toBe(409);
  });

  test('G15-A10: two concurrent disputes race the one-open index; the loser is 409, never 500', async () => {
    // A fresh payout per race: the suite payout already carries the
    // open dispute from the 769 test above.
    const { rows: [fresh] } = await pool.query(
      `INSERT INTO affiliate_payouts
           (affiliate_program_id, period_start, period_end, total_commission_cents,
            commission_count, status)
         VALUES ($1, '2026-10-01', '2026-11-01', 500, 1, 'completed')
         RETURNING id`,
      [program.id]
    );
    try {
      const race = (description) => openDispute(
        owner.id,
        { reason: 'wrong_total', description },
        fresh.id
      );
      const [first, second] = await Promise.all([race('First racer'), race('Second racer')]);
      // Whichever interleaving wins, exactly one dispute lands and the
      // other answers the 409 the pre-check returns: the partial unique
      // index on open disputes is the backstop, and the catch must map
      // its 23505 to that 409 instead of 500ing.
      expect([first.statusCode, second.statusCode].sort()).toEqual([201, 409]);
      const loser = first.statusCode === 409 ? first : second;
      expect(JSON.stringify(loser.body)).toMatch(/already open/);
    } finally {
      // The suite's later tests list this program's disputes and count
      // exactly one: leave no trace behind.
      await pool.query(`DELETE FROM affiliate_statement_disputes WHERE payout_id = $1`, [fresh.id]);
      await pool.query(`DELETE FROM affiliate_payouts WHERE id = $1`, [fresh.id]);
    }
  });

  test('769: validation — bad reason, empty description, over-long description, unknown payout, stranger', async () => {
    const badReason = await openDispute(owner.id, { reason: 'nope', description: 'x' });
    expect(badReason.statusCode).toBe(400);
    const empty = await openDispute(owner.id, { reason: 'other', description: '   ' });
    expect(empty.statusCode).toBe(400);
    const long = await openDispute(owner.id, { reason: 'other', description: 'x'.repeat(2001) });
    expect(long.statusCode).toBe(400);
    const unknown = await openDispute(owner.id, { reason: 'other', description: 'x' }, 987654321);
    expect(unknown.statusCode).toBe(404);
    const strangerRes = await openDispute(stranger.id, { reason: 'other', description: 'x' });
    expect(strangerRes.statusCode).toBe(404);
  });

  test('769: deciding resolves the dispute, writes the audit row, and leaves the statement untouched', async () => {
    const listRes = makeRes();
    await listStatementDisputes(
      { user: { id: owner.id }, params: { programId: program.id }, query: {} },
      listRes
    );
    expect(listRes.statusCode).toBe(200);
    expect(listRes.body.data).toHaveLength(1);
    const dispute = listRes.body.data[0];

    const before = await pool.query(
      `SELECT status, total_commission_cents FROM affiliate_payouts WHERE id = $1`,
      [payoutId]
    );

    const decRes = makeRes();
    await decideStatementDispute(
      { user: { id: admin.id }, params: { disputeId: dispute.id }, body: { decision: 'resolved', note: 'Recounted, total stands' } },
      decRes
    );
    expect(decRes.statusCode).toBe(200);
    expect(decRes.body.data.status).toBe('resolved');
    expect(decRes.body.data.decision_note).toBe('Recounted, total stands');
    expect(decRes.body.data.decided_by).toBe(admin.id);

    // G15-A7 (D-904): the raiser hears the decision with a stored,
    // titled notice (the type proves it sends through the real path).
    const { rows: [note] } = await pool.query(
      `SELECT title, body, data FROM notifications
        WHERE user_id = $1 AND type = 'affiliate_statement_dispute_decided'
        ORDER BY created_at DESC LIMIT 1`,
      [owner.id]
    );
    expect(note).toBeTruthy();
    expect(note.title).toBeTruthy();
    expect(note.body).toMatch(/resolved/);
    expect(note.data.decision).toBe('resolved');
    expect(note.data.params.decision).toBe('resolved');

    const { rows: [audit] } = await pool.query(
      `SELECT action, target_bigint FROM admin_audit_log
        WHERE action = 'affiliate_statement_dispute_decided' AND target_bigint = $1`,
      [dispute.id]
    );
    expect(audit).toBeTruthy();

    const after = await pool.query(
      `SELECT status, total_commission_cents FROM affiliate_payouts WHERE id = $1`,
      [payoutId]
    );
    expect(after.rows[0]).toEqual(before.rows[0]);

    // A second decision is 409, never a duplicate audit row.
    const again = makeRes();
    await decideStatementDispute(
      { user: { id: admin.id }, params: { disputeId: dispute.id }, body: { decision: 'declined', note: 'Again' } },
      again
    );
    expect(again.statusCode).toBe(409);

    // A resolved statement can be disputed again.
    const reopened = await openDispute(owner.id, { reason: 'missing_commission', description: 'One commission is missing from the list.' });
    expect(reopened.statusCode).toBe(201);

    // Decline the second dispute; the owner list filters by status.
    const dec2 = makeRes();
    await decideStatementDispute(
      { user: { id: admin.id }, params: { disputeId: reopened.body.data.id }, body: { decision: 'declined', note: 'Found it in the next period' } },
      dec2
    );
    expect(dec2.statusCode).toBe(200);
    expect(dec2.body.data.status).toBe('declined');

    // The decline notifies too, with the denied word localized.
    const { rows: [declinedNote] } = await pool.query(
      `SELECT title, body, data FROM notifications
        WHERE user_id = $1 AND type = 'affiliate_statement_dispute_decided'
        ORDER BY created_at DESC LIMIT 1`,
      [owner.id]
    );
    expect(declinedNote).toBeTruthy();
    expect(declinedNote.body).toMatch(/declined/);
    expect(declinedNote.data.decision).toBe('declined');
    expect(declinedNote.data.params.decision).toBe('denied');

    const openOnly = makeRes();
    await listStatementDisputes(
      { user: { id: owner.id }, params: { programId: program.id }, query: { status: 'open' } },
      openOnly
    );
    expect(openOnly.body.data).toHaveLength(0);
    const declinedOnly = makeRes();
    await listStatementDisputes(
      { user: { id: owner.id }, params: { programId: program.id }, query: { status: 'declined' } },
      declinedOnly
    );
    expect(declinedOnly.body.data).toHaveLength(1);
  });

  test('769: admin list sees every program; owner list is scoped; bad status is 400', async () => {
    const adminRes = makeRes();
    await listAdminStatementDisputes({ user: { id: admin.id }, query: {} }, adminRes);
    expect(adminRes.statusCode).toBe(200);
    expect(adminRes.body.data.some((d) => d.affiliate_program_id === program.id)).toBe(true);
    expect(adminRes.body.data.find((d) => d.affiliate_program_id === program.id).raised_by_first_name).toBe('Synthetic');

    const strangerRes = makeRes();
    await listStatementDisputes(
      { user: { id: stranger.id }, params: { programId: program.id }, query: {} },
      strangerRes
    );
    expect(strangerRes.statusCode).toBe(404);

    const bad = makeRes();
    await listStatementDisputes(
      { user: { id: owner.id }, params: { programId: program.id }, query: { status: 'bogus' } },
      bad
    );
    expect(bad.statusCode).toBe(400);
  });

  // G15-A11 (D-912): the owner withdraws their own open statement
  // dispute. The row lands in the terminal 'withdrawn' status with the
  // owner as decider, a second withdraw is 409, and the admin decide
  // guard can never decide it afterwards — the statement stays put.
  test('G15-A11 (D-912): owner withdraws an open statement dispute; a second withdraw is 409 and the admin can no longer decide it', async () => {
    const opened = await openDispute(owner.id, { reason: 'wrong_total', description: 'Filed in error, please ignore.' });
    expect(opened.statusCode).toBe(201);
    const disputeId = opened.body.data.id;
    const withdrawn = makeRes();
    await withdrawStatementDispute(
      { user: { id: owner.id }, params: { programId: program.id, disputeId } },
      withdrawn
    );
    expect(withdrawn.statusCode).toBe(200);
    expect(withdrawn.body.success).toBe(true);
    expect(withdrawn.body.data.status).toBe('withdrawn');
    expect(withdrawn.body.data.decided_by).toBe(owner.id);
    expect(withdrawn.body.data.decided_at).not.toBeNull();
    const { rows: [row] } = await pool.query(
      'SELECT status, decided_by, decided_at FROM affiliate_statement_disputes WHERE id = $1',
      [disputeId]
    );
    expect(row.status).toBe('withdrawn');
    expect(row.decided_by).toBe(owner.id);
    expect(row.decided_at).not.toBeNull();
    const again = makeRes();
    await withdrawStatementDispute(
      { user: { id: owner.id }, params: { programId: program.id, disputeId } },
      again
    );
    expect(again.statusCode).toBe(409);
    const decided = makeRes();
    await decideStatementDispute(
      { user: { id: admin.id }, params: { disputeId }, body: { decision: 'resolved', note: 'Too late' } },
      decided
    );
    expect(decided.statusCode).toBe(409);
    // The statement itself is untouched by the withdrawal.
    const { rows: [payout] } = await pool.query(
      'SELECT status, total_commission_cents FROM affiliate_payouts WHERE id = $1',
      [payoutId]
    );
    expect(payout.status).toBe('completed');
    // node-pg returns bigint columns as strings; compare numerically.
    expect(Number(payout.total_commission_cents)).toBe(1200);
  });

  // G15-A11 (D-912): a stranger's withdraw is the same 404 as a
  // missing dispute, never a peek at another owner's row, and the
  // dispute stays open.
  test('G15-A11 (D-912): withdrawing another owner\'s statement dispute is 404 and leaves it open', async () => {
    const opened = await openDispute(owner.id, { reason: 'other', description: 'Checking the stranger guard.' });
    expect(opened.statusCode).toBe(201);
    const disputeId = opened.body.data.id;
    const strangerRes = makeRes();
    await withdrawStatementDispute(
      { user: { id: stranger.id }, params: { programId: program.id, disputeId } },
      strangerRes
    );
    expect(strangerRes.statusCode).toBe(404);
    const { rows: [row] } = await pool.query(
      'SELECT status FROM affiliate_statement_disputes WHERE id = $1',
      [disputeId]
    );
    expect(row.status).toBe('open');
  });
});
