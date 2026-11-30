'use strict';

// Group 16 Slice 8b (806-810, D-888..D-892): Complete training —
// real-database execution tests.
//
// Verify-first: the Learn domain already has a guide catalog
// (learn_guides, 117 published guides), per-guide completions
// (user_guide_completions: guide_id + completed_at only), guide opens
// (guide_view_events), XP events (pulse_score_events), category badges
// (skill_badges), and the 8a learner foundation (learner_goals,
// learner_skill_baseline, learn_guide_prerequisites, GET /learner/state
// with its derived path). What does not exist: any started/in-progress
// lesson state, any practice-task model, any revision request, any
// completion receipt, or any learning reminder delivery. These tests pin
// the new tables and derivation rules against real guide rows (plumbing
// guides from the seeded catalog) — no invented guides.
//
// Explicit opt-in to the shared disposable synthetic database; never
// load .env. The real learn router is mounted (supertest + real auth
// tokens), the same pattern as learnerStartLearning.db.test.js.
// Synthetic users are tagged and never deleted (shared-DB user deletion
// is broken by the migration 514 no-delete RULE).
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

// Real seeded plumbing guides (migration 627). fix-leaky-faucet is the
// Easy guide the progress tests open and complete; unclog-drain stays
// untouched so the not-started state is pinned too.
const FAUCET = 'fix-leaky-faucet';
const DRAIN = 'unclog-drain';
const TOILET = 'fix-running-toilet';

test('learner complete training DB suite requires explicit synthetic disposable database opt-in', () => {
  expect(permitted).toBe(Boolean(databaseUrl && permitted));
});

