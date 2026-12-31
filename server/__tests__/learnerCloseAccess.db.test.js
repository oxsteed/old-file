'use strict';
const { fixtureContactParams } = require('./helpers/canonicalFixtureContact');

// Group 16 Slice 8j (846-850, D-995..D-999): Close access — real
// database execution tests.
//
// Verify-first: mentor consent has no expiry anywhere (consent rows
// carry granted_at/revoked_at only; the mentor read gates on status
// = 'granted' alone); no learner data download exists; a published
// portfolio can be set back to draft but its open shares and links
// stay open, so re-publishing silently resurrects access; guide
// completions have no correction path; and learn_enrollments has no
// exit state while cohort enrollment has withdraw. This suite pins
// the five closers: consent expiry closes access at read time and
// renewal is a fresh grant; the download is the learner's own record
// with no bearer tokens; withdrawal revokes shares and links in the
// same transaction and re-publish does not resurrect them; a
// correction voids a completion only through an admin decision; and
// a program exit closes the cohort enrollment and archives the
// program goal while keeping the learner's record, with re-enroll
// flipping the same row back. The program slug is distinct from
// every other learner suite, so rows never collide on the shared
// test database.
//
// Explicit opt-in to the shared disposable synthetic database; never
// load .env. The real learn router is mounted (supertest + real auth
// tokens), the same pattern as learnerRunCohorts.db.test.js.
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
const express = require('express');
const request = require('supertest');

jest.setTimeout(60000);

const PROGRAM_SLUG = 'close-access-test-plumbing';
const PROGRAM_CATEGORY = 'plumbing';
const FAUCET_GUIDE = 'fix-leaky-faucet';
const FAUCET_SKILL = 'fixing a leaky faucet';
const LINK_TOKEN = '0123456789abcdef'.repeat(4); // 64 chars: the link token CHECK requires exactly 64

function futureDate(days) {
  const d = new Date(Date.now() + days * 86400000);
  return d.toISOString().slice(0, 10);
}

test('learner close access DB suite requires explicit synthetic disposable database opt-in', () => {
  expect(permitted).toBe(Boolean(databaseUrl && permitted));
});

