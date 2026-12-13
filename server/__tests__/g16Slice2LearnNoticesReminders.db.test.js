'use strict';

// Group 16 slice 2 (G16-A1 + G16-A2): Learn notice types and the
// learning-reminder delivery worker, against the real database.
//
// G16-A1: the remaining Learn notice types (session booked/cancelled,
// feedback received, assessment requested/decided/declined, appeal
// filed/decided, reminder due, cohort announcement, handoff/result,
// mentor approval decision) must reach the recipient's inbox, following
// the exact pattern of the four D-1295/D-1296/D-1298 types.
// G16-A2: the reminder worker reads learner_reminder_settings and
// delivers due reminders exactly once; a learner with reminders off
// gets nothing.
//
// Explicit opt-in to this slice's disposable synthetic database; never
// load .env. The real learn router is mounted (supertest + real auth
// tokens), the same pattern as learnerMentoring.db.test.js.
// Synthetic users are tagged and never deleted (shared-DB user
// deletion is broken by the migration 514 no-delete RULE).
jest.unmock('pg');
const databaseUrl = process.env.STATEMENT_TEST_DATABASE_URL;
const permitted = (() => {
  try {
    const u = new URL(databaseUrl);
    return ['postgres:', 'postgresql:'].includes(u.protocol)
      && ['127.0.0.1', 'localhost', '[::1]'].includes(u.hostname)
      && u.pathname === '/credit_statement_test_g16_s2';
  } catch { return false; }
})();
if (permitted) process.env.DATABASE_URL = databaseUrl;
const dbDescribe = permitted ? describe : describe.skip;
const crypto = require('crypto');
const express = require('express');
const request = require('supertest');

jest.setTimeout(60000);

const FAUCET_GUIDE = 'fix-leaky-faucet';
const FAUCET_SKILL = 'Washer replacement';

test('g16 slice 2 DB suite requires explicit synthetic disposable database opt-in', () => {
  expect(permitted).toBe(Boolean(databaseUrl && permitted));
});

