'use strict';
const { fixtureContactParams } = require('./helpers/canonicalFixtureContact');

// Group 16 Slice 5 (G16-A8, item 815): stranded assessment on
// reassignment.
//
// `reassignMatch` closed the old match without looking at the
// in-flight assessments on it, and `recordDecision` still 409s
// `match_not_active` on the closed match — so an in-flight
// assessment on the old match could never be decided and the
// learner never learned why. This suite pins the fix:
//  - reassignment surfaces the stranded assessments in its result;
//  - a one-tap re-request withdraws the stranded assessment and
//    creates a fresh, valid request against the new match, in one
//    transaction;
//  - `recordDecision` on the old stranded assessment still 409s
//    (unchanged);
//  - re-requesting an assessment whose match is still active 409s.
//
// Explicit opt-in to a disposable synthetic database; never load
// .env. The real learn router is mounted (supertest + real auth
// tokens), the same pattern as learnerMentoring.db.test.js. The
// gate accepts the shared test database and the per-slice
// disposable databases (credit_statement_test_g16_*).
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

jest.setTimeout(60000);

// Real seeded plumbing guides (migration 627). fix-leaky-faucet
// teaches 'Washer replacement'; 'plumbing' is a real guide category.
const FAUCET_SKILL = 'Washer replacement';

const RUBRIC_CRITERIA = [
  {
    name: 'Diagnosis',
    description: 'Finds the fault before starting work.',
    levels: [
      { label: 'Not yet', description: 'Starts work without checking the fault.' },
      { label: 'Developing', description: 'Checks the obvious fault only.' },
      { label: 'Proficient', description: 'Finds the fault and confirms it.' },
      { label: 'Exemplary', description: 'Finds the fault, confirms it, and rules out related faults.' },
    ],
  },
  {
    name: 'Workmanship',
    description: 'The fix is clean, tight, and tested.',
    levels: [
      { label: 'Not yet', description: 'The fix leaks or is left untested.' },
      { label: 'Developing', description: 'The fix holds but the finish is rough.' },
      { label: 'Proficient', description: 'The fix holds and is tested.' },
      { label: 'Exemplary', description: 'The fix holds, is tested, and the area is left clean.' },
    ],
  },
];

test('learner stranded assessment DB suite requires explicit synthetic disposable database opt-in', () => {
  expect(permitted).toBe(Boolean(databaseUrl && permitted));
});