dbDescribe('close access against the real database', () => {
  let pool;
  let app;

  async function makeUser(firstName = 'Test', role = 'customer') {
    const id = crypto.randomUUID();
    const email = `learn8j-${id}@example.invalid`;
    await pool.query(
      `INSERT INTO users (id, email, password_hash, first_name, last_name, role, email_verified, is_active, totp_enabled, email_encrypted, email_blind_index, phone_encrypted, phone_blind_index)
       VALUES ($1, $2, 'x', $3, 'Fixture', $4, TRUE, TRUE, TRUE, $5, $6, $7, $8)`,
      [id, email, firstName, role, ...fixtureContactParams(id,email)],
    );
    return { id, email };
  }

  const tokenFor = (user) => require('../middleware/auth').generateTokens(user).accessToken;
  const auth = (call, user) => call.set('Authorization', `Bearer ${tokenFor(user)}`);

  let learnerUser;
  let mentorUser;
  let viewerUser;
  let stranger;
  let adminUser;
  const users = [];
  let programId;
  let cohortId;
  let portfolioId;

  beforeAll(async () => {
    pool = require('../db');
    app = express();
    app.use(express.json());
    app.use('/api/learn', require('../routes/learn'));
    app.use(require('../middleware/errorHandler').errorHandler);
    learnerUser = await makeUser('Learner');
    mentorUser = await makeUser('Morgan');
    viewerUser = await makeUser('Viewer');
    stranger = await makeUser('Stranger');
    adminUser = await makeUser('Admin', 'super_admin');
    users.push(learnerUser.id, mentorUser.id, viewerUser.id, stranger.id, adminUser.id);
    const { rows } = await pool.query(
      `INSERT INTO learn_programs (slug, category) VALUES ($1, $2)
       ON CONFLICT (slug) DO UPDATE SET category = EXCLUDED.category
       RETURNING id`,
      [PROGRAM_SLUG, PROGRAM_CATEGORY],
    );
    programId = rows[0].id;
    // Morgan is a mentor for plumbing, so consent and matches work.
    const profile = await auth(request(app).put('/api/learn/learner/mentors/profile'), mentorUser)
      .send({ skills: [FAUCET_SKILL], categories: [PROGRAM_CATEGORY], languages: ['en'] });
    expect(profile.status).toBe(200);
    // D-1301 (24): the fixture mentor is admin-approved so consent and
    // matching work in this suite.
    const approved = await auth(request(app).post(`/api/learn/admin/learn-mentors/${mentorUser.id}/review`), adminUser)
      .send({ decision: 'approve' });
    expect(approved.status).toBe(200);
  });

  afterAll(async () => {
    await pool.query(`DELETE FROM learner_training_corrections WHERE learner_id = ANY($1)`, [users]);
    await pool.query(`DELETE FROM learner_program_exits WHERE learner_id = ANY($1)`, [users]);
    await pool.query(`DELETE FROM learner_mentor_sessions WHERE learner_id = ANY($1) OR mentor_id = ANY($1)`, [users]);
    await pool.query(`DELETE FROM learner_mentor_matches WHERE learner_id = ANY($1) OR mentor_id = ANY($1)`, [users]);
    await pool.query(`DELETE FROM learner_mentor_consents WHERE learner_id = ANY($1) OR mentor_id = ANY($1)`, [users]);
    // The mentor profile (learn_mentors) and the baseline are this
    // suite's rows too: the 8c suite asserts its directory starts
    // empty, so a leaked profile breaks it in a shared-DB full run.
    await pool.query(`DELETE FROM learn_mentors WHERE user_id = ANY($1)`, [users]);
    await pool.query(`DELETE FROM learner_skill_baseline WHERE user_id = ANY($1)`, [users]);
    await pool.query(`DELETE FROM learner_portfolio_links WHERE created_by = ANY($1)`, [users]);
    await pool.query(`DELETE FROM learner_portfolio_shares WHERE created_by = ANY($1)`, [users]);
    await pool.query(`DELETE FROM learner_portfolio_items WHERE portfolio_id IN (SELECT id FROM learner_portfolios WHERE learner_id = ANY($1))`, [users]);
    await pool.query(`DELETE FROM learner_portfolios WHERE learner_id = ANY($1)`, [users]);
    await pool.query(`DELETE FROM learner_work_samples WHERE learner_id = ANY($1)`, [users]);
    await pool.query(`DELETE FROM learner_practice_revision_requests WHERE requested_by = ANY($1)`, [users]);
    await pool.query(`DELETE FROM learner_practice_submissions WHERE user_id = ANY($1)`, [users]);
    await pool.query(`DELETE FROM user_guide_completions WHERE user_id = ANY($1)`, [users]);
    await pool.query(`DELETE FROM learner_cohort_enrollments WHERE learner_id = ANY($1)`, [users]);
    await pool.query(`DELETE FROM learner_goals WHERE user_id = ANY($1)`, [users]);
    await pool.query(`DELETE FROM learn_enrollments WHERE user_id = ANY($1)`, [users]);
    if (cohortId) await pool.query(`DELETE FROM learner_cohorts WHERE id = $1`, [cohortId]);
    await pool.query(`DELETE FROM learn_programs WHERE id = $1`, [programId]);
    await pool.end();
  });

  // ── 846: Mentor access expiry ───────────────────────────────────────

  test('846: a consent grant carries a default 90-day expiry; the mentor read works while it is live', async () => {
    const granted = await auth(request(app).post(`/api/learn/learner/mentors/${mentorUser.id}/consent`), learnerUser)
      .send({ scope: ['goals', 'baseline', 'submissions', 'progress', 'receipts'] });
    expect(granted.status).toBe(201);
    expect(granted.body.consent.status).toBe('granted');
    expect(granted.body.consent.expired).toBe(false);
    const expiresAt = new Date(granted.body.consent.expiresAt).getTime();
    const expected = Date.now() + 90 * 86400000;
    expect(Math.abs(expiresAt - expected)).toBeLessThan(5 * 60 * 1000);

    const shared = await auth(request(app).get(`/api/learn/learner/mentors/learners/${learnerUser.id}/shared`), mentorUser);
    expect(shared.status).toBe(200);
    expect(shared.body.learner.displayName).toBe('Learner F.');
  });

  test('846: an expired consent closes access at read time; re-grant renews it', async () => {
    // Backdate the live grant so it reads as expired.
    await pool.query(
      `UPDATE learner_mentor_consents
          SET expires_at = NOW() - INTERVAL '1 day'
        WHERE learner_id = $1 AND mentor_id = $2 AND status = 'granted'`,
      [learnerUser.id, mentorUser.id],
    );
    const shared = await auth(request(app).get(`/api/learn/learner/mentors/learners/${learnerUser.id}/shared`), mentorUser);
    expect(shared.status).toBe(404);
    expect(shared.body.code).toBe('shared_learner_not_found');
    const match = await auth(request(app).post(`/api/learn/learner/mentors/${mentorUser.id}/matches`), learnerUser);
    expect(match.status).toBe(409);
    expect(match.body.code).toBe('consent_required');

    // An invalid duration is refused; a fresh 30-day grant renews.
    const bad = await auth(request(app).post(`/api/learn/learner/mentors/${mentorUser.id}/consent`), learnerUser)
      .send({ scope: ['goals'], duration_days: 7 });
    expect(bad.status).toBe(400);
    const renewed = await auth(request(app).post(`/api/learn/learner/mentors/${mentorUser.id}/consent`), learnerUser)
      .send({ scope: ['goals', 'baseline', 'submissions', 'progress', 'receipts'], duration_days: 30 });
    expect(renewed.status).toBe(201);
    expect(renewed.body.consent.expired).toBe(false);
    const expiresAt = new Date(renewed.body.consent.expiresAt).getTime();
    expect(Math.abs(expiresAt - (Date.now() + 30 * 86400000))).toBeLessThan(5 * 60 * 1000);
    const sharedAgain = await auth(request(app).get(`/api/learn/learner/mentors/learners/${learnerUser.id}/shared`), mentorUser);
    expect(sharedAgain.status).toBe(200);
  });

  // ── 847: Learner data download ──────────────────────────────────────

  test('847: the download returns the learner\'s own record; link tokens are never included', async () => {
    const baseline = await auth(request(app).put('/api/learn/learner/baseline'), learnerUser)
      .send({ skill_name: FAUCET_SKILL, level: 'learning' });
    expect(baseline.status).toBe(200);
    const done = await auth(request(app).post('/api/learn/completions'), learnerUser)
      .send({ guide_id: FAUCET_GUIDE });
    expect(done.status).toBe(200);

    const created = await auth(request(app).post('/api/learn/learner/portfolio'), learnerUser)
      .send({ title: 'Close access portfolio' });
    expect(created.status).toBe(201);
    portfolioId = created.body.portfolio.id;
    // A stored link with a known bearer token: the download must
    // list the link by metadata only and never carry the token.
    await pool.query(
      `INSERT INTO learner_portfolio_links (portfolio_id, created_by, token, items, expires_at)
       VALUES ($1, $2, $3, $4, NOW() + INTERVAL '30 days')`,
      [portfolioId, learnerUser.id, LINK_TOKEN, JSON.stringify({ workSampleIds: [], skillNames: [] })],
    );

    const download = await auth(request(app).get('/api/learn/learner/data/download'), learnerUser);
    expect(download.status).toBe(200);
    expect(download.headers['content-disposition']).toMatch(/^attachment; filename="oxsteed-learning-data-/);
    expect(download.body.learner.id).toBe(learnerUser.id);
    expect(download.body.baseline).toEqual([{ skillName: FAUCET_SKILL, level: 'learning' }]);
    expect(download.body.completions.map((r) => r.guideId)).toContain(FAUCET_GUIDE);
    expect(download.body.portfolio.id).toBe(portfolioId);
    expect(download.body.portfolio.links).toHaveLength(1);
    expect(download.body.portfolio.links[0]).not.toHaveProperty('token');
    expect(JSON.stringify(download.body)).not.toContain(LINK_TOKEN);
    // A stranger's download is their own record, never the learner's.
    const strangerDownload = await auth(request(app).get('/api/learn/learner/data/download'), stranger);
    expect(strangerDownload.status).toBe(200);
    expect(strangerDownload.body.learner.id).toBe(stranger.id);
    expect(strangerDownload.body.baseline).toEqual([]);
  });

  // ── 848: Portfolio withdrawal ───────────────────────────────────────

  test('848: withdrawing a published portfolio closes every open share and link; re-publish does not resurrect them', async () => {
    // The 847 test already created a portfolio for this learner (one
    // per learner); start from a clean one so the share/link counts
    // below are exact.
    await pool.query(`DELETE FROM learner_portfolio_links WHERE portfolio_id IN (SELECT id FROM learner_portfolios WHERE learner_id = $1)`, [learnerUser.id]);
    await pool.query(`DELETE FROM learner_portfolios WHERE learner_id = $1`, [learnerUser.id]);
    const created = await auth(request(app).post('/api/learn/learner/portfolio'), learnerUser)
      .send({ title: 'Close access portfolio' });
    expect(created.status).toBe(201);
    portfolioId = created.body.portfolio.id;
    // A work sample on the faucet practice submission, published
    // with the sample in the portfolio, shared with the approved
    // mentor (D-1937: shares go to approved mentors or the assessor).
    const sub = await auth(request(app).post('/api/learn/learner/practice'), learnerUser)
      .send({ guide_id: FAUCET_GUIDE, body: 'Turned the shutoff, swapped the washer, no drip.' });
    expect(sub.status).toBe(201);
    const sample = await auth(request(app).post('/api/learn/learner/work-samples'), learnerUser)
      .send({ submission_id: sub.body.submission.id, title: 'Faucet fix' });
    expect(sample.status).toBe(201);
    const sampleId = sample.body.sample.id;
    const item = await auth(request(app).post('/api/learn/learner/portfolio/items'), learnerUser)
      .send({ kind: 'work_sample', work_sample_id: sampleId });
    expect(item.status).toBe(201);
    const published = await auth(request(app).patch('/api/learn/learner/portfolio'), learnerUser)
      .send({ status: 'published' });
    expect(published.status).toBe(200);
    expect(published.body.portfolio.status).toBe('published');
    const share = await auth(request(app).post('/api/learn/learner/portfolio/shares'), learnerUser)
      .send({ viewer_id: mentorUser.id, items: { workSampleIds: [sampleId], skillNames: [] } });
    expect(share.status).toBe(201);
    const link = await auth(request(app).post('/api/learn/learner/portfolio/links'), learnerUser)
      .send({ items: { workSampleIds: [sampleId], skillNames: [] } });
    expect(link.status).toBe(201);
    const token = link.body.link.token;

    const withdrawn = await auth(request(app).post('/api/learn/learner/portfolio/withdraw'), learnerUser);
    expect(withdrawn.status).toBe(200);
    expect(withdrawn.body.portfolio.status).toBe('draft');
    expect(withdrawn.body.sharesRevoked).toBe(1);
    expect(withdrawn.body.linksRevoked).toBe(1);
    const sharedGone = await auth(request(app).get(`/api/learn/learner/portfolio/shared/${portfolioId}`), mentorUser);
    expect(sharedGone.status).toBe(404);
    const publicGone = await request(app).get(`/api/learn/portfolio/${token}`);
    expect(publicGone.status).toBe(404);

    // Re-publishing does not resurrect the revoked share or link.
    const republished = await auth(request(app).patch('/api/learn/learner/portfolio'), learnerUser)
      .send({ status: 'published' });
    expect(republished.status).toBe(200);
    const stillGone = await auth(request(app).get(`/api/learn/learner/portfolio/shared/${portfolioId}`), mentorUser);
    expect(stillGone.status).toBe(404);
    const publicStillGone = await request(app).get(`/api/learn/portfolio/${token}`);
    expect(publicStillGone.status).toBe(404);
    // Withdrawing the re-published portfolio revokes nothing new.
    const withdrawnAgain = await auth(request(app).post('/api/learn/learner/portfolio/withdraw'), learnerUser);
    expect(withdrawnAgain.status).toBe(200);
    expect(withdrawnAgain.body.sharesRevoked).toBe(0);
    expect(withdrawnAgain.body.linksRevoked).toBe(0);
  });

  test('848: withdrawing a draft portfolio is a 409', async () => {
    const draft = await auth(request(app).post('/api/learn/learner/portfolio/withdraw'), stranger);
    expect(draft.status).toBe(404);
    const created = await auth(request(app).post('/api/learn/learner/portfolio'), stranger)
      .send({ title: 'Draft only' });
    expect(created.status).toBe(201);
    const withdrawn = await auth(request(app).post('/api/learn/learner/portfolio/withdraw'), stranger);
    expect(withdrawn.status).toBe(409);
    expect(withdrawn.body.code).toBe('portfolio_not_published');
  });

  // ── 849: Training record correction ──────────────────────────────────

  test('849: a correction voids the completion only through an admin approval; a second open request is a 409', async () => {
    const done = await auth(request(app).post('/api/learn/completions'), learnerUser)
      .send({ guide_id: FAUCET_GUIDE });
    expect(done.status).toBe(200);
    const requested = await auth(request(app).post('/api/learn/learner/training-corrections'), learnerUser)
      .send({ guide_id: FAUCET_GUIDE, reason: 'I completed the wrong guide by mistake.' });
    expect(requested.status).toBe(201);
    expect(requested.body.correction.status).toBe('open');
    const correctionId = requested.body.correction.id;
    const dup = await auth(request(app).post('/api/learn/learner/training-corrections'), learnerUser)
      .send({ guide_id: FAUCET_GUIDE, reason: 'Again.' });
    expect(dup.status).toBe(409);
    expect(dup.body.code).toBe('correction_open');

    const queue = await auth(request(app).get('/api/learn/admin/corrections?status=open'), adminUser);
    expect(queue.status).toBe(200);
    expect(queue.body.corrections.map((c) => c.id)).toContain(correctionId);
    const approved = await auth(request(app).post(`/api/learn/admin/corrections/${correctionId}/decide`), adminUser)
      .send({ decision: 'approved' });
    expect(approved.status).toBe(200);
    expect(approved.body.correction.status).toBe('approved');
    // The completion is gone; the receipt no longer lists the guide.
    const receipts = await auth(request(app).get('/api/learn/learner/receipts'), learnerUser);
    expect(receipts.status).toBe(200);
    expect(receipts.body.receipts.map((r) => r.guideId)).not.toContain(FAUCET_GUIDE);
    const mine = await auth(request(app).get('/api/learn/learner/training-corrections'), learnerUser);
    expect(mine.body.corrections.map((c) => c.id)).toContain(correctionId);
  });

  test('849: a rejection needs a note; the learner can withdraw an open request; a stranger cannot touch it', async () => {
    const done = await auth(request(app).post('/api/learn/completions'), learnerUser)
      .send({ guide_id: FAUCET_GUIDE });
    expect(done.status).toBe(200);
    const requested = await auth(request(app).post('/api/learn/learner/training-corrections'), learnerUser)
      .send({ guide_id: FAUCET_GUIDE, reason: 'Please void this one too.' });
    expect(requested.status).toBe(201);
    const correctionId = requested.body.correction.id;

    const noNote = await auth(request(app).post(`/api/learn/admin/corrections/${correctionId}/decide`), adminUser)
      .send({ decision: 'rejected' });
    expect(noNote.status).toBe(400);
    const rejected = await auth(request(app).post(`/api/learn/admin/corrections/${correctionId}/decide`), adminUser)
      .send({ decision: 'rejected', note: 'The completion record matches the guide.' });
    expect(rejected.status).toBe(200);
    expect(rejected.body.correction.status).toBe('rejected');
    expect(rejected.body.correction.decisionNote).toBe('The completion record matches the guide.');
    // A decided request cannot be decided again.
    const again = await auth(request(app).post(`/api/learn/admin/corrections/${correctionId}/decide`), adminUser)
      .send({ decision: 'approved' });
    expect(again.status).toBe(409);

    const second = await auth(request(app).post('/api/learn/learner/training-corrections'), learnerUser)
      .send({ guide_id: FAUCET_GUIDE, reason: 'Changed my mind about the change.' });
    expect(second.status).toBe(201);
    const strangerWithdraw = await auth(request(app).post(`/api/learn/learner/training-corrections/${second.body.correction.id}/withdraw`), stranger);
    expect(strangerWithdraw.status).toBe(404);
    const withdrawn = await auth(request(app).post(`/api/learn/learner/training-corrections/${second.body.correction.id}/withdraw`), learnerUser);
    expect(withdrawn.status).toBe(200);
    expect(withdrawn.body.correction.status).toBe('withdrawn');
    // A correction for a guide with no completion is a 404.
    const missing = await auth(request(app).post('/api/learn/learner/training-corrections'), stranger)
      .send({ guide_id: FAUCET_GUIDE, reason: 'No completion of mine.' });
    expect(missing.status).toBe(404);
  });

  // ── 850: Program exit plan ──────────────────────────────────────────

  test('850: exiting a program closes the cohort enrollment and archives the program goal, and keeps the completions', async () => {
    const done = await auth(request(app).post('/api/learn/completions'), learnerUser)
      .send({ guide_id: FAUCET_GUIDE });
    expect(done.status).toBe(200);
    const enrolled = await auth(request(app).post(`/api/learn/programs/${PROGRAM_SLUG}/enroll`), learnerUser).send({});
    expect(enrolled.status).toBe(201);
    const created = await auth(request(app).post('/api/learn/admin/cohorts'), adminUser)
      .send({ program_id: programId, name: 'Close access cohort', starts_on: futureDate(1), ends_on: futureDate(30), capacity: 10 });
    expect(created.status).toBe(201);
    cohortId = created.body.cohort.id;
    const inCohort = await auth(request(app).post(`/api/learn/learner/cohorts/${cohortId}/enroll`), learnerUser).send({});
    expect(inCohort.status).toBe(201);
    const goal = await pool.query(
      `INSERT INTO learner_goals (user_id, kind, program_id, is_current, status)
       VALUES ($1, 'program', $2, TRUE, 'active') RETURNING id`,
      [learnerUser.id, programId],
    );
    expect(goal.rows).toHaveLength(1);

    const exit = await auth(request(app).post(`/api/learn/programs/${PROGRAM_SLUG}/exit`), learnerUser)
      .send({ reason: 'Moving to a different trade for now.' });
    expect(exit.status).toBe(201);
    expect(exit.body.exit.programSlug).toBe(PROGRAM_SLUG);
    expect(exit.body.exit.plan.cohortsClosed).toHaveLength(1);
    expect(exit.body.exit.plan.cohortsClosed[0].name).toBe('Close access cohort');
    expect(exit.body.exit.plan.goalArchived).toBe(true);
    expect(exit.body.exit.plan.completionsKept).toBe(1);
    expect(exit.body.exit.plan.kept).toContain('portfolio');

    const enrollments = await auth(request(app).get('/api/learn/programs'), learnerUser);
    const mine = enrollments.body.programs.find((p) => p.slug === PROGRAM_SLUG);
    expect(mine.enrollmentStatus).toBe('exited');
    const myCohorts = await auth(request(app).get('/api/learn/learner/cohorts/mine'), learnerUser);
    expect(myCohorts.body.cohorts.map((c) => c.id)).not.toContain(cohortId);
    const cohortRow = await pool.query(
      `SELECT status, withdrawn_at FROM learner_cohort_enrollments WHERE learner_id = $1 AND cohort_id = $2`,
      [learnerUser.id, cohortId],
    );
    expect(cohortRow.rows[0].status).toBe('withdrawn');
    expect(cohortRow.rows[0].withdrawn_at).toBeTruthy();
    const goals = await auth(request(app).get('/api/learn/learner/goals'), learnerUser);
    expect(goals.body.goals.map((g) => g.id)).not.toContain(goal.rows[0].id);
    const goalRow = await pool.query(`SELECT status, is_current FROM learner_goals WHERE id = $1`, [goal.rows[0].id]);
    expect(goalRow.rows[0].status).toBe('archived');
    expect(goalRow.rows[0].is_current).toBe(false);
    // The completion is kept: the receipt still lists the guide.
    const receipts = await auth(request(app).get('/api/learn/learner/receipts'), learnerUser);
    expect(receipts.body.receipts.map((r) => r.guideId)).toContain(FAUCET_GUIDE);
  });

  test('850: re-enrolling after an exit flips the same row back to enrolled', async () => {
    const exits = await auth(request(app).get('/api/learn/learner/program-exits'), learnerUser);
    expect(exits.status).toBe(200);
    expect(exits.body.exits).toHaveLength(1);
    expect(exits.body.exits[0].programSlug).toBe(PROGRAM_SLUG);
    const detail = await auth(request(app).get(`/api/learn/learner/program-exits/${exits.body.exits[0].id}`), learnerUser);
    expect(detail.status).toBe(200);
    expect(detail.body.exit.plan.cohortsClosed).toHaveLength(1);

    const enrolled = await auth(request(app).post(`/api/learn/programs/${PROGRAM_SLUG}/enroll`), learnerUser).send({});
    expect(enrolled.status).toBe(200);
    expect(enrolled.body.enrollment.status).toBe('enrolled');
    expect(enrolled.body.enrollment.exitedAt).toBeNull();
    const enrollments = await auth(request(app).get('/api/learn/programs'), learnerUser);
    expect(enrollments.body.programs.find((p) => p.slug === PROGRAM_SLUG).enrollmentStatus).toBe('enrolled');
    // The exit history stays.
    const exitsAfter = await auth(request(app).get('/api/learn/learner/program-exits'), learnerUser);
    expect(exitsAfter.body.exits).toHaveLength(1);
  });

  test('850: a completed program cannot be exited, and an already-exited enrollment cannot exit again', async () => {
    const enrolled = await auth(request(app).post(`/api/learn/programs/${PROGRAM_SLUG}/enroll`), stranger).send({});
    expect(enrolled.status).toBe(201);
    await pool.query(
      `UPDATE learn_enrollments SET status = 'completed', completed_at = NOW()
        WHERE user_id = $1 AND program_id = $2`,
      [stranger.id, programId],
    );
    const completedExit = await auth(request(app).post(`/api/learn/programs/${PROGRAM_SLUG}/exit`), stranger)
      .send({ reason: 'Already done.' });
    expect(completedExit.status).toBe(409);
    expect(completedExit.body.code).toBe('program_already_completed');

    // A learner with no enrollment gets a 404, not a 409.
    const noEnrollment = await auth(request(app).post('/api/learn/programs/not-a-program/exit'), stranger)
      .send({ reason: 'Not enrolled.' });
    expect(noEnrollment.status).toBe(404);

    const viewerEnrolled = await auth(request(app).post(`/api/learn/programs/${PROGRAM_SLUG}/enroll`), viewerUser).send({});
    expect(viewerEnrolled.status).toBe(201);
    const firstExit = await auth(request(app).post(`/api/learn/programs/${PROGRAM_SLUG}/exit`), viewerUser)
      .send({ reason: 'Leaving.' });
    expect(firstExit.status).toBe(201);
    const secondExit = await auth(request(app).post(`/api/learn/programs/${PROGRAM_SLUG}/exit`), viewerUser)
      .send({ reason: 'Leaving again.' });
    expect(secondExit.status).toBe(409);
    expect(secondExit.body.code).toBe('program_already_exited');
  });
});
