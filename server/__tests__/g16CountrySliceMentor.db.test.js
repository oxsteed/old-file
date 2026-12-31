'use strict';
const { fixtureContactParams } = require('./helpers/canonicalFixtureContact');

// G16 country slice (mentor/assessment/reminder findings A13-A18)
// against the real database, through the real learn router:
//
//   A13 reminder worker: eligibility predicates in SQL + keyset
//       pagination, so learner 101+ is reached even when the first
//       batch by id is already delivered / already reminded.
//   A16 check-then-update races: status-guarded transitions, the
//       loser 409s and no losing-outcome notice is sent.
//   A14 a re-requested assessment notifies the new assessor.
//   A15 an admin cannot review their own mentor profile.
//   A17 prerequisite picker contract (admin guide list carries
//       status) and concurrent opposite prerequisite inserts cannot
//       commit a cycle.
//   A18 session feedback only on a held session (completed, or
//       scheduled with its time past, per completeSession).
//
// Explicit opt-in to a disposable synthetic database; never load
// .env. The gate accepts the shared test database and the per-slice
// disposable databases (credit_statement_test*), the same pattern as
// learnerPrerequisitesAdmin.db.test.js. Synthetic users are tagged
// and never deleted (shared-DB user deletion is broken by the
// migration 514 no-delete RULE); the A13 fixture users use crafted
// low UUIDs so they sort ahead of random-UUID users from other
// suites, and their rows are reset on setup so a re-run is clean.
jest.unmock('pg');
const databaseUrl = process.env.STATEMENT_TEST_DATABASE_URL;
const permitted = (() => {
  try {
    const u = new URL(databaseUrl);
    return ['postgres:', 'postgresql:'].includes(u.protocol)
      && ['127.0.0.1', 'localhost', '[::1]'].includes(u.hostname)
      && /^\/credit_statement_test/.test(u.pathname);
  } catch { return false; }
})();
if (permitted) process.env.DATABASE_URL = databaseUrl;
const dbDescribe = permitted ? describe : describe.skip;
const crypto = require('crypto');
const express = require('express');
const request = require('supertest');

jest.setTimeout(120000);

const FAUCET_GUIDE = 'fix-leaky-faucet';
const FAUCET_SKILL = 'Washer replacement';

test('g16 country slice DB suite requires explicit synthetic disposable database opt-in', () => {
  expect(permitted).toBe(Boolean(databaseUrl && permitted));
});

