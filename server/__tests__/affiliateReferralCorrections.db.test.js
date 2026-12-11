'use strict';

// Group 15 Slice 6c checkpoint 2 (D-825..D-826): attribution correction
// requests (763) and attribution reversal (764) — real-database
// execution tests. A correction request never silently rewrites
// history: the original attribution stays until an admin decides, and
// the request row records the previous link, the action, the reason,
// and the decision. A reversal is a status with a stored reason,
// idempotent, and a reversed attribution never counts toward outcomes
// or commissions.
//
// Explicit opt-in to the shared disposable synthetic database; never load
// .env. Controllers are invoked directly (no HTTP, no capability / admin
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
  createReferralLink,
  reverseReferralAttribution,
  createCorrectionRequest,
  listCorrectionRequests,
  listAdminCorrectionRequests,
  decideCorrectionRequest,
  withdrawCorrectionRequest,
} = require('../controllers/affiliatePayoutsController');
const {
  convertReferralAttributions,
  referralPerformance,
} = require('../services/affiliateReferralLinks');
const { PARTNER_PROGRAM_TERMS_VERSION } = require('../services/affiliateProgramReadiness');

test('affiliate referral corrections DB suite requires explicit synthetic disposable database opt-in', () => {
  expect(permitted).toBe(Boolean(databaseUrl && permitted));
});