dbDescribe('stranded assessment on reassignment', () => {
  let pool;
  let app;

  async function makeUser(firstName = 'Test', role = 'customer') {
    const id = crypto.randomUUID();
    const email = `learn-g16s5-${id}@example.invalid`;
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
  let mentorUser2;
  let stranger;
  let adminUser;
  const users = [];
  let oldMatchId;
  let newMatchId;
  let strandedId;
  let rubricId;
  let criteriaIds;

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
    await auth(request(app).post('/api/learn/learner/goals'), learnerUser)
      .send({ kind: 'category', category: 'plumbing' });
    await auth(request(app).put('/api/learn/learner/baseline'), learnerUser)
      .send({ skill_name: FAUCET_SKILL, level: 'learning' });
    // Both mentors are approved with the faucet skill.
    for (const mentor of [mentorUser, mentorUser2]) {
      const profile = await auth(request(app).put('/api/learn/learner/mentors/profile'), mentor)
        .send({
          bio: 'Plumber for ten years. Happy to walk through your first fix.',
          skills: [FAUCET_SKILL],
          categories: ['plumbing'],
          languages: ['en'],
        });
      expect(profile.status).toBe(200);
      const review = await auth(request(app).post(`/api/learn/admin/learn-mentors/${mentor.id}/review`), adminUser)
        .send({ decision: 'approve' });
      expect(review.status).toBe(200);
    }
    // Consent + match with the first mentor, then a rubric and an
    // in-flight assessment request against that match.
    const consent = await auth(request(app).post(`/api/learn/learner/mentors/${mentorUser.id}/consent`), learnerUser)
      .send({ scope: ['goals', 'baseline', 'submissions', 'progress', 'receipts'] });
    expect(consent.status).toBe(201);
    const match = await auth(request(app).post(`/api/learn/learner/mentors/${mentorUser.id}/matches`), learnerUser)
      .send({});
    expect(match.status).toBe(201);
    oldMatchId = match.body.match.id;
    const rubric = await auth(request(app).post('/api/learn/admin/assessments/rubrics'), adminUser)
      .send({ skill_name: FAUCET_SKILL, criteria: RUBRIC_CRITERIA });
    expect(rubric.status).toBe(201);
    rubricId = rubric.body.rubric.id;
    criteriaIds = rubric.body.rubric.criteria.map((c) => c.id);
    const requested = await auth(request(app).post('/api/learn/learner/assessments'), learnerUser)
      .send({ skill_name: FAUCET_SKILL, assessor_id: mentorUser.id });
    expect(requested.status).toBe(201);
    strandedId = requested.body.assessment.id;
    // Consent for the second mentor (submissions scope), so the
    // reassignment and the later re-request both have what they need.
    const consent2 = await auth(request(app).post(`/api/learn/learner/mentors/${mentorUser2.id}/consent`), learnerUser)
      .send({ scope: ['goals', 'baseline', 'submissions', 'progress', 'receipts'] });
    expect(consent2.status).toBe(201);
  });

  afterAll(async () => {
    if (!pool) return;
    await pool.query(`DELETE FROM learner_assessment_decisions WHERE assessor_id = ANY($1)`, [users]);
    await pool.query(`DELETE FROM learner_skill_assessments WHERE learner_id = ANY($1) OR assessor_id = ANY($1)`, [users]);
    await pool.query(`DELETE FROM learner_assessment_rubric_criteria WHERE rubric_id = $1`, [rubricId]);
    await pool.query(`DELETE FROM learner_assessment_rubrics WHERE id = $1`, [rubricId]);
    await pool.query(`DELETE FROM learner_mentor_matches WHERE learner_id = ANY($1) OR mentor_id = ANY($1)`, [users]);
    await pool.query(`DELETE FROM learner_mentor_consents WHERE learner_id = ANY($1) OR mentor_id = ANY($1)`, [users]);
    await pool.query(`DELETE FROM learn_mentors WHERE user_id = ANY($1)`, [users]);
    await pool.query(`DELETE FROM learner_skill_baseline WHERE user_id = ANY($1)`, [users]);
    await pool.query(`DELETE FROM learner_goals WHERE user_id = ANY($1)`, [users]);
    await pool.end();
  });

  test('G16-A8: reassignment surfaces the stranded assessment, and the old assessor can no longer decide it', async () => {
    const reassigned = await auth(request(app).post(`/api/learn/learner/mentors/matches/${oldMatchId}/reassign`), learnerUser)
      .send({ new_mentor_id: mentorUser2.id, reason: 'Want a second opinion.' });
    expect(reassigned.status).toBe(201);
    expect(reassigned.body.closedMatch.id).toBe(oldMatchId);
    expect(reassigned.body.match.mentorId).toBe(mentorUser2.id);
    newMatchId = reassigned.body.match.id;
    // (a) The in-flight assessment on the old match is listed on the
    // reassignment result, so the learner sees it stranded.
    expect(reassigned.body.strandedAssessments.map((a) => a.id)).toEqual([strandedId]);
    expect(reassigned.body.strandedAssessments[0].skillName).toBe(FAUCET_SKILL);
    expect(reassigned.body.strandedAssessments[0].status).toBe('requested');

    // The old assessor is notified that the assessment can no longer
    // be decided (D-1295 pattern: best-effort, post-commit).
    const notices = await pool.query(
      `SELECT type FROM notifications WHERE user_id = $1 AND type = 'learn_assessment_stranded'`,
      [mentorUser.id],
    );
    expect(notices.rows.map((r) => r.type)).toEqual(['learn_assessment_stranded']);

    // The old assessor can never decide it: the match is closed.
    const levels = {
      [criteriaIds[0]]: 'Proficient',
      [criteriaIds[1]]: 'Proficient',
    };
    const decided = await auth(request(app).post(`/api/learn/learner/assessments/${strandedId}/decisions`), mentorUser)
      .send({ levels, outcome: 'proficient', note: 'Verified pipe thread sealing.' });
    expect(decided.status).toBe(409);
    expect(decided.body.code).toBe('match_not_active');
  });

  test('G16-A8: one-tap re-request withdraws the stranded assessment and creates a valid request on the new match', async () => {
    const reRequested = await auth(request(app).post(`/api/learn/learner/assessments/${strandedId}/re-request`), learnerUser)
      .send({ assessor_id: mentorUser2.id });
    expect(reRequested.status).toBe(201);
    expect(reRequested.body.withdrawnAssessment.id).toBe(strandedId);
    expect(reRequested.body.withdrawnAssessment.status).toBe('withdrawn');
    expect(reRequested.body.assessment.status).toBe('requested');
    expect(reRequested.body.assessment.skillName).toBe(FAUCET_SKILL);
    expect(reRequested.body.assessment.assessorId).toBe(mentorUser2.id);
    expect(reRequested.body.assessment.matchId).toBe(newMatchId);
    expect(reRequested.body.assessment.id).not.toBe(strandedId);

    // The new request is decidable: the new mentor decides it.
    const levels = {
      [criteriaIds[0]]: 'Proficient',
      [criteriaIds[1]]: 'Proficient',
    };
    const decided = await auth(request(app).post(`/api/learn/learner/assessments/${reRequested.body.assessment.id}/decisions`), mentorUser2)
      .send({ levels, outcome: 'proficient', note: 'Verified after the reassignment.' });
    expect(decided.status).toBe(201);

    // A stranger cannot re-request someone else's assessment.
    const strangerReRequest = await auth(request(app).post(`/api/learn/learner/assessments/${strandedId}/re-request`), stranger)
      .send({ assessor_id: mentorUser2.id });
    expect(strangerReRequest.status).toBe(404);
  });

  test('G16-A8: re-request refuses an assessment whose match is still active', async () => {
    // A fresh request against the new (active) match is not stranded.
    const fresh = await auth(request(app).post('/api/learn/learner/assessments'), learnerUser)
      .send({ skill_name: FAUCET_SKILL, assessor_id: mentorUser2.id });
    // The earlier re-request was decided, so a new request is open.
    expect(fresh.status).toBe(201);
    const notStranded = await auth(request(app).post(`/api/learn/learner/assessments/${fresh.body.assessment.id}/re-request`), learnerUser)
      .send({ assessor_id: mentorUser2.id });
    expect(notStranded.status).toBe(409);
    expect(notStranded.body.code).toBe('assessment_not_stranded');
  });
});
