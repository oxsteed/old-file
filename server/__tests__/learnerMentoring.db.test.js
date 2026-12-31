'use strict';
const { fixtureContactParams } = require('./helpers/canonicalFixtureContact');

// Group 16 Slice 8c (811-815, D-893..D-897): Get mentoring —
// real-database execution tests.
//
// Verify-first: no mentor model exists anywhere — no mentor role, no
// instructor/coach flag, no instructor field on learn_programs, and
// user_skills (migration 039) is a paid marketplace listing, not
// mentoring. These tests pin the new tables and derivation rules
// against real guide rows (plumbing guides from the seeded catalog) —
// no invented guides, no invented skills: 'Washer replacement' is a
// real skill on the fix-leaky-faucet guide, and 'plumbing' is a real
// guide category.
//
// Explicit opt-in to the shared disposable synthetic database; never
// load .env. The real learn router is mounted (supertest + real auth
// tokens), the same pattern as learnerCompleteTraining.db.test.js.
// Synthetic users are tagged and never deleted (shared-DB user
// deletion is broken by the migration 514 no-delete RULE).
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

// Real seeded plumbing guides (migration 627). fix-leaky-faucet
// teaches 'Washer replacement'; unclog-drain is a second plumbing
// guide with different skills.
const FAUCET_SKILL = 'Washer replacement';

test('learner get mentoring DB suite requires explicit synthetic disposable database opt-in', () => {
  expect(permitted).toBe(Boolean(databaseUrl && permitted));
});