dbDescribe('G16 slice 2 (Learn notices + reminder worker) against the real database', () => {
  let pool;
  let app;

  async function makeUser(firstName = 'Test', role = 'customer') {
    const id = crypto.randomUUID();
    const email = `learn-g16s2-${id}@example.invalid`;
    await pool.query(
      `INSERT INTO users (id, email, password_hash, first_name, last_name, role, email_verified, is_active, totp_enabled)
       VALUES ($1, $2, 'x', $3, 'Fixture', $4, TRUE, TRUE, TRUE)`,
      [id, email, firstName, role],
    );
    return { id, email };
  }

  const tokenFor = (user) => require('../middleware/auth').generateTokens(user).accessToken;
  const auth = (call, user) => call.set('Authorization', `Bearer ${tokenFor(user)}`);

  async function approveMentor(mentor) {
    const res = await auth(
      request(app).post(`/api/learn/admin/learn-mentors/${mentor.id}/review`), adminUser,
    ).send({ decision: 'approve' });
    expect(res.status).toBe(200);
    return res;
  }

  async function noticesFor(userId, type, kind) {
    const { rows } = await pool.query(
      `SELECT id, type, data FROM notifications
        WHERE user_id = $1 AND type = $2
          AND ($3::text IS NULL OR data->>'kind' = $3)
        ORDER BY id ASC`,
      [userId, type, kind || null],
    );
    return rows;
  }

  let learnerUser;
  let mentorUser;
  let assessorUser;
  let reminderLearner;
  let reminderOffLearner;
  let milestoneLearner;
  let mentor3;
  let mentor4;
  let adminUser;
  let matchId;
  let assessorMatchId;
  let assessmentId;
  let sessionId;
  let session2Id;
  let handoffApplicationId;
  let cohortId;
  const users = [];
  const openings = {};
  let programId;

  async function makeOpening(slug, fields) {
    const { rows: [row] } = await pool.query(
      `INSERT INTO career_openings (employer_type, slug, title, department, workplace_type,
          country_code, region, city, status, moderation_status, is_internal, published_at,
          experience_level, required_credentials, preferred_credentials, required_languages, languages,
          compensation_min, compensation_max, compensation_period)
       VALUES ('platform', $1, $2, $3, $4, $5, $6, $7, $8, 'ok', FALSE, NOW(), $9, $10::text[], $11::text[], $12::text[], $13::text[],
               15, 25, 'hourly')
       RETURNING id`,
      [
        slug, fields.title, fields.department, fields.workplace,
        fields.country || 'US', fields.region || null, fields.city || null,
        fields.status || 'open', fields.experience || null,
        fields.required || [], fields.preferred || [], fields.requiredLanguages || [],
        fields.languages || ['en'],
      ],
    );
    return Number(row.id);
  }

  beforeAll(async () => {
    pool = require('../db');
    app = express();
    app.use(express.json());
    app.use('/api/learn', require('../routes/learn'));
    app.use(require('../middleware/errorHandler').errorHandler);
    learnerUser = await makeUser('Learner');
    mentorUser = await makeUser('Morgan');
    assessorUser = await makeUser('Ash');
    reminderLearner = await makeUser('Remy');
    reminderOffLearner = await makeUser('Ruth');
    milestoneLearner = await makeUser('Milo');
    mentor3 = await makeUser('Mia');
    mentor4 = await makeUser('Max');
    adminUser = await makeUser('Admin', 'super_admin');
    users.push(
      learnerUser.id, mentorUser.id, assessorUser.id, reminderLearner.id,
      reminderOffLearner.id, milestoneLearner.id, mentor3.id, mentor4.id, adminUser.id,
    );
    await pool.query(
      `INSERT INTO growth_subject_eligibility (user_id, adult_confirmed) VALUES ($1, TRUE)`,
      [learnerUser.id],
    );

    await auth(request(app).post('/api/learn/learner/goals'), learnerUser)
      .send({ kind: 'category', category: 'plumbing' });
    await auth(request(app).put('/api/learn/learner/baseline'), learnerUser)
      .send({ skill_name: FAUCET_SKILL, level: 'learning' });
    for (const mentor of [mentorUser, assessorUser]) {
      await auth(request(app).put('/api/learn/learner/mentors/profile'), mentor)
        .send({
          bio: 'Plumber for ten years. Happy to walk through your first fix.',
          skills: [FAUCET_SKILL],
          categories: ['plumbing'],
          languages: ['en'],
        });
      await approveMentor(mentor);
    }
    for (const mentor of [mentorUser, assessorUser]) {
      await auth(request(app).post(`/api/learn/learner/mentors/${mentor.id}/consent`), learnerUser)
        .send({ scope: ['goals', 'baseline', 'submissions', 'progress', 'receipts'] });
    }
    const match = await auth(request(app).post(`/api/learn/learner/mentors/${mentorUser.id}/matches`), learnerUser)
      .send({});
    expect(match.status).toBe(201);
    matchId = match.body.match.id;
    const assessorMatch = await auth(request(app).post(`/api/learn/learner/mentors/${assessorUser.id}/matches`), learnerUser)
      .send({});
    expect(assessorMatch.status).toBe(201);
    assessorMatchId = assessorMatch.body.match.id;

    // The rubric is keyed by skill name: clear any row a previous run
    // left behind before creating it.
    await pool.query(`DELETE FROM learner_assessment_rubric_criteria WHERE rubric_id IN (SELECT id FROM learner_assessment_rubrics WHERE skill_name = $1)`, [FAUCET_SKILL]);
    await pool.query(`DELETE FROM learner_assessment_rubrics WHERE skill_name = $1`, [FAUCET_SKILL]);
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

    const suffix = crypto.randomUUID().slice(0, 8);
    openings.handoff = await makeOpening(`g16s2-handoff-${suffix}`, {
      title: 'Logistics coordinator', department: 'logistics', workplace: 'onsite',
      region: 'OH', city: 'Columbus', experience: 'entry',
    });
    openings.remind = await makeOpening(`g16s2-remind-${suffix}`, {
      title: 'Warehouse associate', department: 'logistics', workplace: 'onsite',
      region: 'OH', city: 'Columbus', experience: 'entry',
    });
    openings.remindOff = await makeOpening(`g16s2-remindoff-${suffix}`, {
      title: 'Delivery driver', department: 'logistics', workplace: 'onsite',
      region: 'OH', city: 'Columbus', experience: 'entry',
    });

    const { rows: [program] } = await pool.query(
      `INSERT INTO learn_programs (slug, category) VALUES ($1, 'plumbing') RETURNING id`,
      [`g16s2-cohort-${suffix}`],
    );
    programId = program.id;
    const cohort = await auth(request(app).post('/api/learn/admin/cohorts'), adminUser)
      .send({
        program_id: programId,
        name: 'Plumbing cohort',
        starts_on: '2026-12-14',
        ends_on: '2027-03-14',
        capacity: 20,
      });
    expect(cohort.status).toBe(201);
    cohortId = cohort.body.cohort.id;
    const enrolled = await auth(request(app).post(`/api/learn/learner/cohorts/${cohortId}/enroll`), learnerUser)
      .send({});
    expect(enrolled.status).toBe(201);
  });

  afterAll(async () => {
    if (!pool) return;
    await pool.query(`DELETE FROM learner_reminder_deliveries WHERE user_id = ANY($1)`, [users]);
    await pool.query(`DELETE FROM learner_opportunity_reminders WHERE learner_id = ANY($1)`, [users]);
    await pool.query(`DELETE FROM learner_cohort_announcements WHERE cohort_id = $1`, [cohortId]);
    await pool.query(`DELETE FROM learner_cohort_enrollments WHERE cohort_id = $1`, [cohortId]);
    await pool.query(`DELETE FROM learner_cohorts WHERE id = $1`, [cohortId]);
    await pool.query(`DELETE FROM learner_application_result_links WHERE learner_id = ANY($1)`, [users]);
    await pool.query(`DELETE FROM learner_application_handoffs WHERE learner_id = ANY($1)`, [users]);
    await pool.query(`DELETE FROM career_application_events WHERE application_id IN (SELECT id FROM career_applications WHERE user_id = ANY($1))`, [users]);
    await pool.query(`DELETE FROM career_applications WHERE user_id = ANY($1)`, [users]);
    await pool.query(`DELETE FROM career_openings WHERE id = ANY($1::bigint[])`, [Object.values(openings)]);
    await pool.query(`DELETE FROM learner_assessment_appeals WHERE learner_id = ANY($1)`, [users]);
    await pool.query(`DELETE FROM learner_assessment_decisions WHERE assessor_id = ANY($1)`, [users]);
    await pool.query(`DELETE FROM learner_skill_assessments WHERE learner_id = ANY($1) OR assessor_id = ANY($1)`, [users]);
    await pool.query(`DELETE FROM learner_assessment_rubric_criteria WHERE rubric_id IN (SELECT id FROM learner_assessment_rubrics WHERE skill_name = $1)`, [FAUCET_SKILL]);
    await pool.query(`DELETE FROM learner_assessment_rubrics WHERE skill_name = $1`, [FAUCET_SKILL]);
    await pool.query(`DELETE FROM learner_mentor_feedback WHERE learner_id = ANY($1) OR mentor_id = ANY($1)`, [users]);
    await pool.query(`DELETE FROM learner_mentor_sessions WHERE learner_id = ANY($1) OR mentor_id = ANY($1)`, [users]);
    await pool.query(`DELETE FROM learner_mentor_matches WHERE learner_id = ANY($1) OR mentor_id = ANY($1)`, [users]);
    await pool.query(`DELETE FROM learner_mentor_consents WHERE learner_id = ANY($1) OR mentor_id = ANY($1)`, [users]);
    await pool.query(`DELETE FROM learn_mentors WHERE user_id = ANY($1)`, [users]);
    await pool.query(`DELETE FROM user_guide_completions WHERE user_id = ANY($1)`, [users]);
    await pool.query(`DELETE FROM learner_reminder_settings WHERE user_id = ANY($1)`, [users]);
    await pool.query(`DELETE FROM learner_skill_baseline WHERE user_id = ANY($1)`, [users]);
    await pool.query(`DELETE FROM learner_goals WHERE user_id = ANY($1)`, [users]);
    await pool.query(`DELETE FROM growth_subject_eligibility WHERE user_id = ANY($1)`, [users]);
    await pool.query(`DELETE FROM learn_enrollments WHERE user_id = ANY($1)`, [users]);
    await pool.query(`DELETE FROM learn_programs WHERE id = $1`, [programId]);
    await pool.query(`DELETE FROM notifications WHERE user_id = ANY($1)`, [users]);
    await pool.end();
  });

  // ── G16-A1: session booked ──────────────────────────────────────────
  test('A1: booking a session notifies the mentor', async () => {
    const booked = await auth(request(app).post(`/api/learn/learner/mentors/matches/${matchId}/sessions`), learnerUser)
      .send({ scheduled_at: new Date(Date.now() + 48 * 3600 * 1000).toISOString(), duration_minutes: 30 });
    expect(booked.status).toBe(201);
    sessionId = booked.body.session.id;
    const notices = await noticesFor(mentorUser.id, 'learn_session_booked');
    expect(notices.length).toBe(1);
    expect(notices[0].data.session_id).toBe(sessionId);
  });

  // ── G16-A1: feedback received ───────────────────────────────────────
  test('A1: mentor feedback on a session notifies the learner', async () => {
    // G16-A18: feedback needs a held session; move its time into the
    // past (still 'scheduled', so the cancel test below still works).
    await pool.query(
      `UPDATE learner_mentor_sessions SET scheduled_at = NOW() - interval '1 hour' WHERE id = $1`,
      [sessionId],
    );
    const given = await auth(request(app).post('/api/learn/learner/mentors/feedback'), mentorUser)
      .send({ session_id: sessionId, body: 'Nice work on the washer swap.' });
    expect(given.status).toBe(201);
    const notices = await noticesFor(learnerUser.id, 'learn_feedback_received');
    expect(notices.length).toBe(1);
    expect(notices[0].data.session_id).toBe(sessionId);
  });

  // ── G16-A1: session cancelled (both directions) ─────────────────────
  test('A1: cancelling a session notifies the other party', async () => {
    const cancelled = await auth(request(app).post(`/api/learn/learner/mentors/sessions/${sessionId}/cancel`), learnerUser)
      .send({ reason: 'Something came up at work.' });
    expect(cancelled.status).toBe(200);
    const toMentor = await noticesFor(mentorUser.id, 'learn_session_cancelled');
    expect(toMentor.length).toBe(1);
    expect(toMentor[0].data.session_id).toBe(sessionId);

    const booked2 = await auth(request(app).post(`/api/learn/learner/mentors/matches/${matchId}/sessions`), learnerUser)
      .send({ scheduled_at: new Date(Date.now() + 72 * 3600 * 1000).toISOString(), duration_minutes: 30 });
    expect(booked2.status).toBe(201);
    session2Id = booked2.body.session.id;
    const cancelled2 = await auth(request(app).post(`/api/learn/learner/mentors/sessions/${session2Id}/cancel`), mentorUser)
      .send({ reason: 'Double-booked on my side.' });
    expect(cancelled2.status).toBe(200);
    const toLearner = await noticesFor(learnerUser.id, 'learn_session_cancelled');
    expect(toLearner.length).toBe(1);
    expect(toLearner[0].data.session_id).toBe(session2Id);
  });

  // ── G16-A1: assessment requested ────────────────────────────────────
  test('A1: requesting an assessment notifies the assessor', async () => {
    const assessment = await auth(request(app).post('/api/learn/learner/assessments'), learnerUser)
      .send({ skill_name: FAUCET_SKILL, assessor_id: mentorUser.id });
    expect(assessment.status).toBe(201);
    assessmentId = assessment.body.assessment.id;
    const notices = await noticesFor(mentorUser.id, 'learn_assessment_requested');
    expect(notices.length).toBe(1);
    expect(notices[0].data.assessment_id).toBe(assessmentId);
  });

  // ── G16-A1: assessment decided ──────────────────────────────────────
  test('A1: deciding an assessment notifies the learner', async () => {
    const { rows: [criterion] } = await pool.query(
      `SELECT c.id FROM learner_assessment_rubric_criteria c
         JOIN learner_assessment_rubrics r ON r.id = c.rubric_id
        WHERE r.skill_name = $1`,
      [FAUCET_SKILL],
    );
    const decided = await auth(request(app).post(`/api/learn/learner/assessments/${assessmentId}/decisions`), mentorUser)
      .send({
        outcome: 'proficient',
        note: 'Clean washer swap, no leaks.',
        levels: { [String(criterion.id)]: 'Proficient' },
      });
    expect(decided.status).toBe(201);
    const notices = await noticesFor(learnerUser.id, 'learn_assessment_decided');
    expect(notices.length).toBe(1);
    expect(notices[0].data.assessment_id).toBe(assessmentId);
  });

  // ── G16-A1: assessment declined ─────────────────────────────────────
  test('A1: declining an assessment notifies the learner', async () => {
    const assessment = await auth(request(app).post('/api/learn/learner/assessments'), learnerUser)
      .send({ skill_name: FAUCET_SKILL, assessor_id: assessorUser.id });
    expect(assessment.status).toBe(201);
    const declined = await auth(request(app).post(`/api/learn/learner/assessments/${assessment.body.assessment.id}/decline`), assessorUser)
      .send({ reason: 'I have not seen this learner work yet.' });
    expect(declined.status).toBe(200);
    const notices = await noticesFor(learnerUser.id, 'learn_assessment_declined');
    expect(notices.length).toBe(1);
    expect(notices[0].data.assessment_id).toBe(assessment.body.assessment.id);
  });

  // ── G16-A1: appeal filed + decided ──────────────────────────────────
  test('A1: filing an appeal notifies the assessor; deciding it notifies the learner', async () => {
    const appeal = await auth(request(app).post(`/api/learn/learner/assessments/${assessmentId}/appeals`), learnerUser)
      .send({ reason: 'The decision missed the re-test I completed.' });
    expect(appeal.status).toBe(201);
    const toAssessor = await noticesFor(mentorUser.id, 'learn_appeal_filed');
    expect(toAssessor.length).toBe(1);
    expect(toAssessor[0].data.appeal_id).toBe(appeal.body.appeal.id);

    const decided = await auth(request(app).post(`/api/learn/admin/assessments/appeals/${appeal.body.appeal.id}/decide`), adminUser)
      .send({ decision: 'overturned', note: 'Re-test counts; back to requested.' });
    expect(decided.status).toBe(200);
    const toLearner = await noticesFor(learnerUser.id, 'learn_appeal_decided');
    expect(toLearner.length).toBe(1);
    expect(toLearner[0].data.appeal_id).toBe(appeal.body.appeal.id);
  });

  // ── G16-A1: cohort announcement ─────────────────────────────────────
  test('A1: a cohort announcement notifies every enrolled member', async () => {
    const created = await auth(request(app).post(`/api/learn/admin/cohorts/${cohortId}/announcements`), adminUser)
      .send({ title: 'First session moved', body: 'Monday session moves to 6pm.' });
    expect(created.status).toBe(201);
    const notices = await noticesFor(learnerUser.id, 'learn_cohort_announcement');
    expect(notices.length).toBe(1);
    expect(notices[0].data.announcement_id).toBe(created.body.announcement.id);
    expect(notices[0].data.cohort_id).toBe(cohortId);
  });

  // ── G16-A1: handoff + result link ───────────────────────────────────
  test('A1: a handoff and its result link notify the learner', async () => {
    const applyBody = { authorized_to_work: true, needs_sponsorship: false };
    const handed = await auth(request(app).post('/api/learn/learner/applications'), learnerUser)
      .send({ opening_id: openings.handoff, ...applyBody });
    expect(handed.status).toBe(201);
    handoffApplicationId = handed.body.handoff.applicationId;
    const handoffNotices = await noticesFor(learnerUser.id, 'learn_handoff_created');
    expect(handoffNotices.length).toBe(1);
    expect(handoffNotices[0].data.handoff_id).toBe(handed.body.handoff.id);

    const linked = await auth(request(app).post(`/api/learn/learner/applications/${handoffApplicationId}/result-link`), learnerUser)
      .send({});
    expect(linked.status).toBe(201);
    const linkNotices = await noticesFor(learnerUser.id, 'learn_result_link_created');
    expect(linkNotices.length).toBe(1);
    expect(linkNotices[0].data.application_id).toBe(String(handoffApplicationId));
  });

  // ── G16-A1: mentor approval decision ────────────────────────────────
  test('A1: an admin mentor decision notifies the mentor', async () => {
    await auth(request(app).put('/api/learn/learner/mentors/profile'), mentor3)
      .send({
        bio: 'Plumber for twelve years.',
        skills: [FAUCET_SKILL],
        categories: ['plumbing'],
        languages: ['en'],
      });
    const approved = await auth(request(app).post(`/api/learn/admin/learn-mentors/${mentor3.id}/review`), adminUser)
      .send({ decision: 'approve' });
    expect(approved.status).toBe(200);
    const approvedNotices = await noticesFor(mentor3.id, 'learn_mentor_approved');
    expect(approvedNotices.length).toBe(1);

    await auth(request(app).put('/api/learn/learner/mentors/profile'), mentor4)
      .send({
        bio: 'Plumber for five years.',
        skills: [FAUCET_SKILL],
        categories: ['plumbing'],
        languages: ['en'],
      });
    const rejected = await auth(request(app).post(`/api/learn/admin/learn-mentors/${mentor4.id}/review`), adminUser)
      .send({ decision: 'reject', note: 'Bio needs more detail.' });
    expect(rejected.status).toBe(200);
    const rejectedNotices = await noticesFor(mentor4.id, 'learn_mentor_rejected');
    expect(rejectedNotices.length).toBe(1);
  });

  // ── G16-A2: worker ──────────────────────────────────────────────────
  const { processLearnerReminders } = require('../services/learnerReminderWorker');

  test('A2: a due apply-later reminder is sent once and never re-sent', async () => {
    const created = await auth(request(app).post('/api/learn/learner/opportunity-reminders'), reminderLearner)
      .send({
        opening_id: openings.remind,
        remind_at: new Date(Date.now() + 24 * 3600 * 1000).toISOString(),
        note: 'Apply after the course ends.',
      });
    expect(created.status).toBe(201);
    // Move the reminder into the past: it is due, and nothing has
    // delivered it yet. created_at moves with it so the future check
    // (remind_at > created_at) still holds.
    await pool.query(
      `UPDATE learner_opportunity_reminders
          SET remind_at = NOW() - INTERVAL '1 hour', created_at = NOW() - INTERVAL '2 hours'
        WHERE id = $1`,
      [created.body.reminder.id],
    );

    const first = await processLearnerReminders();
    expect(first.locked).toBe(true);
    expect(first.applyLater).toBeGreaterThanOrEqual(1);
    const sent = await noticesFor(reminderLearner.id, 'learn_reminder_due', 'apply_later');
    expect(sent.length).toBe(1);
    expect(sent[0].data.reminder_id).toBe(created.body.reminder.id);

    const second = await processLearnerReminders();
    expect(second.locked).toBe(true);
    const still = await noticesFor(reminderLearner.id, 'learn_reminder_due', 'apply_later');
    expect(still.length).toBe(1);
    const marked = await pool.query(
      `SELECT notified_at FROM learner_opportunity_reminders WHERE id = $1`,
      [created.body.reminder.id],
    );
    expect(marked.rows[0].notified_at).toBeTruthy();
  });

  test('A2: a learner with reminders off gets no reminder delivery', async () => {
    const off = await auth(request(app).put('/api/learn/learner/reminders'), reminderOffLearner)
      .send({ enabled: false });
    expect(off.status).toBe(200);
    const created = await auth(request(app).post('/api/learn/learner/opportunity-reminders'), reminderOffLearner)
      .send({
        opening_id: openings.remindOff,
        remind_at: new Date(Date.now() + 24 * 3600 * 1000).toISOString(),
      });
    expect(created.status).toBe(201);
    await pool.query(
      `UPDATE learner_opportunity_reminders
          SET remind_at = NOW() - INTERVAL '1 hour', created_at = NOW() - INTERVAL '2 hours'
        WHERE id = $1`,
      [created.body.reminder.id],
    );

    await processLearnerReminders();
    const sent = await noticesFor(reminderOffLearner.id, 'learn_reminder_due', 'apply_later');
    expect(sent.length).toBe(0);
    const marked = await pool.query(
      `SELECT notified_at FROM learner_opportunity_reminders WHERE id = $1`,
      [created.body.reminder.id],
    );
    expect(marked.rows[0].notified_at).toBeNull();
  });

  test('A2: a stalled learner gets one continue nudge per cadence period', async () => {
    // No lesson completion in 8 days and an active goal: due.
    await pool.query(
      `UPDATE users SET created_at = NOW() - INTERVAL '8 days' WHERE id = $1`,
      [learnerUser.id],
    );
    const before = await noticesFor(learnerUser.id, 'learn_reminder_due', 'continue');
    const first = await processLearnerReminders();
    expect(first.locked).toBe(true);
    const afterFirst = await noticesFor(learnerUser.id, 'learn_reminder_due', 'continue');
    expect(afterFirst.length).toBe(before.length + 1);

    const second = await processLearnerReminders();
    expect(second.locked).toBe(true);
    const afterSecond = await noticesFor(learnerUser.id, 'learn_reminder_due', 'continue');
    expect(afterSecond.length).toBe(afterFirst.length);
  });

  test('A2: a freshly achieved milestone is reminded once', async () => {
    const before = await noticesFor(milestoneLearner.id, 'learn_reminder_due', 'milestone');
    const done = await auth(request(app).post('/api/learn/completions'), milestoneLearner)
      .send({ guide_id: FAUCET_GUIDE });
    expect(done.status).toBe(200);

    const first = await processLearnerReminders();
    expect(first.locked).toBe(true);
    const afterFirst = await noticesFor(milestoneLearner.id, 'learn_reminder_due', 'milestone');
    expect(afterFirst.length).toBeGreaterThan(before.length);

    const second = await processLearnerReminders();
    expect(second.locked).toBe(true);
    const afterSecond = await noticesFor(milestoneLearner.id, 'learn_reminder_due', 'milestone');
    expect(afterSecond.length).toBe(afterFirst.length);
  });
});