dbDescribe('referral correction requests and reversal against the real database', () => {
  const tag = crypto.randomBytes(8).toString('hex');
  let owner;
  let stranger;
  let admin;
  let program;
  let linkA;
  let linkB;
  let referredA;
  let referredB;
  let referredC;
  let productId;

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
    const label = `affrefcorr-${tag}-${id.slice(0, 8)}`;
    const { rows: [u] } = await pool.query(
      `INSERT INTO users(id, email, password_hash, first_name, last_name, role, email_verified, is_active,
         w9_completed, didit_status, didit_verified_at, referral_code)
       VALUES ($1, $2, 'synthetic-fixture', 'Synthetic', 'Refcorr', $3, true, true,
         false, 'pending', NULL, $4)
       RETURNING id, referral_code`,
      [id, `${label}@example.test`, role, crypto.randomBytes(6).toString('hex')]
    );
    return u;
  }

  async function makeProgram(userId) {
    const res = makeRes();
    await createAffiliateProgram(
      {
        user: { id: userId },
        body: {
          program_type: 'custom', commission_rate: 7.5,
          termsAccepted: true, termsVersion: PARTNER_PROGRAM_TERMS_VERSION,
        },
      },
      res
    );
    expect(res.statusCode).toBe(200);
    return res.body.data;
  }

  async function makeLink(userId, programId, label) {
    const res = makeRes();
    await createReferralLink(
      { user: { id: userId }, params: { programId }, body: { label } },
      res
    );
    expect(res.statusCode).toBe(201);
    return res.body.data;
  }

  async function makeAttribution(referredUserId, linkId) {
    const { rows: [row] } = await pool.query(
      `INSERT INTO affiliate_referral_attributions
           (referral_link_id, affiliate_program_id, referrer_id, referred_user_id, status)
         VALUES ($1, $2, $3, $4, 'pending')
         RETURNING id`,
      [linkId, program.id, owner.id, referredUserId]
    );
    return row.id;
  }

  async function makeCommissionFor(referredUserId, cents = 1000) {
    const { rows: [prog] } = await pool.query(
      `INSERT INTO affiliate_programs(helper_id, program_type, commission_rate, status)
       VALUES ($1, 'custom', 10, 'active') RETURNING id`,
      [referredUserId]
    );
    const { rows: [order] } = await pool.query(
      `INSERT INTO marketplace_orders(customer_id, total_cents, subtotal_cents, status)
       VALUES ($1, 10000, 10000, 'paid') RETURNING id`,
      [owner.id]
    );
    const { rows: [comm] } = await pool.query(
      `INSERT INTO affiliate_commissions
           (order_id, affiliate_program_id, product_id, commission_cents, commission_rate,
            product_sale_amount_cents, status)
         VALUES ($1, $2, $3, $4, 10, 10000, 'pending')
         RETURNING id`,
      [order.id, prog.id, productId, cents]
    );
    return { programId: prog.id, orderId: order.id, commissionId: comm.id };
  }

  async function attributionRow(id) {
    const { rows: [row] } = await pool.query(
      'SELECT * FROM affiliate_referral_attributions WHERE id = $1',
      [id]
    );
    return row;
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
    referredA = await makeUser();
    referredB = await makeUser();
    referredC = await makeUser();
    program = await makeProgram(owner.id);
    linkA = await makeLink(owner.id, program.id, 'corr-a');
    linkB = await makeLink(owner.id, program.id, 'corr-b');
    const { rows: [prod] } = await pool.query(
      `INSERT INTO marketplace_products(name, affiliate_url, source) VALUES ($1, $2, $3) RETURNING id`,
      [`Synthetic product ${tag}`, 'https://example.test/widget', 'internal']
    );
    productId = prod.id;
  }, 120000);

  afterAll(async () => {
    // Fixture users are left in place: deleting any user from this DB fails
    // with "referential integrity query ... gave unexpected result" (the
    // no-delete RULE on oxsteed_credit_partner_funding_records; see
    // affiliateProgramEnrollment.db.test.js). Only the owned rows are
    // removed; each is tied to a unique synthetic user, so nothing leaks
    // into other suites.
    await pool.query(`DELETE FROM affiliate_referral_correction_requests WHERE affiliate_program_id = $1`, [program.id]);
    await pool.query(`DELETE FROM affiliate_commissions WHERE product_id = $1`, [productId]);
    await pool.query(`DELETE FROM marketplace_orders WHERE customer_id = $1`, [owner.id]);
    await pool.query(`DELETE FROM marketplace_products WHERE id = $1`, [productId]);
    await pool.query(`DELETE FROM affiliate_referral_attributions WHERE affiliate_program_id = $1`, [program.id]);
    await pool.query(`DELETE FROM affiliate_referral_links WHERE affiliate_program_id = $1`, [program.id]);
    await pool.query(
      `DELETE FROM affiliate_programs
        WHERE helper_id IN (SELECT id FROM users WHERE email LIKE $1)`,
      [`affrefcorr-${tag}-%`]
    );
  });

  test('764: owner reverses a pending attribution with a stored reason; a second reverse is an idempotent 200', async () => {
    const attributionId = await makeAttribution(referredA.id, linkA.id);
    const res = makeRes();
    await reverseReferralAttribution(
      {
        user: { id: owner.id },
        params: { programId: program.id, attributionId },
        body: { reason: 'Duplicate signup, same person twice' },
      },
      res
    );
    expect(res.statusCode).toBe(200);
    expect(res.body.data.status).toBe('reversed');
    expect(res.body.data.reversalReason).toBe('Duplicate signup, same person twice');
    expect(res.body.data.reversedAt).not.toBeNull();
    expect(res.body.data.reversedBy).toBe(owner.id);
    const again = makeRes();
    await reverseReferralAttribution(
      {
        user: { id: owner.id },
        params: { programId: program.id, attributionId },
        body: { reason: 'Duplicate signup, same person twice' },
      },
      again
    );
    expect(again.statusCode).toBe(200);
    expect(again.body.data.status).toBe('reversed');
    expect(again.body.data.reversalReason).toBe('Duplicate signup, same person twice');
  });

  test('764: reversal needs a reason, and a stranger gets the same 404 as a missing attribution', async () => {
    const attributionId = await makeAttribution(referredB.id, linkA.id);
    const noReason = makeRes();
    await reverseReferralAttribution(
      {
        user: { id: owner.id },
        params: { programId: program.id, attributionId },
        body: { reason: '  ' },
      },
      noReason
    );
    expect(noReason.statusCode).toBe(400);
    const strangerRes = makeRes();
    await reverseReferralAttribution(
      {
        user: { id: stranger.id },
        params: { programId: program.id, attributionId },
        body: { reason: 'Fraud' },
      },
      strangerRes
    );
    expect(strangerRes.statusCode).toBe(404);
    // The attribution is still pending after both refusals.
    expect((await attributionRow(attributionId)).status).toBe('pending');
  });

  test('764: reversing a confirmed attribution drops its earnings out of performance', async () => {
    const attributionId = await makeAttribution(referredC.id, linkA.id);
    await makeCommissionFor(referredC.id, 4000);
    expect(await convertReferralAttributions(pool)).toBeGreaterThanOrEqual(1);
    expect((await attributionRow(attributionId)).status).toBe('confirmed');
    let performance = await referralPerformance(pool, program.id);
    expect(performance.totals.earnedCents).toBe(4000);
    const res = makeRes();
    await reverseReferralAttribution(
      {
        user: { id: owner.id },
        params: { programId: program.id, attributionId },
        body: { reason: 'Chargeback fraud confirmed after conversion' },
      },
      res
    );
    expect(res.statusCode).toBe(200);
    expect(res.body.data.status).toBe('reversed');
    // Conversion history stays on the row, but earnings no longer count.
    expect(res.body.data.convertedAt).not.toBeNull();
    expect(res.body.data.firstCommissionCents).toBe(4000);
    performance = await referralPerformance(pool, program.id);
    expect(performance.totals.earnedCents).toBe(0);
    expect(performance.totals.reversed).toBe(2);
  });

  test('763: owner opens a reverse correction request; a second open request is 409; bad inputs are 400', async () => {
    const attributionId = await makeAttribution(referredB.id, linkB.id);
    const res = makeRes();
    await createCorrectionRequest(
      {
        user: { id: owner.id },
        params: { programId: program.id, attributionId },
        body: { requestedAction: 'reverse', reason: 'Wrong person, link shared in error' },
      },
      res
    );
    expect(res.statusCode).toBe(201);
    expect(res.body.data.status).toBe('pending');
    expect(res.body.data.requestedAction).toBe('reverse');
    expect(String(res.body.data.previousLinkId)).toBe(String(linkB.id));
    expect(res.body.data.targetLinkId).toBeNull();
    const again = makeRes();
    await createCorrectionRequest(
      {
        user: { id: owner.id },
        params: { programId: program.id, attributionId },
        body: { requestedAction: 'reverse', reason: 'Still wrong' },
      },
      again
    );
    expect(again.statusCode).toBe(409);
    const badAction = makeRes();
    await createCorrectionRequest(
      {
        user: { id: owner.id },
        params: { programId: program.id, attributionId },
        body: { requestedAction: 'delete', reason: 'Nope' },
      },
      badAction
    );
    expect(badAction.statusCode).toBe(400);
    const noReason = makeRes();
    await createCorrectionRequest(
      {
        user: { id: owner.id },
        params: { programId: program.id, attributionId },
        body: { requestedAction: 'reverse', reason: '' },
      },
      noReason
    );
    expect(noReason.statusCode).toBe(400);
    // The attribution itself is untouched while the request is open.
    expect((await attributionRow(attributionId)).status).toBe('pending');
  });

  test('G15-A10: two concurrent creates race the one-pending index; the loser is 409, never 500', async () => {
    // A dedicated link: the (referred, link) pair is unique, so this
    // test's attribution can never collide with the approve test's
    // (referredC, linkB) row below.
    const raceLink = await makeLink(owner.id, program.id, `corr-race-${tag}`);
    const attributionId = await makeAttribution(referredC.id, raceLink.id);
    try {
      const race = (reason) => (async () => {
        const res = makeRes();
        await createCorrectionRequest(
          {
            user: { id: owner.id },
            params: { programId: program.id, attributionId },
            body: { requestedAction: 'reverse', reason },
          },
          res
        );
        return res;
      })();
      const [first, second] = await Promise.all([race('First racer'), race('Second racer')]);
      // Whichever interleaving wins, exactly one create lands and the
      // other answers the 409 the pre-check returns: the partial unique
      // index on open requests is the backstop, and the catch must map
      // its 23505 to that 409 instead of 500ing.
      expect([first.statusCode, second.statusCode].sort()).toEqual([201, 409]);
      const loser = first.statusCode === 409 ? first : second;
      expect(JSON.stringify(loser.body)).toMatch(/already open/);
    } finally {
      // The suite's later tests count open requests and reuse
      // (referred, link) pairs: leave no trace behind.
      await pool.query(`DELETE FROM affiliate_referral_correction_requests WHERE attribution_id = $1`, [attributionId]);
      await pool.query(`DELETE FROM affiliate_referral_attributions WHERE id = $1`, [attributionId]);
    }
  });

  test('763: reassign needs a different link in the same program; the owner list shows the open request', async () => {
    const attributionId = await makeAttribution(referredA.id, linkB.id);
    const sameLink = makeRes();
    await createCorrectionRequest(
      {
        user: { id: owner.id },
        params: { programId: program.id, attributionId },
        body: { requestedAction: 'reassign', targetLinkId: linkB.id, reason: 'Same link' },
      },
      sameLink
    );
    expect(sameLink.statusCode).toBe(400);
    const noTarget = makeRes();
    await createCorrectionRequest(
      {
        user: { id: owner.id },
        params: { programId: program.id, attributionId },
        body: { requestedAction: 'reassign', reason: 'No target' },
      },
      noTarget
    );
    expect(noTarget.statusCode).toBe(400);
    const unknownTarget = makeRes();
    await createCorrectionRequest(
      {
        user: { id: owner.id },
        params: { programId: program.id, attributionId },
        body: { requestedAction: 'reassign', targetLinkId: 987654321, reason: 'Ghost link' },
      },
      unknownTarget
    );
    expect(unknownTarget.statusCode).toBe(404);
    const ok = makeRes();
    await createCorrectionRequest(
      {
        user: { id: owner.id },
        params: { programId: program.id, attributionId },
        body: { requestedAction: 'reassign', targetLinkId: linkA.id, reason: 'Shared under the wrong campaign label' },
      },
      ok
    );
    expect(ok.statusCode).toBe(201);
    expect(String(ok.body.data.targetLinkId)).toBe(String(linkA.id));
    const list = makeRes();
    await listCorrectionRequests(
      { user: { id: owner.id }, params: { programId: program.id }, query: { status: 'pending' } },
      list
    );
    expect(list.statusCode).toBe(200);
    expect(list.body.data.length).toBeGreaterThanOrEqual(2);
    expect(list.body.data.every((row) => row.status === 'pending')).toBe(true);
  });

  test('763: admin approves a reverse request and the attribution reverses with the correction as its reason; a second decide is 409', async () => {
    const attributionId = await makeAttribution(referredC.id, linkB.id);
    const created = makeRes();
    await createCorrectionRequest(
      {
        user: { id: owner.id },
        params: { programId: program.id, attributionId },
        body: { requestedAction: 'reverse', reason: 'Test account, not a real referral' },
      },
      created
    );
    expect(created.statusCode).toBe(201);
    const requestId = created.body.data.id;
    const decided = makeRes();
    await decideCorrectionRequest(
      {
        user: { id: admin.id },
        params: { requestId },
        body: { decision: 'approved', note: 'Verified with the referrer' },
      },
      decided
    );
    expect(decided.statusCode).toBe(200);
    expect(decided.body.data.status).toBe('approved');
    expect(decided.body.data.decidedBy).toBe(admin.id);
    expect(decided.body.data.decidedAt).not.toBeNull();
    // G15-A7 (D-904): the requester hears the decision with a stored,
    // titled notice (the type proves it sends through the real path).
    const { rows: [note] } = await pool.query(
      `SELECT title, body, data FROM notifications
        WHERE user_id = $1 AND type = 'affiliate_correction_request_decided'
        ORDER BY created_at DESC LIMIT 1`,
      [owner.id]
    );
    expect(note).toBeTruthy();
    expect(note.title).toBeTruthy();
    expect(note.body).toMatch(/approved/);
    expect(note.data.decision).toBe('approved');
    expect(note.data.params.decision).toBe('approved');
    const row = await attributionRow(attributionId);
    expect(row.status).toBe('reversed');
    expect(row.reversal_reason).toContain(`Correction #${requestId}`);
    expect(row.reversal_reason).toContain('Test account, not a real referral');
    const again = makeRes();
    await decideCorrectionRequest(
      { user: { id: admin.id }, params: { requestId }, body: { decision: 'approved' } },
      again
    );
    expect(again.statusCode).toBe(409);
  });

  test('763: admin declines a request and the attribution is untouched; unknown requests 404', async () => {
    const referredE = await makeUser();
    const attributionId = await makeAttribution(referredE.id, linkA.id);
    const created = makeRes();
    await createCorrectionRequest(
      {
        user: { id: owner.id },
        params: { programId: program.id, attributionId },
        body: { requestedAction: 'reverse', reason: 'Please reverse this one' },
      },
      created
    );
    const requestId = created.body.data.id;
    const decided = makeRes();
    await decideCorrectionRequest(
      {
        user: { id: admin.id },
        params: { requestId },
        body: { decision: 'declined', note: 'No evidence of an error' },
      },
      decided
    );
    expect(decided.statusCode).toBe(200);
    expect(decided.body.data.status).toBe('declined');
    expect((await attributionRow(attributionId)).status).toBe('pending');
    const unknown = makeRes();
    await decideCorrectionRequest(
      { user: { id: admin.id }, params: { requestId: 987654321 }, body: { decision: 'approved' } },
      unknown
    );
    expect(unknown.statusCode).toBe(404);
  });

  test('763: admin approves a reassign and the attribution moves links; a conflicting reassign stays pending on 409', async () => {
    // Referred B already has an attribution on linkA (from the 764 test
    // above) and a fresh one on linkB; reassigning the linkB row to linkA
    // would break the unique (referred user, link) pair.
    const { rows: [onA] } = await pool.query(
      `SELECT id FROM affiliate_referral_attributions
        WHERE referred_user_id = $1 AND referral_link_id = $2`,
      [referredB.id, linkA.id]
    );
    expect(onA).toBeDefined();
    const { rows: [onB] } = await pool.query(
      `SELECT id FROM affiliate_referral_attributions
        WHERE referred_user_id = $1 AND referral_link_id = $2 AND status = 'pending'`,
      [referredB.id, linkB.id]
    );
    expect(onB).toBeDefined();
    // The 763 test above left an open reverse request on this same
    // attribution; decline it first, or the one-open-request rule 409s
    // the reassign request below.
    const { rows: [openRequest] } = await pool.query(
      `SELECT id FROM affiliate_referral_correction_requests
        WHERE attribution_id = $1 AND status = 'pending'`,
      [onB.id]
    );
    expect(openRequest).toBeDefined();
    const declined = makeRes();
    await decideCorrectionRequest(
      { user: { id: admin.id }, params: { requestId: openRequest.id }, body: { decision: 'declined', note: 'Superseded by the reassign test' } },
      declined
    );
    expect(declined.statusCode).toBe(200);
    const created = makeRes();
    await createCorrectionRequest(
      {
        user: { id: owner.id },
        params: { programId: program.id, attributionId: onB.id },
        body: { requestedAction: 'reassign', targetLinkId: linkA.id, reason: 'Move to the right campaign' },
      },
      created
    );
    expect(created.statusCode).toBe(201);
    const conflict = makeRes();
    await decideCorrectionRequest(
      { user: { id: admin.id }, params: { requestId: created.body.data.id }, body: { decision: 'approved' } },
      conflict
    );
    expect(conflict.statusCode).toBe(409);
    // The request stays pending and the attribution stays put.
    const { rows: [stillPending] } = await pool.query(
      'SELECT status FROM affiliate_referral_correction_requests WHERE id = $1',
      [created.body.data.id]
    );
    expect(stillPending.status).toBe('pending');
    expect((await attributionRow(onB.id)).referral_link_id).toBe(String(linkB.id));

    // A clean reassign (referred A, linkA -> linkB... but A already has a
    // linkB row; use a fresh referred user instead).
    const referredD = await makeUser();
    const freshId = await makeAttribution(referredD.id, linkA.id);
    const created2 = makeRes();
    await createCorrectionRequest(
      {
        user: { id: owner.id },
        params: { programId: program.id, attributionId: freshId },
        body: { requestedAction: 'reassign', targetLinkId: linkB.id, reason: 'Wrong campaign label' },
      },
      created2
    );
    expect(created2.statusCode).toBe(201);
    const decided2 = makeRes();
    await decideCorrectionRequest(
      { user: { id: admin.id }, params: { requestId: created2.body.data.id }, body: { decision: 'approved' } },
      decided2
    );
    expect(decided2.statusCode).toBe(200);
    expect((await attributionRow(freshId)).referral_link_id).toBe(String(linkB.id));
  });

  test('763: admin list shows every request across programs', async () => {
    const res = makeRes();
    await listAdminCorrectionRequests({ user: { id: admin.id }, query: {} }, res);
    expect(res.statusCode).toBe(200);
    expect(res.body.data.length).toBeGreaterThanOrEqual(4);
    expect(res.body.data.some((row) => row.status === 'approved')).toBe(true);
    expect(res.body.data.some((row) => row.status === 'declined')).toBe(true);
    expect(res.body.data.some((row) => row.status === 'pending')).toBe(true);
  });

  // G15-A11 (D-912): the owner withdraws their own pending correction
  // request. The row lands in the terminal 'withdrawn' status with the
  // owner as decider, a second withdraw is 409, and the admin decide
  // guard can never decide it afterwards — the attribution stays put.
  test('G15-A11 (D-912): owner withdraws a pending correction request; a second withdraw is 409 and the admin can no longer decide it', async () => {
    const referred = await makeUser();
    const attributionId = await makeAttribution(referred.id, linkA.id);
    const created = makeRes();
    await createCorrectionRequest(
      {
        user: { id: owner.id },
        params: { programId: program.id, attributionId },
        body: { requestedAction: 'reverse', reason: 'Filed in error, please ignore' },
      },
      created
    );
    expect(created.statusCode).toBe(201);
    const requestId = created.body.data.id;
    const withdrawn = makeRes();
    await withdrawCorrectionRequest(
      { user: { id: owner.id }, params: { programId: program.id, requestId } },
      withdrawn
    );
    expect(withdrawn.statusCode).toBe(200);
    expect(withdrawn.body.success).toBe(true);
    expect(withdrawn.body.data.status).toBe('withdrawn');
    expect(withdrawn.body.data.decidedBy).toBe(owner.id);
    expect(withdrawn.body.data.decidedAt).not.toBeNull();
    const { rows: [row] } = await pool.query(
      'SELECT status, decided_by, decided_at FROM affiliate_referral_correction_requests WHERE id = $1',
      [requestId]
    );
    expect(row.status).toBe('withdrawn');
    expect(row.decided_by).toBe(owner.id);
    expect(row.decided_at).not.toBeNull();
    // The attribution is untouched by the withdrawal.
    expect((await attributionRow(attributionId)).status).toBe('pending');
    const again = makeRes();
    await withdrawCorrectionRequest(
      { user: { id: owner.id }, params: { programId: program.id, requestId } },
      again
    );
    expect(again.statusCode).toBe(409);
    const decided = makeRes();
    await decideCorrectionRequest(
      { user: { id: admin.id }, params: { requestId }, body: { decision: 'approved', note: 'Too late' } },
      decided
    );
    expect(decided.statusCode).toBe(409);
    expect((await attributionRow(attributionId)).status).toBe('pending');
  });

  // G15-A11 (D-912): a stranger's withdraw is the same 404 as a
  // missing request, never a peek at another owner's row, and the
  // request stays pending.
  test('G15-A11 (D-912): withdrawing another owner\'s correction request is 404 and leaves it pending', async () => {
    const referred = await makeUser();
    const attributionId = await makeAttribution(referred.id, linkA.id);
    const created = makeRes();
    await createCorrectionRequest(
      {
        user: { id: owner.id },
        params: { programId: program.id, attributionId },
        body: { requestedAction: 'reverse', reason: 'Filed in error, please ignore' },
      },
      created
    );
    expect(created.statusCode).toBe(201);
    const requestId = created.body.data.id;
    const strangerRes = makeRes();
    await withdrawCorrectionRequest(
      { user: { id: stranger.id }, params: { programId: program.id, requestId } },
      strangerRes
    );
    expect(strangerRes.statusCode).toBe(404);
    const { rows: [row] } = await pool.query(
      'SELECT status FROM affiliate_referral_correction_requests WHERE id = $1',
      [requestId]
    );
    expect(row.status).toBe('pending');
  });
});