dbDescribe('complete training against the real database', () => {
  let pool;
  let app;

  async function makeUser(role = 'customer') {
    const id = crypto.randomUUID();
    const email = `learn8b-${id}@example.invalid`;
    await pool.query(
      `INSERT INTO users (id, email, password_hash, first_name, last_name, role, email_verified, is_active, totp_enabled)
       VALUES ($1, $2, 'x', 'Test', 'Fixture', $3, TRUE, TRUE, TRUE)`,
      [id, email, role],
    );
    return { id, email, role };
  }

  const tokenFor = (user) => require('../middleware/auth').generateTokens(user).accessToken;
  const auth = (call, user) => call.set('Authorization', `Bearer ${tokenFor(user)}`);

  let owner;
  let stranger;

  beforeAll(async () => {
    pool = require('../db');
    app = express();
    app.use(express.json());
    app.use('/api/learn', require('../routes/learn'));
    app.use(require('../middleware/errorHandler').errorHandler);
    owner = await makeUser('customer');
    stranger = await makeUser('customer');
    // The owner learns plumbing, so the path is real and non-empty.
    await auth(request(app).post('/api/learn/learner/goals'), owner)
      .send({ kind: 'category', category: 'plumbing' });
  });

  afterAll(async () => {
    if (!pool) return;
    // Clean only this suite's rows; the synthetic users stay (514 RULE).
    await pool.query(`DELETE FROM guide_view_events WHERE user_id IN ($1, $2)`, [owner.id, stranger.id]);
    await pool.query(`DELETE FROM user_guide_completions WHERE user_id IN ($1, $2)`, [owner.id, stranger.id]);
    await pool.query(`DELETE FROM learner_practice_revision_requests WHERE requested_by IN ($1, $2)`, [owner.id, stranger.id]);
    await pool.query(`DELETE FROM learner_practice_submissions WHERE user_id IN ($1, $2)`, [owner.id, stranger.id]);
    await pool.query(`DELETE FROM learner_reminder_settings WHERE user_id IN ($1, $2)`, [owner.id, stranger.id]);
    await pool.query(`DELETE FROM learner_goals WHERE user_id IN ($1, $2)`, [owner.id, stranger.id]);
    await pool.end();
  });

  // ── 806: Lesson progress ────────────────────────────────────────────
  test('806: progress derives from stored facts — not started, started on open, completed on completion', async () => {
    // Fresh: nothing opened, nothing completed.
    let progress = await auth(request(app).get('/api/learn/learner/progress'), owner);
    expect(progress.status).toBe(200);
    expect(progress.body.goal.category).toBe('plumbing');
    expect(progress.body.path.total).toBeGreaterThan(0);
    expect(progress.body.path.completed).toBe(0);
    expect(progress.body.path.started).toBe(0);
    const faucet = progress.body.path.items.find((i) => i.guideId === FAUCET);
    expect(faucet.progress).toEqual({
      status: 'not_started',
      firstViewedAt: null,
      completedAt: null,
    });
    const drain = progress.body.path.items.find((i) => i.guideId === DRAIN);
    expect(drain.progress.status).toBe('not_started');

    // The state read carries the same progress on each path item.
    let state = await auth(request(app).get('/api/learn/learner/state'), owner);
    expect(state.body.path.items.find((i) => i.guideId === FAUCET).progress.status)
      .toBe('not_started');
    expect(state.body.path.started).toBe(0);

    // Opening the lesson starts it: the view event is the stored fact.
    // recordView inserts fire-and-forget, so poll briefly for the row.
    const viewed = await auth(request(app).post('/api/learn/views'), owner)
      .send({ guide_id: FAUCET });
    expect(viewed.status).toBe(200);
    progress = null;
    for (let attempt = 0; attempt < 10 && progress?.body?.path?.started !== 1; attempt += 1) {
      progress = await auth(request(app).get('/api/learn/learner/progress'), owner);
      if (progress.body.path.started !== 1) await new Promise((r) => setTimeout(r, 200));
    }
    expect(progress.body.path.started).toBe(1);
    const started = progress.body.path.items.find((i) => i.guideId === FAUCET);
    expect(started.progress.status).toBe('started');
    expect(started.progress.firstViewedAt).toBeTruthy();
    expect(started.progress.completedAt).toBeNull();
    // The untouched lesson is still not started.
    expect(progress.body.path.items.find((i) => i.guideId === DRAIN).progress.status)
      .toBe('not_started');

    // Completing the lesson completes the progress; the view stays.
    const done = await auth(request(app).post('/api/learn/completions'), owner)
      .send({ guide_id: FAUCET, difficulty: 'Easy' });
    expect(done.status).toBe(200);
    progress = await auth(request(app).get('/api/learn/learner/progress'), owner);
    expect(progress.body.path.completed).toBe(1);
    expect(progress.body.path.started).toBe(0);
    const completed = progress.body.path.items.find((i) => i.guideId === FAUCET);
    expect(completed.progress.status).toBe('completed');
    expect(completed.progress.completedAt).toBeTruthy();
    expect(completed.progress.firstViewedAt).toBeTruthy();
    expect(completed.state).toBe('completed');
  });

  test('806: an anonymous open never counts as a start, and a stranger sees only their own progress', async () => {
    // Anonymous views record a NULL user_id; the stranger has no goal and
    // no views, so their progress is empty even after this anonymous open.
    const anon = await request(app).post('/api/learn/views').send({ guide_id: DRAIN });
    expect(anon.status).toBe(200);
    const strangerProgress = await auth(request(app).get('/api/learn/learner/progress'), stranger);
    expect(strangerProgress.status).toBe(200);
    expect(strangerProgress.body.goal).toBeNull();
    expect(strangerProgress.body.path.total).toBe(0);
    expect(strangerProgress.body.enrollments).toEqual([]);
    const unauth = await request(app).get('/api/learn/learner/progress');
    expect(unauth.status).toBe(401);
  });

  // ── 807: Practice task submission ───────────────────────────────────
  test('807: first submission stores text work, a second first submission is 409, scope is owner-only', async () => {
    const created = await auth(request(app).post('/api/learn/learner/practice'), owner)
      .send({ guide_id: FAUCET, body: 'I shut off the valve, removed the handle, and swapped the washer.', link_url: 'https://example.invalid/faucet-notes' });
    expect(created.status).toBe(201);
    expect(created.body.submission.guideId).toBe(FAUCET);
    expect(created.body.submission.guideTitle).toBeTruthy();
    expect(created.body.submission.version).toBe(1);
    expect(created.body.submission.revisionOfId).toBeNull();
    expect(created.body.submission.status).toBe('submitted');
    const submissionId = created.body.submission.id;

    // A second first submission for the same lesson is 409 naming the row.
    const dup = await auth(request(app).post('/api/learn/learner/practice'), owner)
      .send({ guide_id: FAUCET, body: 'Trying again.' });
    expect(dup.status).toBe(409);
    expect(dup.body.code).toBe('submission_exists');
    expect(dup.body.submissionId).toBe(submissionId);

    // A different lesson takes its own first submission.
    const drain = await auth(request(app).post('/api/learn/learner/practice'), owner)
      .send({ guide_id: DRAIN, body: 'Ran the snake, cleared the trap.' });
    expect(drain.status).toBe(201);

    // Validation: empty body, oversized body, bad link, unknown guide.
    const empty = await auth(request(app).post('/api/learn/learner/practice'), owner)
      .send({ guide_id: DRAIN, body: '   ' });
    expect(empty.status).toBe(400);
    const badLink = await auth(request(app).post('/api/learn/learner/practice'), owner)
      .send({ guide_id: DRAIN, body: 'Work.', link_url: 'ftp://example.invalid/x' });
    expect(badLink.status).toBe(400);
    const unknown = await auth(request(app).post('/api/learn/learner/practice'), owner)
      .send({ guide_id: 'no-such-guide', body: 'Work.' });
    expect(unknown.status).toBe(404);

    // The list is the owner's own; the detail carries versions (one so far).
    const listed = await auth(request(app).get('/api/learn/learner/practice'), owner);
    expect(listed.status).toBe(200);
    expect(listed.body.submissions.map((s) => s.guideId).sort()).toEqual([DRAIN, FAUCET].sort());
    const detail = await auth(request(app).get(`/api/learn/learner/practice/${submissionId}`), owner);
    expect(detail.status).toBe(200);
    expect(detail.body.submission.id).toBe(submissionId);
    expect(detail.body.versions).toHaveLength(1);
    expect(detail.body.openRevisionRequests).toEqual([]);

    // A stranger gets the same 404 as a missing submission, and an empty list.
    const strangerDetail = await auth(request(app).get(`/api/learn/learner/practice/${submissionId}`), stranger);
    expect(strangerDetail.status).toBe(404);
    const strangerList = await auth(request(app).get('/api/learn/learner/practice'), stranger);
    expect(strangerList.body.submissions).toEqual([]);
    const unauth = await request(app).get('/api/learn/learner/practice');
    expect(unauth.status).toBe(401);
  });

  // ── 808: Revision request ───────────────────────────────────────────
  test('808: revision request never edits the original; a new version supersedes it in one transaction', async () => {
    // A fresh first submission for the toilet lesson (the 807 test already
    // owns the faucet and drain threads, so this one stays independent).
    const created = await auth(request(app).post('/api/learn/learner/practice'), owner)
      .send({ guide_id: TOILET, body: 'First attempt: the flapper kept sticking.' });
    expect(created.status).toBe(201);
    const submissionId = created.body.submission.id;

    // A request needs a reason; a stranger cannot request on it.
    const noReason = await auth(
      request(app).post(`/api/learn/learner/practice/${submissionId}/revision-requests`), owner,
    ).send({ reason: '  ' });
    expect(noReason.status).toBe(400);
    const strangerReq = await auth(
      request(app).post(`/api/learn/learner/practice/${submissionId}/revision-requests`), stranger,
    ).send({ reason: 'Let me fix this.' });
    expect(strangerReq.status).toBe(404);

    const requested = await auth(
      request(app).post(`/api/learn/learner/practice/${submissionId}/revision-requests`), owner,
    ).send({ reason: 'I used the wrong end of the snake.' });
    expect(requested.status).toBe(201);
    expect(requested.body.revisionRequest.status).toBe('open');
    const requestId = requested.body.revisionRequest.id;

    // A second open request on the same thread is 409 naming the open one.
    const second = await auth(
      request(app).post(`/api/learn/learner/practice/${submissionId}/revision-requests`), owner,
    ).send({ reason: 'Another reason.' });
    expect(second.status).toBe(409);
    expect(second.body.code).toBe('revision_request_open');
    expect(second.body.revisionRequestId).toBe(requestId);

    // A new version without the open request id is 409.
    const noRequest = await auth(
      request(app).post(`/api/learn/learner/practice/${submissionId}/revisions`), owner,
    ).send({ body: 'Revised attempt.' });
    expect(noRequest.status).toBe(400);

    // The new version supersedes the request; the original is untouched.
    const revised = await auth(
      request(app).post(`/api/learn/learner/practice/${submissionId}/revisions`), owner,
    ).send({ revision_request_id: requestId, body: 'Second attempt: fed the snake slowly, cleared the trap.' });
    expect(revised.status).toBe(201);
    expect(revised.body.submission.version).toBe(2);
    expect(revised.body.submission.revisionOfId).toBe(submissionId);
    expect(revised.body.submission.body).toContain('Second attempt');

    const detail = await auth(request(app).get(`/api/learn/learner/practice/${submissionId}`), owner);
    expect(detail.body.versions).toHaveLength(2);
    expect(detail.body.versions[0].body).toContain('First attempt');
    expect(detail.body.versions[1].body).toContain('Second attempt');
    expect(detail.body.openRevisionRequests).toEqual([]);
    const requests = await auth(
      request(app).get(`/api/learn/learner/practice/${submissionId}/revision-requests`), owner,
    );
    expect(requests.body.revisionRequests).toHaveLength(1);
    expect(requests.body.revisionRequests[0].status).toBe('superseded');
    expect(requests.body.revisionRequests[0].resolvedAt).toBeTruthy();

    // The superseded request cannot carry another version.
    const reuse = await auth(
      request(app).post(`/api/learn/learner/practice/${submissionId}/revisions`), owner,
    ).send({ revision_request_id: requestId, body: 'Third attempt.' });
    expect(reuse.status).toBe(409);
    expect(reuse.body.code).toBe('revision_request_not_open');

    // A fresh request can be withdrawn while open; withdrawing again is 409.
    const fresh = await auth(
      request(app).post(`/api/learn/learner/practice/${submissionId}/revision-requests`), owner,
    ).send({ reason: 'Actually the second version stands.' });
    expect(fresh.status).toBe(201);
    const withdrawn = await auth(
      request(app).post(`/api/learn/learner/practice/revision-requests/${fresh.body.revisionRequest.id}/withdraw`), owner,
    );
    expect(withdrawn.status).toBe(200);
    expect(withdrawn.body.revisionRequest.status).toBe('withdrawn');
    const withdrawnAgain = await auth(
      request(app).post(`/api/learn/learner/practice/revision-requests/${fresh.body.revisionRequest.id}/withdraw`), owner,
    );
    expect(withdrawnAgain.status).toBe(409);
    const strangerWithdraw = await auth(
      request(app).post(`/api/learn/learner/practice/revision-requests/${fresh.body.revisionRequest.id}/withdraw`), stranger,
    );
    expect(strangerWithdraw.status).toBe(404);
  });

  // ── 809: Completion receipt ─────────────────────────────────────────
  test('809: receipt derives from stored facts — completion, XP, goal — and a missing XP event renders as none', async () => {
    // The faucet was completed in the 806 test (Easy, 10 XP).
    const receipt = await auth(request(app).get(`/api/learn/learner/receipts/${FAUCET}`), owner);
    expect(receipt.status).toBe(200);
    expect(receipt.body.receipt.guideId).toBe(FAUCET);
    expect(receipt.body.receipt.title).toBeTruthy();
    expect(receipt.body.receipt.category).toBe('plumbing');
    expect(receipt.body.receipt.completedAt).toBeTruthy();
    expect(receipt.body.receipt.xpAwarded).toBe(10);
    expect(receipt.body.receipt.badge).toBeNull();
    expect(receipt.body.receipt.countsToward.goal).not.toBeNull();
    expect(receipt.body.receipt.countsToward.goal.category).toBe('plumbing');
    expect(receipt.body.receipt.countsToward.enrollment).toBeNull();
    expect(receipt.body.receipt.prerequisites).toEqual([]);

    // A lesson that is not completed has no receipt; neither does an
    // unknown guide, and a stranger gets the same 404 as a missing one.
    const uncompleted = await auth(request(app).get(`/api/learn/learner/receipts/${DRAIN}`), owner);
    expect(uncompleted.status).toBe(404);
    expect(uncompleted.body.code).toBe('receipt_not_found');
    const unknown = await auth(request(app).get('/api/learn/learner/receipts/no-such-guide'), owner);
    expect(unknown.status).toBe(404);
    const strangerReceipt = await auth(request(app).get(`/api/learn/learner/receipts/${FAUCET}`), stranger);
    expect(strangerReceipt.status).toBe(404);

    // The list carries the completed lesson only.
    const listed = await auth(request(app).get('/api/learn/learner/receipts'), owner);
    expect(listed.status).toBe(200);
    expect(listed.body.receipts.map((r) => r.guideId)).toContain(FAUCET);
    expect(listed.body.receipts.map((r) => r.guideId)).not.toContain(DRAIN);
    expect(listed.body.receipts.find((r) => r.guideId === FAUCET).xpAwarded).toBe(10);

    // A missing XP event renders as no XP, never a recomputed number:
    // delete the event row, read the receipt, then restore the row.
    await pool.query(
      `DELETE FROM pulse_score_events
        WHERE user_id = $1 AND event_type = 'learn_guide_completion' AND source_id = $2`,
      [owner.id, FAUCET],
    );
    const noXp = await auth(request(app).get(`/api/learn/learner/receipts/${FAUCET}`), owner);
    expect(noXp.status).toBe(200);
    expect(noXp.body.receipt.xpAwarded).toBeNull();
    await pool.query(
      `INSERT INTO pulse_score_events (user_id, event_type, source, source_id, xp_awarded, metadata)
       VALUES ($1, 'learn_guide_completion', 'learn', $2, 10, '{"guide_id":"fix-leaky-faucet","difficulty":"Easy"}')
       ON CONFLICT DO NOTHING`,
      [owner.id, FAUCET],
    );
    const restored = await auth(request(app).get(`/api/learn/learner/receipts/${FAUCET}`), owner);
    expect(restored.body.receipt.xpAwarded).toBe(10);
  });

  // ── 810: Learning reminder settings ─────────────────────────────────
  test('810: reminder settings default ON, partial updates never reset omitted fields, scope is owner-only', async () => {
    // No row yet: the defaults are returned and marked unstored.
    const fresh = await auth(request(app).get('/api/learn/learner/reminders'), owner);
    expect(fresh.status).toBe(200);
    expect(fresh.body.settings).toEqual({
      enabled: true,
      cadence: 'daily',
      continueNudges: true,
      milestoneReminders: true,
      stored: false,
      updatedAt: null,
    });

    // A partial update stores only what it sets; the rest stays default.
    const weekly = await auth(request(app).put('/api/learn/learner/reminders'), owner)
      .send({ cadence: 'weekly' });
    expect(weekly.status).toBe(200);
    expect(weekly.body.settings.cadence).toBe('weekly');
    expect(weekly.body.settings.enabled).toBe(true);
    expect(weekly.body.settings.stored).toBe(true);

    // Turning reminders off, then changing only the cadence, keeps them off.
    const off = await auth(request(app).put('/api/learn/learner/reminders'), owner)
      .send({ enabled: false, continue_nudges: false });
    expect(off.status).toBe(200);
    expect(off.body.settings.enabled).toBe(false);
    expect(off.body.settings.continueNudges).toBe(false);
    expect(off.body.settings.milestoneReminders).toBe(true);
    const again = await auth(request(app).put('/api/learn/learner/reminders'), owner)
      .send({ cadence: 'daily' });
    expect(again.status).toBe(200);
    expect(again.body.settings.enabled).toBe(false);
    expect(again.body.settings.cadence).toBe('daily');
    expect(again.body.settings.continueNudges).toBe(false);

    // Validation: bad cadence, non-boolean, empty body.
    const badCadence = await auth(request(app).put('/api/learn/learner/reminders'), owner)
      .send({ cadence: 'hourly' });
    expect(badCadence.status).toBe(400);
    const badBool = await auth(request(app).put('/api/learn/learner/reminders'), owner)
      .send({ enabled: 'yes' });
    expect(badBool.status).toBe(400);
    const empty = await auth(request(app).put('/api/learn/learner/reminders'), owner)
      .send({});
    expect(empty.status).toBe(400);

    // A stranger's settings are their own defaults, never the owner's.
    const strangerSettings = await auth(request(app).get('/api/learn/learner/reminders'), stranger);
    expect(strangerSettings.body.settings.stored).toBe(false);
    expect(strangerSettings.body.settings.enabled).toBe(true);
    const unauth = await request(app).get('/api/learn/learner/reminders');
    expect(unauth.status).toBe(401);
  });
});