dbDescribe('get mentoring against the real database', () => {
  let pool;
  let app;

  async function makeUser(firstName = 'Test', role = 'customer') {
    const id = crypto.randomUUID();
    const email = `learn8c-${id}@example.invalid`;
    await pool.query(
      `INSERT INTO users (id, email, password_hash, first_name, last_name, role, email_verified, is_active, totp_enabled, email_encrypted, email_blind_index, phone_encrypted, phone_blind_index)
       VALUES ($1, $2, 'x', $3, 'Fixture', $4, TRUE, TRUE, TRUE, $5, $6, $7, $8)`,
      [id, email, firstName, role, ...fixtureContactParams(id,email)],
    );
    return { id, email };
  }

  const tokenFor = (user) => require('../middleware/auth').generateTokens(user).accessToken;
  const auth = (call, user) => call.set('Authorization', `Bearer ${tokenFor(user)}`);

  // D-1301 (24): a mentor profile enters the directory only after an
  // admin approves it; the fixture approves each profile it creates.
  async function approveMentor(mentor) {
    const res = await auth(
      request(app).post(`/api/learn/admin/learn-mentors/${mentor.id}/review`), adminUser,
    ).send({ decision: 'approve' });
    expect(res.status).toBe(200);
    return res;
  }

  let learnerUser;
  let mentorUser;
  let mentorUser2;
  let stranger;
  let adminUser;
  const users = [];

  beforeAll(async () => {
    pool = require('../db');
    app = express();
    app.use(express.json());
    app.use('/api/learn', require('../routes/learn'));
    app.use(require('../middleware/errorHandler').errorHandler);
    learnerUser = await makeUser('Learner');
    mentorUser = await makeUser('Morgan');
    mentorUser2 = await makeUser('Maya');
    stranger = await makeUser('Stranger');
    adminUser = await makeUser('Admin', 'super_admin');
    users.push(learnerUser.id, mentorUser.id, mentorUser2.id, stranger.id, adminUser.id);
    // The learner learns plumbing and is learning the faucet skill, so
    // matching has real stored facts to derive from.
    await auth(request(app).post('/api/learn/learner/goals'), learnerUser)
      .send({ kind: 'category', category: 'plumbing' });
    await auth(request(app).put('/api/learn/learner/baseline'), learnerUser)
      .send({ skill_name: FAUCET_SKILL, level: 'learning' });
  });

  afterAll(async () => {
    if (!pool) return;
    // Clean only this suite's rows; the synthetic users stay (514 RULE).
    await pool.query(`DELETE FROM learner_mentor_feedback WHERE learner_id = ANY($1) OR mentor_id = ANY($1)`, [users]);
    await pool.query(`DELETE FROM learner_mentor_sessions WHERE learner_id = ANY($1) OR mentor_id = ANY($1)`, [users]);
    await pool.query(`DELETE FROM learner_mentor_matches WHERE learner_id = ANY($1) OR mentor_id = ANY($1)`, [users]);
    await pool.query(`DELETE FROM learner_mentor_consents WHERE learner_id = ANY($1) OR mentor_id = ANY($1)`, [users]);
    await pool.query(`DELETE FROM learn_mentors WHERE user_id = ANY($1)`, [users]);
    await pool.query(`DELETE FROM learner_practice_revision_requests WHERE requested_by = ANY($1)`, [users]);
    await pool.query(`DELETE FROM learner_practice_submissions WHERE user_id = ANY($1)`, [users]);
    await pool.query(`DELETE FROM learner_skill_baseline WHERE user_id = ANY($1)`, [users]);
    await pool.query(`DELETE FROM learner_goals WHERE user_id = ANY($1)`, [users]);
    await pool.end();
  });

  // ── 811: Mentor matching ────────────────────────────────────────────
  test('811: a mentor profile is self-declared, listed, and read by id; strangers and inactive mentors are 404', async () => {
    // No profile yet: mine is 404, and the directory is empty.
    let mine = await auth(request(app).get('/api/learn/learner/mentors/profile/mine'), mentorUser);
    expect(mine.status).toBe(404);
    let list = await auth(request(app).get('/api/learn/learner/mentors'), learnerUser);
    expect(list.status).toBe(200);
    expect(list.body.mentors).toEqual([]);

    // Validation: an unknown category and an unsupported language fail.
    let bad = await auth(request(app).put('/api/learn/learner/mentors/profile'), mentorUser)
      .send({ skills: [FAUCET_SKILL], categories: ['not-a-category'], languages: ['en'] });
    expect(bad.status).toBe(400);
    bad = await auth(request(app).put('/api/learn/learner/mentors/profile'), mentorUser)
      .send({ skills: [FAUCET_SKILL], categories: ['plumbing'], languages: ['xx'] });
    expect(bad.status).toBe(400);

    // Create the profile: a real skill, a real category, English.
    const created = await auth(request(app).put('/api/learn/learner/mentors/profile'), mentorUser)
      .send({
        bio: 'Plumber for ten years. Happy to walk through your first fix.',
        skills: [FAUCET_SKILL],
        categories: ['plumbing'],
        languages: ['en'],
      });
    expect(created.status).toBe(200);
    expect(created.body.mentor.mentorId).toBe(mentorUser.id);
    expect(created.body.mentor.displayName).toBe('Morgan F.');
    expect(created.body.mentor.isActive).toBe(true);
    // D-1301 (24): a new profile starts pending approval — it is not
    // in the directory and cannot be read by id until an admin approves.
    expect(created.body.mentor.approvalStatus).toBe('pending_approval');
    list = await auth(request(app).get('/api/learn/learner/mentors'), learnerUser);
    expect(list.body.mentors).toEqual([]);
    const pendingDetail = await auth(request(app).get(`/api/learn/learner/mentors/${mentorUser.id}`), learnerUser);
    expect(pendingDetail.status).toBe(404);
    await approveMentor(mentorUser);

    // The learner sees the mentor in the directory; the mentor never
    // sees their own profile there.
    list = await auth(request(app).get('/api/learn/learner/mentors'), learnerUser);
    expect(list.body.mentors.map((m) => m.mentorId)).toEqual([mentorUser.id]);
    const selfList = await auth(request(app).get('/api/learn/learner/mentors'), mentorUser);
    expect(selfList.body.mentors).toEqual([]);

    // Filters: the skill and category match; another category does not.
    const bySkill = await auth(request(app).get('/api/learn/learner/mentors?skill=Washer%20replacement'), learnerUser);
    expect(bySkill.body.mentors.map((m) => m.mentorId)).toEqual([mentorUser.id]);
    const byOther = await auth(request(app).get('/api/learn/learner/mentors?category=electrical'), learnerUser);
    expect(byOther.body.mentors).toEqual([]);

    // Detail by id; a non-mentor id is the same 404 as a missing one.
    const detail = await auth(request(app).get(`/api/learn/learner/mentors/${mentorUser.id}`), learnerUser);
    expect(detail.status).toBe(200);
    expect(detail.body.mentor.bio).toMatch('Plumber for ten years');
    const missing = await auth(request(app).get(`/api/learn/learner/mentors/${stranger.id}`), learnerUser);
    expect(missing.status).toBe(404);

    // Deactivating removes the mentor from the directory and the
    // detail read; reactivating brings them back.
    await auth(request(app).put('/api/learn/learner/mentors/profile'), mentorUser)
      .send({ is_active: false });
    list = await auth(request(app).get('/api/learn/learner/mentors'), learnerUser);
    expect(list.body.mentors).toEqual([]);
    const gone = await auth(request(app).get(`/api/learn/learner/mentors/${mentorUser.id}`), learnerUser);
    expect(gone.status).toBe(404);
    await auth(request(app).put('/api/learn/learner/mentors/profile'), mentorUser)
      .send({ is_active: true });
    list = await auth(request(app).get('/api/learn/learner/mentors'), learnerUser);
    expect(list.body.mentors.map((m) => m.mentorId)).toEqual([mentorUser.id]);
  });

  test('811: suggestions derive from stored facts — shared learning skills and the goal category, never a score', async () => {
    const res = await auth(request(app).get('/api/learn/learner/mentors/suggested'), learnerUser);
    expect(res.status).toBe(200);
    expect(res.body.mentors.length).toBe(1);
    const [suggested] = res.body.mentors;
    expect(suggested.mentorId).toBe(mentorUser.id);
    expect(suggested.sharedSkills).toEqual([FAUCET_SKILL]);
    expect(suggested.sharedCategories).toEqual(['plumbing']);
    expect(suggested.sharedSkillCount).toBe(1);
    expect(suggested.sharedCategoryCount).toBe(1);
    expect(suggested).not.toHaveProperty('score');
  });

  // ── 812: Consent preview ────────────────────────────────────────────
  test('812: the preview shows the exact data that would be shared, and nothing is shared without a granted consent', async () => {
    // The learner submits real practice work so the preview has a
    // submission to show.
    const submitted = await auth(request(app).post('/api/learn/learner/practice'), learnerUser)
      .send({ guide_id: 'fix-leaky-faucet', body: 'Replaced the washer, no more drip.' });
    expect(submitted.status).toBe(201);

    const preview = await auth(
      request(app).get(`/api/learn/learner/mentors/${mentorUser.id}/consent/preview`), learnerUser,
    );
    expect(preview.status).toBe(200);
    expect(preview.body.mentor.mentorId).toBe(mentorUser.id);
    expect(preview.body.consent).toBeNull();
    expect(preview.body.scopes).toEqual(['goals', 'baseline', 'submissions', 'progress', 'receipts']);
    expect(preview.body.wouldShare.goals.goal.category).toBe('plumbing');
    expect(preview.body.wouldShare.baseline).toEqual(
      [{ skillName: FAUCET_SKILL, level: 'learning' }],
    );
    expect(preview.body.wouldShare.submissions).toHaveLength(1);
    expect(preview.body.wouldShare.submissions[0].body).toBe('Replaced the washer, no more drip.');
    expect(preview.body.wouldShare.progress.pathSummary.total).toBeGreaterThan(0);
    expect(preview.body.wouldShare.receipts).toEqual([]);

    // Before any consent the mentor reads nothing: the same 404 as a
    // missing learner, for the mentor and for a stranger alike.
    const denied = await auth(
      request(app).get(`/api/learn/learner/mentors/learners/${learnerUser.id}/shared`), mentorUser,
    );
    expect(denied.status).toBe(404);
    const strangerDenied = await auth(
      request(app).get(`/api/learn/learner/mentors/learners/${learnerUser.id}/shared`), stranger,
    );
    expect(strangerDenied.status).toBe(404);

    // Validation: an unknown scope and an empty scope fail.
    let bad = await auth(request(app).post(`/api/learn/learner/mentors/${mentorUser.id}/consent`), learnerUser)
      .send({ scope: ['goals', 'everything'] });
    expect(bad.status).toBe(400);
    bad = await auth(request(app).post(`/api/learn/learner/mentors/${mentorUser.id}/consent`), learnerUser)
      .send({ scope: [] });
    expect(bad.status).toBe(400);

    // A partial grant shares only the granted scopes.
    const granted = await auth(request(app).post(`/api/learn/learner/mentors/${mentorUser.id}/consent`), learnerUser)
      .send({ scope: ['goals', 'baseline'] });
    expect(granted.status).toBe(201);
    expect(granted.body.consent.scope).toEqual(['goals', 'baseline']);
    expect(granted.body.consent.status).toBe('granted');
    let shared = await auth(
      request(app).get(`/api/learn/learner/mentors/learners/${learnerUser.id}/shared`), mentorUser,
    );
    expect(shared.status).toBe(200);
    expect(shared.body.learner.displayName).toBe('Learner F.');
    expect(Object.keys(shared.body.data).sort()).toEqual(['baseline', 'goals']);
    expect(shared.body.data.baseline).toEqual([{ skillName: FAUCET_SKILL, level: 'learning' }]);

    // Granting again replaces the scope (the old row is revoked in the
    // same transaction); the mentor now sees everything.
    const widened = await auth(request(app).post(`/api/learn/learner/mentors/${mentorUser.id}/consent`), learnerUser)
      .send({ scope: ['goals', 'baseline', 'submissions', 'progress', 'receipts'] });
    expect(widened.status).toBe(201);
    expect(widened.body.consent.id).not.toBe(granted.body.consent.id);
    shared = await auth(
      request(app).get(`/api/learn/learner/mentors/learners/${learnerUser.id}/shared`), mentorUser,
    );
    expect(Object.keys(shared.body.data).sort()).toEqual(
      ['baseline', 'goals', 'progress', 'receipts', 'submissions'],
    );
    expect(shared.body.data.submissions).toHaveLength(1);

    // Revoking removes access immediately; a second revoke is 404.
    const revoked = await auth(
      request(app).post(`/api/learn/learner/mentors/${mentorUser.id}/consent/revoke`), learnerUser,
    );
    expect(revoked.status).toBe(200);
    expect(revoked.body.consent.status).toBe('revoked');
    const afterRevoke = await auth(
      request(app).get(`/api/learn/learner/mentors/learners/${learnerUser.id}/shared`), mentorUser,
    );
    expect(afterRevoke.status).toBe(404);
    const revokeAgain = await auth(
      request(app).post(`/api/learn/learner/mentors/${mentorUser.id}/consent/revoke`), learnerUser,
    );
    expect(revokeAgain.status).toBe(404);

    // Re-grant so later checkpoints have a consent to build on.
    const regranted = await auth(request(app).post(`/api/learn/learner/mentors/${mentorUser.id}/consent`), learnerUser)
      .send({ scope: ['goals', 'baseline', 'submissions', 'progress', 'receipts'] });
    expect(regranted.status).toBe(201);
  });

  // ── 813: Session booking ────────────────────────────────────────────
  test('813: a match needs a granted consent, and sessions refuse overlaps, past times, and closed matches', async () => {
    // A second mentor with the same skill, but no consent yet.
    const profile2 = await auth(request(app).put('/api/learn/learner/mentors/profile'), mentorUser2)
      .send({ skills: [FAUCET_SKILL], categories: ['plumbing'], languages: ['en'] });
    expect(profile2.status).toBe(200);
    await approveMentor(mentorUser2);

    // Matching without consent is refused, naming the missing consent.
    const noConsent = await auth(request(app).post(`/api/learn/learner/mentors/${mentorUser2.id}/matches`), learnerUser);
    expect(noConsent.status).toBe(409);
    expect(noConsent.body.code).toBe('consent_required');

    // Matching with a granted consent creates the match; repeating it
    // returns the same row instead of a duplicate.
    const created = await auth(request(app).post(`/api/learn/learner/mentors/${mentorUser.id}/matches`), learnerUser);
    expect(created.status).toBe(201);
    expect(created.body.match.status).toBe('active');
    expect(created.body.match.mentorDisplayName).toBe('Morgan F.');
    expect(created.body.match.learnerDisplayName).toBe('Learner F.');
    const again = await auth(request(app).post(`/api/learn/learner/mentors/${mentorUser.id}/matches`), learnerUser);
    expect(again.status).toBe(200);
    expect(again.body.match.id).toBe(created.body.match.id);
    const matchId = created.body.match.id;

    // Both sides list the match; a stranger lists none.
    const mine = await auth(request(app).get('/api/learn/learner/mentors/matches'), learnerUser);
    expect(mine.body.matches.map((m) => m.id)).toEqual([matchId]);
    const asMentor = await auth(request(app).get('/api/learn/learner/mentors/matches/as-mentor'), mentorUser);
    expect(asMentor.body.matches.map((m) => m.id)).toEqual([matchId]);
    const strangerMatches = await auth(request(app).get('/api/learn/learner/mentors/matches'), stranger);
    expect(strangerMatches.body.matches).toEqual([]);

    // Booking: a past time and a too-short duration fail.
    const past = await auth(request(app).post(`/api/learn/learner/mentors/matches/${matchId}/sessions`), learnerUser)
      .send({ scheduled_at: new Date(Date.now() - 3600 * 1000).toISOString(), duration_minutes: 30 });
    expect(past.status).toBe(400);
    const short = await auth(request(app).post(`/api/learn/learner/mentors/matches/${matchId}/sessions`), learnerUser)
      .send({ scheduled_at: new Date(Date.now() + 2 * 3600 * 1000).toISOString(), duration_minutes: 5 });
    expect(short.status).toBe(400);

    // Only the learner books: the mentor gets the same 404 as a
    // stranger on someone else's match.
    const mentorBooks = await auth(request(app).post(`/api/learn/learner/mentors/matches/${matchId}/sessions`), mentorUser)
      .send({ scheduled_at: new Date(Date.now() + 2 * 3600 * 1000).toISOString(), duration_minutes: 30 });
    expect(mentorBooks.status).toBe(404);

    const start = new Date(Date.now() + 2 * 3600 * 1000);
    const booked = await auth(request(app).post(`/api/learn/learner/mentors/matches/${matchId}/sessions`), learnerUser)
      .send({ scheduled_at: start.toISOString(), duration_minutes: 30 });
    expect(booked.status).toBe(201);
    expect(booked.body.session.status).toBe('scheduled');

    // An overlapping window for the same mentor is refused; a clear
    // window books fine.
    const overlap = await auth(request(app).post(`/api/learn/learner/mentors/matches/${matchId}/sessions`), learnerUser)
      .send({ scheduled_at: new Date(start.getTime() + 15 * 60000).toISOString(), duration_minutes: 30 });
    expect(overlap.status).toBe(409);
    expect(overlap.body.code).toBe('session_conflict');
    const later = await auth(request(app).post(`/api/learn/learner/mentors/matches/${matchId}/sessions`), learnerUser)
      .send({ scheduled_at: new Date(start.getTime() + 2 * 3600 * 1000).toISOString(), duration_minutes: 30 });
    expect(later.status).toBe(201);

    // Sessions list for both parties; a stranger gets 404.
    const listed = await auth(request(app).get(`/api/learn/learner/mentors/matches/${matchId}/sessions`), mentorUser);
    expect(listed.body.sessions).toHaveLength(2);
    const strangerList = await auth(request(app).get(`/api/learn/learner/mentors/matches/${matchId}/sessions`), stranger);
    expect(strangerList.status).toBe(404);

    // A session cannot complete before its time; cancelling works, and
    // a cancelled session cannot complete or cancel again.
    const tooEarly = await auth(request(app).post(`/api/learn/learner/mentors/sessions/${booked.body.session.id}/complete`), mentorUser);
    expect(tooEarly.status).toBe(409);
    expect(tooEarly.body.code).toBe('session_not_yet_due');
    const cancelled = await auth(request(app).post(`/api/learn/learner/mentors/sessions/${booked.body.session.id}/cancel`), learnerUser)
      .send({ reason: 'Something came up.' });
    expect(cancelled.status).toBe(200);
    expect(cancelled.body.session.status).toBe('cancelled');
    const cancelAgain = await auth(request(app).post(`/api/learn/learner/mentors/sessions/${booked.body.session.id}/cancel`), learnerUser)
      .send({ reason: 'Again.' });
    expect(cancelAgain.status).toBe(409);
    const completeCancelled = await auth(request(app).post(`/api/learn/learner/mentors/sessions/${booked.body.session.id}/complete`), learnerUser);
    expect(completeCancelled.status).toBe(409);

    // A session whose time has passed completes (seeded directly: the
    // API refuses to book the past, so the row is the only way in).
    const { rows } = await pool.query(
      `INSERT INTO learner_mentor_sessions (match_id, learner_id, mentor_id, scheduled_at, duration_minutes)
       VALUES ($1, $2, $3, NOW() - interval '2 hours', 30) RETURNING id`,
      [matchId, learnerUser.id, mentorUser.id],
    );
    const done = await auth(request(app).post(`/api/learn/learner/mentors/sessions/${rows[0].id}/complete`), mentorUser);
    expect(done.status).toBe(200);
    expect(done.body.session.status).toBe('completed');
    expect(done.body.session.completedAt).toBeTruthy();
  });

  // ── 814: Mentor feedback inbox ──────────────────────────────────────
  test('814: mentor feedback lands in the learner inbox, never rewrites the submission, and can ask for a revision', async () => {
    // The learner's practice submission from the 812 test, and the
    // active match from the 813 test, are the anchors.
    const practice = await auth(request(app).get('/api/learn/learner/practice'), learnerUser);
    expect(practice.body.submissions).toHaveLength(1);
    const submission = practice.body.submissions[0];
    const matches = await auth(request(app).get('/api/learn/learner/mentors/matches'), learnerUser);
    const matchId = matches.body.matches[0].id;
    const sessions = await auth(request(app).get(`/api/learn/learner/mentors/matches/${matchId}/sessions`), learnerUser);
    const scheduled = sessions.body.sessions.find((s) => s.status === 'scheduled');

    // Feedback needs an anchor; a stranger and an unmatched mentor get
    // the same 404 as a missing submission.
    const noAnchor = await auth(request(app).post('/api/learn/learner/mentors/feedback'), mentorUser)
      .send({ body: 'Nice work.' });
    expect(noAnchor.status).toBe(400);
    const strangerFeedback = await auth(request(app).post('/api/learn/learner/mentors/feedback'), stranger)
      .send({ submission_id: submission.id, body: 'Nice work.' });
    expect(strangerFeedback.status).toBe(404);
    const unmatched = await auth(request(app).post('/api/learn/learner/mentors/feedback'), mentorUser2)
      .send({ submission_id: submission.id, body: 'Nice work.' });
    expect(unmatched.status).toBe(404);

    // Feedback on the submission, with a revision request attached.
    const given = await auth(request(app).post('/api/learn/learner/mentors/feedback'), mentorUser)
      .send({
        submission_id: submission.id,
        body: 'Good first attempt — show the shutoff step and the washer size.',
        request_revision: true,
        revision_reason: 'Add the shutoff step and the washer size.',
      });
    expect(given.status).toBe(201);
    expect(given.body.feedback.mentorDisplayName).toBe('Morgan F.');
    expect(given.body.feedback.guideTitle).toBe(submission.guideTitle);
    expect(given.body.revisionRequest).toBeTruthy();
    expect(given.body.feedback.openRevisionRequestId).toBe(given.body.revisionRequest.id);
    const requestId = given.body.revisionRequest.id;

    // A second revision request while one is open is refused.
    const second = await auth(request(app).post('/api/learn/learner/mentors/feedback'), mentorUser)
      .send({
        submission_id: submission.id,
        body: 'One more thing.',
        request_revision: true,
        revision_reason: 'One more thing.',
      });
    expect(second.status).toBe(409);
    expect(second.body.code).toBe('revision_request_open');

    // The learner's inbox shows the feedback; the mentor's sent list
    // shows it too; the submission itself is untouched.
    const inbox = await auth(request(app).get('/api/learn/learner/mentors/feedback'), learnerUser);
    expect(inbox.body.feedback).toHaveLength(1);
    expect(inbox.body.feedback[0].body).toMatch('Good first attempt');
    const sent = await auth(request(app).get('/api/learn/learner/mentors/feedback/sent'), mentorUser);
    expect(sent.body.feedback).toHaveLength(1);
    const unchanged = await auth(request(app).get(`/api/learn/learner/practice/${submission.id}`), learnerUser);
    expect(unchanged.body.submission.body).toBe('Replaced the washer, no more drip.');
    expect(unchanged.body.submission.version).toBe(1);

    // The learner answers the mentor's revision request through the
    // 808 flow (D-890 extension): a new version, same thread.
    const revised = await auth(request(app).post(`/api/learn/learner/practice/${submission.id}/revisions`), learnerUser)
      .send({ revision_request_id: requestId, body: 'Replaced the washer, shut the valve first, washer is 1/2 inch.' });
    expect(revised.status).toBe(201);
    expect(revised.body.submission.version).toBe(2);

    // Feedback on a session lands in the same inbox. G16-A18: the
    // session must have been held, so its time moves into the past
    // first (it stays 'scheduled', held but not yet marked).
    await pool.query(
      `UPDATE learner_mentor_sessions SET scheduled_at = NOW() - interval '1 hour' WHERE id = $1`,
      [scheduled.id],
    );
    const sessionFeedback = await auth(request(app).post('/api/learn/learner/mentors/feedback'), mentorUser)
      .send({ session_id: scheduled.id, body: 'Great session — bring the wrench next time.' });
    expect(sessionFeedback.status).toBe(201);
    expect(sessionFeedback.body.feedback.sessionId).toBe(scheduled.id);
    const inboxAfter = await auth(request(app).get('/api/learn/learner/mentors/feedback'), learnerUser);
    expect(inboxAfter.body.feedback).toHaveLength(2);

    // A revoked consent closes the feedback door too: the mentor
    // reads nothing and writes nothing until consent is granted again.
    await auth(request(app).post(`/api/learn/learner/mentors/${mentorUser.id}/consent/revoke`), learnerUser);
    const afterRevoke = await auth(request(app).post('/api/learn/learner/mentors/feedback'), mentorUser)
      .send({ submission_id: submission.id, body: 'After revoke.' });
    expect(afterRevoke.status).toBe(404);
    const regranted = await auth(request(app).post(`/api/learn/learner/mentors/${mentorUser.id}/consent`), learnerUser)
      .send({ scope: ['goals', 'baseline', 'submissions', 'progress', 'receipts'] });
    expect(regranted.status).toBe(201);
  });

  // ── 815: Mentor reassignment ────────────────────────────────────────
  test('815: reassignment closes the old match as a stored state and opens a new one; the new mentor needs their own consent', async () => {
    const matches = await auth(request(app).get('/api/learn/learner/mentors/matches'), learnerUser);
    expect(matches.body.matches).toHaveLength(1);
    const oldMatch = matches.body.matches[0];
    expect(oldMatch.status).toBe('active');
    expect(oldMatch.mentorId).toBe(mentorUser.id);
    const sessions = await auth(request(app).get(`/api/learn/learner/mentors/matches/${oldMatch.id}/sessions`), learnerUser);
    const scheduled = sessions.body.sessions.find((s) => s.status === 'scheduled');
    expect(scheduled).toBeTruthy();

    // Reassigning to the second mentor without consent for them is
    // refused: consent is never inherited from the old mentor.
    const noConsent = await auth(request(app).post(`/api/learn/learner/mentors/matches/${oldMatch.id}/reassign`), learnerUser)
      .send({ new_mentor_id: mentorUser2.id, reason: 'Want a second opinion.' });
    expect(noConsent.status).toBe(409);
    expect(noConsent.body.code).toBe('consent_required');

    // Grant the new mentor consent, then reassign.
    const granted = await auth(request(app).post(`/api/learn/learner/mentors/${mentorUser2.id}/consent`), learnerUser)
      .send({ scope: ['goals', 'baseline', 'submissions', 'progress', 'receipts'] });
    expect(granted.status).toBe(201);
    const reassigned = await auth(request(app).post(`/api/learn/learner/mentors/matches/${oldMatch.id}/reassign`), learnerUser)
      .send({ new_mentor_id: mentorUser2.id, reason: 'Want a second opinion.' });
    expect(reassigned.status).toBe(201);
    expect(reassigned.body.closedMatch.id).toBe(oldMatch.id);
    expect(reassigned.body.closedMatch.status).toBe('closed');
    expect(reassigned.body.closedMatch.closedReason).toBe('Want a second opinion.');
    expect(reassigned.body.match.mentorId).toBe(mentorUser2.id);
    expect(reassigned.body.match.status).toBe('active');
    const newMatchId = reassigned.body.match.id;

    // Both matches are listed, old closed and new active; D-1295 (18)
    // auto-revokes the old mentor's consent with the match, so the
    // former mentor loses access when the match closes.
    const listed = await auth(request(app).get('/api/learn/learner/mentors/matches'), learnerUser);
    expect(listed.body.matches).toHaveLength(2);
    expect(listed.body.matches.find((m) => m.id === oldMatch.id).status).toBe('closed');
    const consentStill = await auth(request(app).get(`/api/learn/learner/mentors/${mentorUser.id}/consent`), learnerUser);
    expect(consentStill.body.consent.status).toBe('revoked');

    // Session history stays on the old match: its sessions still list,
    // but no new session can be booked there, and the old mentor cannot
    // give new session feedback after the close.
    const oldSessions = await auth(request(app).get(`/api/learn/learner/mentors/matches/${oldMatch.id}/sessions`), learnerUser);
    expect(oldSessions.body.sessions.map((s) => s.id)).toContain(scheduled.id);
    const bookClosed = await auth(request(app).post(`/api/learn/learner/mentors/matches/${oldMatch.id}/sessions`), learnerUser)
      .send({ scheduled_at: new Date(Date.now() + 6 * 3600 * 1000).toISOString(), duration_minutes: 30 });
    expect(bookClosed.status).toBe(409);
    expect(bookClosed.body.code).toBe('match_not_active');
    const feedbackClosed = await auth(request(app).post('/api/learn/learner/mentors/feedback'), mentorUser)
      .send({ session_id: scheduled.id, body: 'After the close.' });
    expect(feedbackClosed.status).toBe(404);

    // Reassigning the closed match, reassigning to the same mentor, and
    // a stranger reassigning are all refused.
    const reassignClosed = await auth(request(app).post(`/api/learn/learner/mentors/matches/${oldMatch.id}/reassign`), learnerUser)
      .send({ new_mentor_id: mentorUser.id, reason: 'Back again.' });
    expect(reassignClosed.status).toBe(409);
    const sameMentor = await auth(request(app).post(`/api/learn/learner/mentors/matches/${newMatchId}/reassign`), learnerUser)
      .send({ new_mentor_id: mentorUser2.id, reason: 'Same mentor.' });
    expect(sameMentor.status).toBe(400);
    const strangerReassign = await auth(request(app).post(`/api/learn/learner/mentors/matches/${newMatchId}/reassign`), stranger)
      .send({ new_mentor_id: mentorUser.id, reason: 'Not mine.' });
    expect(strangerReassign.status).toBe(404);
  });

  // ── G16-A7 (813/814): booking and session feedback need an active
  // consent, not just an active match ───────────────────────────────
  test('G16-A7: booking and session feedback refuse when consent expired or was revoked, and work again after re-grant', async () => {
    const learner2 = await makeUser('Learner2');
    const mentor3 = await makeUser('Milo');
    users.push(learner2.id, mentor3.id);
    await auth(request(app).put('/api/learn/learner/mentors/profile'), mentor3)
      .send({
        bio: 'Plumber for ten years.',
        skills: [FAUCET_SKILL],
        categories: ['plumbing'],
        languages: ['en'],
      });
    await approveMentor(mentor3);
    const granted = await auth(request(app).post(`/api/learn/learner/mentors/${mentor3.id}/consent`), learner2)
      .send({ scope: ['goals', 'baseline', 'submissions', 'progress', 'receipts'] });
    expect(granted.status).toBe(201);
    const created = await auth(request(app).post(`/api/learn/learner/mentors/${mentor3.id}/matches`), learner2);
    expect(created.status).toBe(201);
    const matchId = created.body.match.id;
    const book = (hours) => auth(
      request(app).post(`/api/learn/learner/mentors/matches/${matchId}/sessions`), learner2,
    ).send({ scheduled_at: new Date(Date.now() + hours * 3600 * 1000).toISOString(), duration_minutes: 30 });
    const feedback = (sessionId) => auth(
      request(app).post('/api/learn/learner/mentors/feedback'), mentor3,
    ).send({ session_id: sessionId, body: 'Good session.' });

    // Consent active: booking and session feedback both work.
    // G16-A18: feedback needs a held session, so the booked session's
    // time moves into the past before the mentor writes about it.
    const first = await book(2);
    expect(first.status).toBe(201);
    const sessionId = first.body.session.id;
    await pool.query(
      `UPDATE learner_mentor_sessions SET scheduled_at = NOW() - interval '1 hour' WHERE id = $1`,
      [sessionId],
    );
    const firstFeedback = await feedback(sessionId);
    expect(firstFeedback.status).toBe(201);

    // Expired consent: the match is still active, but booking and
    // session feedback both refuse with the consent gate.
    await pool.query(
      `UPDATE learner_mentor_consents SET expires_at = NOW() - interval '1 hour'
        WHERE learner_id = $1 AND mentor_id = $2 AND status = 'granted'`,
      [learner2.id, mentor3.id],
    );
    const expiredBook = await book(4);
    expect(expiredBook.status).toBe(409);
    expect(expiredBook.body.code).toBe('consent_required');
    const expiredFeedback = await feedback(sessionId);
    expect(expiredFeedback.status).toBe(409);
    expect(expiredFeedback.body.code).toBe('consent_required');

    // Re-granting restores both doors.
    const regranted = await auth(request(app).post(`/api/learn/learner/mentors/${mentor3.id}/consent`), learner2)
      .send({ scope: ['goals', 'baseline', 'submissions', 'progress', 'receipts'] });
    expect(regranted.status).toBe(201);
    const afterRegrant = await book(6);
    expect(afterRegrant.status).toBe(201);
    await pool.query(
      `UPDATE learner_mentor_sessions SET scheduled_at = NOW() - interval '1 hour' WHERE id = $1`,
      [afterRegrant.body.session.id],
    );
    const feedbackAfterRegrant = await feedback(afterRegrant.body.session.id);
    expect(feedbackAfterRegrant.status).toBe(201);

    // Revoking refuses both doors the same way.
    const revoked = await auth(request(app).post(`/api/learn/learner/mentors/${mentor3.id}/consent/revoke`), learner2);
    expect(revoked.status).toBe(200);
    const revokedBook = await book(8);
    expect(revokedBook.status).toBe(409);
    expect(revokedBook.body.code).toBe('consent_required');
    const revokedFeedback = await feedback(sessionId);
    expect(revokedFeedback.status).toBe(409);
    expect(revokedFeedback.body.code).toBe('consent_required');
  });
});