dbDescribe('G16 country slice (A13-A18) against the real database', () => {
  let pool;
  let app;
  let learnerUser;
  let learner2User;
  let mentorUser;
  let mentor2User;
  let adminUser;
  let admin2User;
  let matchId;
  let assessmentId;
  let criterionLevels;
  const users = [];
  const guideIds = [];
  // A13 fixture: 101 already-served learners ahead of one target.
  const fixtureIds = Array.from({ length: 102 }, (_, i) => (
    `00000000-0000-4000-8000-${(i + 1).toString(16).padStart(12, '0')}`
  ));
  const targetId = fixtureIds[fixtureIds.length - 1];

  const tokenFor = (user) => require('../middleware/auth').generateTokens(user).accessToken;
  const auth = (call, user) => call.set('Authorization', `Bearer ${tokenFor(user)}`);

  async function makeUser(firstName, role = 'customer') {
    const id = crypto.randomUUID();
    const email = `learn-g16country-${id}@example.invalid`;
    await pool.query(
      `INSERT INTO users (id, email, password_hash, first_name, last_name, role, email_verified, is_active, totp_enabled, email_encrypted, email_blind_index, phone_encrypted, phone_blind_index)
       VALUES ($1, $2, 'x', $3, 'Fixture', $4, TRUE, TRUE, TRUE, $5, $6, $7, $8)`,
      [id, email, firstName, role, ...fixtureContactParams(id,email)],
    );
    users.push(id);
    return { id, email };
  }

  async function noticesFor(userId, type, dataKey, dataValue) {
    const { rows } = await pool.query(
      `SELECT id, type, data FROM notifications
        WHERE user_id = $1 AND type = $2
          AND ($3::text IS NULL OR data->>$3 = $4)
        ORDER BY id ASC`,
      [userId, type, dataKey || null, dataValue || null],
    );
    return rows;
  }

  async function makeMentor(mentor) {
    const profile = await auth(request(app).put('/api/learn/learner/mentors/profile'), mentor)
      .send({
        bio: 'Plumber for ten years. Happy to walk through your first fix.',
        skills: [FAUCET_SKILL],
        categories: ['plumbing'],
        languages: ['en'],
      });
    expect(profile.status).toBe(200);
    const approved = await auth(
      request(app).post(`/api/learn/admin/learn-mentors/${mentor.id}/review`), adminUser,
    ).send({ decision: 'approve' });
    expect(approved.status).toBe(200);
  }

  async function consentAndMatch(learner, mentor) {
    const consent = await auth(
      request(app).post(`/api/learn/learner/mentors/${mentor.id}/consent`), learner,
    ).send({ scope: ['goals', 'baseline', 'submissions', 'progress', 'receipts'] });
    expect(consent.status).toBe(201);
    const match = await auth(
      request(app).post(`/api/learn/learner/mentors/${mentor.id}/matches`), learner,
    ).send({});
    expect([200, 201]).toContain(match.status);
    return match.body.match.id;
  }

  async function requestAssessment(learner, assessor) {
    const res = await auth(request(app).post('/api/learn/learner/assessments'), learner)
      .send({ skill_name: FAUCET_SKILL, assessor_id: assessor.id });
    expect(res.status).toBe(201);
    return res.body.assessment.id;
  }

  beforeAll(async () => {
    pool = require('../db');
    app = express();
    app.use(express.json());
    app.use('/api/learn', require('../routes/learn'));
    app.use(require('../middleware/errorHandler').errorHandler);
    learnerUser = await makeUser('Learner');
    learner2User = await makeUser('LearnerTwo');
    mentorUser = await makeUser('Morgan');
    mentor2User = await makeUser('Maya');
    adminUser = await makeUser('Admin', 'super_admin');
    admin2User = await makeUser('AdminTwo', 'super_admin');

    await auth(request(app).post('/api/learn/learner/goals'), learnerUser)
      .send({ kind: 'category', category: 'plumbing' });
    await auth(request(app).put('/api/learn/learner/baseline'), learnerUser)
      .send({ skill_name: FAUCET_SKILL, level: 'learning' });
    await makeMentor(mentorUser);
    await makeMentor(mentor2User);
    matchId = await consentAndMatch(learnerUser, mentorUser);
    await consentAndMatch(learnerUser, mentor2User);

    // Reuse an existing rubric for the skill when another suite left
    // one; otherwise create it. Levels pick each criterion's first
    // label, so the decision payload is valid either way.
    const { rows: rubricRows } = await pool.query(
      `SELECT id FROM learner_assessment_rubrics WHERE skill_name = $1`,
      [FAUCET_SKILL],
    );
    if (!rubricRows.length) {
      const rubric = await auth(request(app).post('/api/learn/admin/assessments/rubrics'), adminUser)
        .send({
          skill_name: FAUCET_SKILL,
          criteria: [{
            name: 'Replaces the washer',
            description: 'Removes the old washer and seats a new one.',
            levels: [
              { label: 'Not yet', description: 'Does not replace the washer.' },
              { label: 'Proficient', description: 'Replaces the washer cleanly.' },
            ],
          }],
        });
      expect(rubric.status).toBe(201);
    }
    const { rows: criteria } = await pool.query(
      `SELECT c.id, c.levels FROM learner_assessment_rubric_criteria c
         JOIN learner_assessment_rubrics r ON r.id = c.rubric_id
        WHERE r.skill_name = $1 ORDER BY c.position ASC`,
      [FAUCET_SKILL],
    );
    expect(criteria.length).toBeGreaterThan(0);
    criterionLevels = Object.fromEntries(
      criteria.map((c) => [String(c.id), c.levels[c.levels.length - 1].label]),
    );
  });

  afterAll(async () => {
    if (!pool) return;
    const allUsers = [...users, ...fixtureIds];
    await pool.query(`DELETE FROM learner_reminder_deliveries WHERE user_id = ANY($1)`, [allUsers]);
    await pool.query(`DELETE FROM learner_assessment_appeals WHERE learner_id = ANY($1)`, [allUsers]);
    await pool.query(`DELETE FROM learner_assessment_decisions WHERE assessor_id = ANY($1)`, [allUsers]);
    await pool.query(
      `DELETE FROM learner_skill_assessments WHERE learner_id = ANY($1) OR assessor_id = ANY($1)`,
      [allUsers],
    );
    await pool.query(`DELETE FROM learner_mentor_feedback WHERE learner_id = ANY($1) OR mentor_id = ANY($1)`, [allUsers]);
    await pool.query(`DELETE FROM learner_mentor_sessions WHERE learner_id = ANY($1) OR mentor_id = ANY($1)`, [allUsers]);
    await pool.query(`DELETE FROM learner_mentor_matches WHERE learner_id = ANY($1) OR mentor_id = ANY($1)`, [allUsers]);
    await pool.query(`DELETE FROM learner_mentor_consents WHERE learner_id = ANY($1) OR mentor_id = ANY($1)`, [allUsers]);
    await pool.query(`DELETE FROM learn_mentors WHERE user_id = ANY($1)`, [allUsers]);
    await pool.query(`DELETE FROM user_guide_completions WHERE user_id = ANY($1)`, [allUsers]);
    await pool.query(`DELETE FROM learner_reminder_settings WHERE user_id = ANY($1)`, [allUsers]);
    await pool.query(`DELETE FROM learner_skill_baseline WHERE user_id = ANY($1)`, [allUsers]);
    await pool.query(`DELETE FROM learner_goals WHERE user_id = ANY($1)`, [allUsers]);
    await pool.query(`DELETE FROM notifications WHERE user_id = ANY($1)`, [allUsers]);
    if (guideIds.length) {
      await pool.query(
        `DELETE FROM learn_guide_prerequisites WHERE guide_id = ANY($1) OR prerequisite_guide_id = ANY($1)`,
        [guideIds],
      );
      await pool.query(`DELETE FROM learn_guides WHERE id = ANY($1)`, [guideIds]);
    }
    await pool.end();
  });

  // ── G16-A15: self-review ────────────────────────────────────────────
  test('A15: an admin cannot review their own mentor profile; another admin can', async () => {
    const profile = await auth(request(app).put('/api/learn/learner/mentors/profile'), adminUser)
      .send({
        bio: 'Admin who also mentors.',
        skills: [FAUCET_SKILL],
        categories: ['plumbing'],
        languages: ['en'],
      });
    expect(profile.status).toBe(200);
    expect(profile.body.mentor.approvalStatus).toBe('pending_approval');

    const self = await auth(
      request(app).post(`/api/learn/admin/learn-mentors/${adminUser.id}/review`), adminUser,
    ).send({ decision: 'approve' });
    expect(self.status).toBe(409);
    expect(self.body.code).toBe('mentor_profile_self_review');

    const { rows } = await pool.query(
      `SELECT approval_status, reviewed_by FROM learn_mentors WHERE user_id = $1`,
      [adminUser.id],
    );
    expect(rows[0].approval_status).toBe('pending_approval');
    expect(rows[0].reviewed_by).toBeNull();
    expect(await noticesFor(adminUser.id, 'learn_mentor_approved')).toHaveLength(0);

    const other = await auth(
      request(app).post(`/api/learn/admin/learn-mentors/${adminUser.id}/review`), admin2User,
    ).send({ decision: 'approve' });
    expect(other.status).toBe(200);
    expect(other.body.mentor.approvalStatus).toBe('approved');
  });

  // ── G16-A16: concurrent recordDecision ──────────────────────────────
  test('A16: two concurrent decisions on one assessment: one wins, one 409s, one notice', async () => {
    assessmentId = await requestAssessment(learnerUser, mentorUser);
    const decide = () => auth(
      request(app).post(`/api/learn/learner/assessments/${assessmentId}/decisions`), mentorUser,
    ).send({ outcome: 'proficient', note: 'Clean washer swap.', levels: criterionLevels });
    const [first, second] = await Promise.all([decide(), decide()]);
    expect([first.status, second.status].sort()).toEqual([201, 409]);
    const loser = first.status === 409 ? first : second;
    expect(loser.body.code).toBe('assessment_not_decidable');

    const { rows: decisions } = await pool.query(
      `SELECT id FROM learner_assessment_decisions WHERE assessment_id = $1`,
      [assessmentId],
    );
    expect(decisions).toHaveLength(1);
    const notices = await noticesFor(
      learnerUser.id, 'learn_assessment_decided', 'assessment_id', assessmentId,
    );
    expect(notices).toHaveLength(1);

    // Sequential second decide is the same 409, still one notice.
    const again = await decide();
    expect(again.status).toBe(409);
    expect(await noticesFor(
      learnerUser.id, 'learn_assessment_decided', 'assessment_id', assessmentId,
    )).toHaveLength(1);
  });

  // ── G16-A16: concurrent appeal decide ───────────────────────────────
  test('A16: two admins deciding one appeal concurrently: one wins, one 409s, one notice', async () => {
    const appeal = await auth(
      request(app).post(`/api/learn/learner/assessments/${assessmentId}/appeals`), learnerUser,
    ).send({ reason: 'The decision missed the re-test.' });
    expect(appeal.status).toBe(201);
    const appealId = appeal.body.appeal.id;

    const decideAs = (admin, decision) => auth(
      request(app).post(`/api/learn/admin/assessments/appeals/${appealId}/decide`), admin,
    ).send({ decision, note: `Decided ${decision}.` });
    const [upheld, overturned] = await Promise.all([
      decideAs(adminUser, 'upheld'),
      decideAs(admin2User, 'overturned'),
    ]);
    expect([upheld.status, overturned.status].sort()).toEqual([200, 409]);
    const loser = upheld.status === 409 ? upheld : overturned;
    expect(loser.body.code).toBe('appeal_not_open');
    const winnerDecision = upheld.status === 200 ? 'upheld' : 'overturned';

    const notices = await noticesFor(
      learnerUser.id, 'learn_appeal_decided', 'appeal_id', appealId,
    );
    expect(notices).toHaveLength(1);
    expect(notices[0].data.decision).toBe(winnerDecision);

    const { rows } = await pool.query(
      `SELECT status FROM learner_skill_assessments WHERE id = $1`,
      [assessmentId],
    );
    expect(rows[0].status).toBe(winnerDecision === 'upheld' ? 'decided' : 'requested');
  });

  // ── G16-A16: decline vs withdraw ────────────────────────────────────
  test('A16: decline racing withdraw: one transition wins, the loser 409s with no losing notice', async () => {
    const id = await requestAssessment(learnerUser, mentor2User);
    const [declined, withdrawn] = await Promise.all([
      auth(request(app).post(`/api/learn/learner/assessments/${id}/decline`), mentor2User)
        .send({ reason: 'I have not seen this learner work yet.' }),
      auth(request(app).post(`/api/learn/learner/assessments/${id}/withdraw`), learnerUser)
        .send({}),
    ]);
    expect([declined.status, withdrawn.status].sort()).toEqual([200, 409]);
    const declineWon = declined.status === 200;
    const loser = declineWon ? withdrawn : declined;
    expect(loser.body.code).toBe(declineWon ? 'assessment_not_withdrawable' : 'assessment_not_decidable');

    const notices = await noticesFor(
      learnerUser.id, 'learn_assessment_declined', 'assessment_id', id,
    );
    expect(notices).toHaveLength(declineWon ? 1 : 0);
    const { rows } = await pool.query(
      `SELECT status FROM learner_skill_assessments WHERE id = $1`,
      [id],
    );
    expect(rows[0].status).toBe(declineWon ? 'declined' : 'withdrawn');
  });

  // ── G16-A16: session complete vs cancel ─────────────────────────────
  test('A16: complete racing cancel on one session: one wins, the loser 409s, no losing notice', async () => {
    const { rows } = await pool.query(
      `INSERT INTO learner_mentor_sessions (match_id, learner_id, mentor_id, scheduled_at, duration_minutes)
       VALUES ($1, $2, $3, NOW() - interval '2 hours', 30) RETURNING id`,
      [matchId, learnerUser.id, mentorUser.id],
    );
    const sessionId = rows[0].id;
    const [completed, cancelled] = await Promise.all([
      auth(request(app).post(`/api/learn/learner/mentors/sessions/${sessionId}/complete`), mentorUser)
        .send({}),
      auth(request(app).post(`/api/learn/learner/mentors/sessions/${sessionId}/cancel`), learnerUser)
        .send({ reason: 'Something came up.' }),
    ]);
    expect([completed.status, cancelled.status].sort()).toEqual([200, 409]);
    const loser = completed.status === 409 ? completed : cancelled;
    expect(loser.body.code).toBe('session_not_scheduled');
    const cancelWon = cancelled.status === 200;

    const notices = await noticesFor(
      mentorUser.id, 'learn_session_cancelled', 'session_id', sessionId,
    );
    expect(notices).toHaveLength(cancelWon ? 1 : 0);
    const { rows: stored } = await pool.query(
      `SELECT status FROM learner_mentor_sessions WHERE id = $1`,
      [sessionId],
    );
    expect(stored[0].status).toBe(cancelWon ? 'cancelled' : 'completed');
  });

  // ── G16-A14: re-request notifies the new assessor ───────────────────
  test('A14: re-requesting a stranded assessment notifies the new assessor', async () => {
    // A requested assessment on the mentorUser match: reuse the
    // appeal test's row when it was overturned back to requested,
    // otherwise open a fresh one.
    const { rows: current } = await pool.query(
      `SELECT status FROM learner_skill_assessments WHERE id = $1`,
      [assessmentId],
    );
    const strandedId = current[0].status === 'requested'
      ? assessmentId
      : await requestAssessment(learnerUser, mentorUser);

    const reassigned = await auth(
      request(app).post(`/api/learn/learner/mentors/matches/${matchId}/reassign`), learnerUser,
    ).send({ new_mentor_id: mentor2User.id, reason: 'Want a second opinion.' });
    expect([200, 201]).toContain(reassigned.status);

    const reRequested = await auth(
      request(app).post(`/api/learn/learner/assessments/${strandedId}/re-request`), learnerUser,
    ).send({ assessor_id: mentor2User.id });
    expect(reRequested.status).toBe(201);
    const newId = reRequested.body.assessment.id;
    expect(newId).not.toBe(strandedId);

    const notices = await noticesFor(
      mentor2User.id, 'learn_assessment_requested', 'assessment_id', newId,
    );
    expect(notices).toHaveLength(1);
    expect(notices[0].data.learner_id).toBe(learnerUser.id);
    expect(notices[0].data.skill_name).toBe(FAUCET_SKILL);
  });

  // ── G16-A18: session feedback only when held ────────────────────────
  test('A18: feedback refuses future and cancelled sessions, accepts held ones', async () => {
    const learner2Match = await consentAndMatch(learner2User, mentor2User);
    const book = async (hours) => {
      const res = await auth(
        request(app).post(`/api/learn/learner/mentors/matches/${learner2Match}/sessions`),
        learner2User,
      ).send({
        scheduled_at: new Date(Date.now() + hours * 3600 * 1000).toISOString(),
        duration_minutes: 30,
      });
      expect(res.status).toBe(201);
      return res.body.session.id;
    };
    const feedback = (sessionId) => auth(
      request(app).post('/api/learn/learner/mentors/feedback'), mentor2User,
    ).send({ session_id: sessionId, body: 'Good session.' });

    const futureId = await book(48);
    const tooEarly = await feedback(futureId);
    expect(tooEarly.status).toBe(409);
    expect(tooEarly.body.code).toBe('session_not_held');

    // Scheduled but past: held, not yet marked complete.
    await pool.query(
      `UPDATE learner_mentor_sessions SET scheduled_at = NOW() - interval '1 hour' WHERE id = $1`,
      [futureId],
    );
    const held = await feedback(futureId);
    expect(held.status).toBe(201);

    // Completed: still held.
    const completed = await auth(
      request(app).post(`/api/learn/learner/mentors/sessions/${futureId}/complete`), mentor2User,
    ).send({});
    expect(completed.status).toBe(200);
    const afterComplete = await feedback(futureId);
    expect(afterComplete.status).toBe(201);

    // Cancelled: never held.
    const cancelledId = await book(72);
    const cancelled = await auth(
      request(app).post(`/api/learn/learner/mentors/sessions/${cancelledId}/cancel`), learner2User,
    ).send({ reason: 'Something came up.' });
    expect(cancelled.status).toBe(200);
    const onCancelled = await feedback(cancelledId);
    expect(onCancelled.status).toBe(409);
    expect(onCancelled.body.code).toBe('session_not_held');
  });

  // ── G16-A17: guide status contract + opposite inserts ───────────────
  test('A17: admin guide list carries status; concurrent opposite prerequisites cannot cycle', async () => {
    const suffix = crypto.randomUUID().slice(0, 8);
    const guideA = `g16country-a-${suffix}`;
    const guideB = `g16country-b-${suffix}`;
    const guideDraft = `g16country-draft-${suffix}`;
    guideIds.push(guideA, guideB, guideDraft);
    await pool.query(
      `INSERT INTO learn_guides (id, title, category, status) VALUES
         ($1, 'Country guide A', 'plumbing', 'published'),
         ($2, 'Country guide B', 'plumbing', 'published'),
         ($3, 'Country guide draft', 'plumbing', 'draft')`,
      [guideA, guideB, guideDraft],
    );

    const listed = await auth(request(app).get('/api/learn/admin/guides'), adminUser);
    expect(listed.status).toBe(200);
    const byId = new Map(listed.body.guides.map((g) => [g.id, g]));
    expect(byId.get(guideA).status).toBe('published');
    expect(byId.get(guideDraft).status).toBe('draft');

    const add = (guideId, prerequisiteId) => auth(
      request(app).post(`/api/learn/admin/guides/${guideId}/prerequisites`), adminUser,
    ).send({ prerequisite_guide_id: prerequisiteId });
    const [aRequiresB, bRequiresA] = await Promise.all([
      add(guideA, guideB),
      add(guideB, guideA),
    ]);
    expect([aRequiresB.status, bRequiresA.status].sort()).toEqual([201, 409]);
    const loser = aRequiresB.status === 409 ? aRequiresB : bRequiresA;
    expect(loser.body.code).toBe('prerequisite_cycle');

    const { rows: edges } = await pool.query(
      `SELECT guide_id, prerequisite_guide_id FROM learn_guide_prerequisites
        WHERE guide_id = ANY($1)`,
      [[guideA, guideB]],
    );
    expect(edges).toHaveLength(1);
  });

  // ── G16-A13: reminder worker reach ──────────────────────────────────
  test('A13: continue nudge and milestone reminder reach learner 102 past a served first batch', async () => {
    const { processLearnerReminders } = require('../services/learnerReminderWorker');
    // Reset the crafted fixture users: inactive since 8 days ago, an
    // active goal each, no deliveries, completions, or notices.
    const fixtureEmails = fixtureIds.map((id) => `learn-g16country-${id}@example.invalid`);
    const fixtureContacts = fixtureIds.map((id, index) => fixtureContactParams(id, fixtureEmails[index]));
    await pool.query(
      `INSERT INTO users (id, email, password_hash, first_name, last_name, role, email_verified, is_active, totp_enabled, created_at,
                          email_encrypted, email_blind_index, phone_encrypted, phone_blind_index)
       SELECT id, email, 'x', 'Fixture', 'Batch', 'customer', TRUE, TRUE, TRUE,
              NOW() - interval '8 days', email_encrypted, email_blind_index, phone_encrypted, phone_blind_index
         FROM unnest($1::uuid[], $2::text[], $3::text[], $4::text[], $5::text[], $6::text[])
           AS fixture(id, email, email_encrypted, email_blind_index, phone_encrypted, phone_blind_index)
       ON CONFLICT (id) DO UPDATE
         SET created_at = NOW() - interval '8 days', deleted_at = NULL,
             email = EXCLUDED.email, phone = EXCLUDED.phone,
             email_encrypted = EXCLUDED.email_encrypted, email_blind_index = EXCLUDED.email_blind_index,
             phone_encrypted = EXCLUDED.phone_encrypted, phone_blind_index = EXCLUDED.phone_blind_index`,
      [fixtureIds, fixtureEmails, ...[0, 1, 2, 3].map((index) => fixtureContacts.map((pair) => pair[index]))],
    );
    await pool.query(`DELETE FROM learner_reminder_deliveries WHERE user_id = ANY($1)`, [fixtureIds]);
    await pool.query(`DELETE FROM user_guide_completions WHERE user_id = ANY($1)`, [fixtureIds]);
    await pool.query(`DELETE FROM notifications WHERE user_id = ANY($1)`, [fixtureIds]);
    await pool.query(`DELETE FROM learner_reminder_settings WHERE user_id = ANY($1)`, [fixtureIds]);
    await pool.query(`DELETE FROM learner_goals WHERE user_id = ANY($1)`, [fixtureIds]);
    await pool.query(
      `INSERT INTO learner_goals (user_id, kind, category, is_current, status)
       SELECT id, 'category', 'plumbing', TRUE, 'active' FROM unnest($1::uuid[]) AS id`,
      [fixtureIds],
    );

    // The first 101 already got today's continue nudge; only the
    // target is still due. The old first-batch scan never reached it.
    const todayKey = new Date().toISOString().slice(0, 10);
    await pool.query(
      `INSERT INTO learner_reminder_deliveries (user_id, kind, period_key)
       SELECT id, 'continue', $2 FROM unnest($1::uuid[]) AS id`,
      [fixtureIds.slice(0, 101), todayKey],
    );
    const first = await processLearnerReminders();
    expect(first.locked).toBe(true);
    const nudges = await noticesFor(targetId, 'learn_reminder_due', 'kind', 'continue');
    expect(nudges).toHaveLength(1);

    // A second run does not re-nudge the target.
    await processLearnerReminders();
    expect(await noticesFor(targetId, 'learn_reminder_due', 'kind', 'continue')).toHaveLength(1);

    // Milestones: everyone just completed their first guide; the
    // first 101 already got the first_guide reminder, the target has
    // not. The keyset scan must page past the served batch.
    await pool.query(
      `INSERT INTO user_guide_completions (user_id, guide_id, completed_at)
       SELECT id, $2, NOW() FROM unnest($1::uuid[]) AS id
       ON CONFLICT (user_id, guide_id) DO UPDATE SET completed_at = NOW()`,
      [fixtureIds, FAUCET_GUIDE],
    );
    await pool.query(
      `INSERT INTO learner_reminder_deliveries (user_id, kind, period_key)
       SELECT id, 'milestone', 'first_guide' FROM unnest($1::uuid[]) AS id`,
      [fixtureIds.slice(0, 101)],
    );
    const milestoneRun = await processLearnerReminders();
    expect(milestoneRun.locked).toBe(true);
    const milestones = await noticesFor(targetId, 'learn_reminder_due', 'kind', 'milestone');
    expect(milestones).toHaveLength(1);
    expect(milestones[0].data.milestone_keys).toContain('first_guide');
    expect(await noticesFor(fixtureIds[0], 'learn_reminder_due', 'kind', 'milestone')).toHaveLength(0);
  });
});
