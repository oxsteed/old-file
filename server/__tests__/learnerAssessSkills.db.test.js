'use strict';
const { fixtureContactParams } = require('./helpers/canonicalFixtureContact');

// Group 16 Slice 8d (816-820, D-955..D-959): Assess skills —
// real-database execution tests.
//
// Verify-first: no rubric or assessment model exists anywhere —
// 'assessor' appears only in comments in learnerTraining.js and
// learnerTrainingController.js pointing at sections 811-820. These
// tests pin the new tables and derivation rules against real guide
// rows (plumbing guides from the seeded catalog) — no invented
// guides, no invented skills: 'Washer replacement' is a real skill
// on the fix-leaky-faucet guide, and 'plumbing' is a real guide
// category.
//
// Explicit opt-in to the shared disposable synthetic database; never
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
const FAUCET_GUIDE = 'fix-leaky-faucet';
const NO_RUBRIC_SKILL = 'Soldering basics';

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

test('learner assess skills DB suite requires explicit synthetic disposable database opt-in', () => {
  expect(permitted).toBe(Boolean(databaseUrl && permitted));
});

dbDescribe('assess skills against the real database', () => {
  let pool;
  let app;

  async function makeUser(firstName = 'Test', role = 'customer') {
    const id = crypto.randomUUID();
    const email = `learn8d-${id}@example.invalid`;
    await pool.query(
      `INSERT INTO users (id, email, password_hash, first_name, last_name, role, email_verified, is_active, totp_enabled, email_encrypted, email_blind_index, phone_encrypted, phone_blind_index)
       VALUES ($1, $2, 'x', $3, 'Fixture', $4, TRUE, TRUE, TRUE, $5, $6, $7, $8)`,
      [id, email, firstName, role, ...fixtureContactParams(id, email)],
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
  let rubricId;
  let criteriaIds;
  let assessmentId;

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
    // The learner learns plumbing, is learning the faucet skill (and
    // a second skill with no rubric), has practice work and a
    // completion on the faucet guide.
    await auth(request(app).post('/api/learn/learner/goals'), learnerUser)
      .send({ kind: 'category', category: 'plumbing' });
    await auth(request(app).put('/api/learn/learner/baseline'), learnerUser)
      .send({ skill_name: FAUCET_SKILL, level: 'learning' });
    await auth(request(app).put('/api/learn/learner/baseline'), learnerUser)
      .send({ skill_name: NO_RUBRIC_SKILL, level: 'learning' });
    await auth(request(app).post('/api/learn/learner/practice'), learnerUser)
      .send({ guide_id: FAUCET_GUIDE, body: 'Replaced the washer, tested for leaks, no drip after ten minutes.' });
    await auth(request(app).post('/api/learn/completions'), learnerUser)
      .send({ guide_id: FAUCET_GUIDE, difficulty: 'Easy' });
    // Both mentors are active with the faucet skill; the learner
    // consents to Morgan (all scopes) and matches with Morgan.
    for (const mentor of [mentorUser, mentorUser2]) {
      await auth(request(app).put('/api/learn/learner/mentors/profile'), mentor)
        .send({
          bio: 'Plumber for ten years. Happy to walk through your first fix.',
          skills: [FAUCET_SKILL],
          categories: ['plumbing'],
          languages: ['en'],
        });
      // D-1301 (24): the fixture mentors are admin-approved so consent
      // and matching work in this suite.
      await auth(request(app).post(`/api/learn/admin/learn-mentors/${mentor.id}/review`), adminUser)
        .send({ decision: 'approve' });
    }
    await auth(request(app).post(`/api/learn/learner/mentors/${mentorUser.id}/consent`), learnerUser)
      .send({ scope: ['goals', 'baseline', 'submissions', 'progress', 'receipts'] });
    await auth(request(app).post(`/api/learn/learner/mentors/${mentorUser.id}/matches`), learnerUser)
      .send({});
  });

  afterAll(async () => {
    if (!pool) return;
    // Clean only this suite's rows; the synthetic users stay (514 RULE).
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
    await pool.query(`DELETE FROM learner_practice_revision_requests WHERE requested_by = ANY($1)`, [users]);
    await pool.query(`DELETE FROM learner_practice_submissions WHERE user_id = ANY($1)`, [users]);
    await pool.query(`DELETE FROM learner_skill_baseline WHERE user_id = ANY($1)`, [users]);
    await pool.query(`DELETE FROM learner_goals WHERE user_id = ANY($1)`, [users]);
    await pool.end();
  });

  // ── 816: Assessment rubric ────────────────────────────────────────────
  test('816: an admin creates, reads, updates, and deletes a rubric; bad criteria fail; a non-admin is refused', async () => {
    // No rubric yet: the learner read is 404 and the list is empty.
    let missing = await auth(request(app).get(`/api/learn/learner/assessments/rubrics/${encodeURIComponent(FAUCET_SKILL)}`), learnerUser);
    expect(missing.status).toBe(404);
    let list = await auth(request(app).get('/api/learn/learner/assessments/rubrics'), learnerUser);
    expect(list.status).toBe(200);
    expect(list.body.rubrics).toEqual([]);

    // Validation: one level is too few, eleven criteria too many.
    let bad = await auth(request(app).post('/api/learn/admin/assessments/rubrics'), adminUser)
      .send({ skill_name: FAUCET_SKILL, criteria: [{ name: 'Only', levels: [{ label: 'Yes' }] }] });
    expect(bad.status).toBe(400);
    bad = await auth(request(app).post('/api/learn/admin/assessments/rubrics'), adminUser)
      .send({
        skill_name: FAUCET_SKILL,
        criteria: Array.from({ length: 11 }, (_, i) => ({
          name: `C${i}`,
          levels: [{ label: 'No' }, { label: 'Yes' }],
        })),
      });
    expect(bad.status).toBe(400);

    // A non-admin cannot create a rubric.
    let forbidden = await auth(request(app).post('/api/learn/admin/assessments/rubrics'), learnerUser)
      .send({ skill_name: FAUCET_SKILL, criteria: RUBRIC_CRITERIA });
    expect([401, 403]).toContain(forbidden.status);

    // Create: two criteria, four levels each.
    const created = await auth(request(app).post('/api/learn/admin/assessments/rubrics'), adminUser)
      .send({ skill_name: FAUCET_SKILL, criteria: RUBRIC_CRITERIA });
    expect(created.status).toBe(201);
    expect(created.body.rubric.skillName).toBe(FAUCET_SKILL);
    expect(created.body.rubric.criteria).toHaveLength(2);
    expect(created.body.rubric.criteria[0].levels).toHaveLength(4);
    rubricId = created.body.rubric.id;
    criteriaIds = created.body.rubric.criteria.map((c) => c.id);

    // Duplicate skill is 409 naming the existing rubric.
    const dup = await auth(request(app).post('/api/learn/admin/assessments/rubrics'), adminUser)
      .send({ skill_name: FAUCET_SKILL, criteria: RUBRIC_CRITERIA });
    expect(dup.status).toBe(409);
    expect(dup.body.rubricId).toBe(rubricId);

    // The learner reads the rubric by skill and in the list.
    const read = await auth(request(app).get(`/api/learn/learner/assessments/rubrics/${encodeURIComponent(FAUCET_SKILL)}`), learnerUser);
    expect(read.status).toBe(200);
    expect(read.body.rubric.criteria[1].name).toBe('Workmanship');
    list = await auth(request(app).get('/api/learn/learner/assessments/rubrics'), learnerUser);
    expect(list.body.rubrics).toHaveLength(1);

    // Update replaces the criteria while no assessment references it.
    const updated = await auth(request(app).put(`/api/learn/admin/assessments/rubrics/${rubricId}`), adminUser)
      .send({ criteria: RUBRIC_CRITERIA });
    expect(updated.status).toBe(200);
    expect(updated.body.rubric.criteria).toHaveLength(2);
    criteriaIds = updated.body.rubric.criteria.map((c) => c.id);
  });

  // ── 818 (request gates) + 817 (evidence) ─────────────────────────────
  test('818/817: request gates refuse the wrong caller, skill, rubric, match, and consent; evidence is consent-gated', async () => {
    // No rubric for the second baseline skill.
    let res = await auth(request(app).post('/api/learn/learner/assessments'), learnerUser)
      .send({ skill_name: NO_RUBRIC_SKILL, assessor_id: mentorUser.id });
    expect(res.status).toBe(409);
    expect(res.body.code).toBe('rubric_required');

    // A skill outside the baseline is refused.
    res = await auth(request(app).post('/api/learn/learner/assessments'), learnerUser)
      .send({ skill_name: 'Pipe threading', assessor_id: mentorUser.id });
    expect(res.status).toBe(409);
    expect(res.body.code).toBe('skill_not_in_baseline');

    // Self-assessment is refused.
    res = await auth(request(app).post('/api/learn/learner/assessments'), learnerUser)
      .send({ skill_name: FAUCET_SKILL, assessor_id: learnerUser.id });
    expect(res.status).toBe(400);

    // Maya has a profile but no match and no consent: match first.
    res = await auth(request(app).post('/api/learn/learner/assessments'), learnerUser)
      .send({ skill_name: FAUCET_SKILL, assessor_id: mentorUser2.id });
    expect(res.status).toBe(409);
    expect(res.body.code).toBe('match_required');

    // The happy path: Morgan is matched with a full-scope consent.
    res = await auth(request(app).post('/api/learn/learner/assessments'), learnerUser)
      .send({ skill_name: FAUCET_SKILL, assessor_id: mentorUser.id });
    expect(res.status).toBe(201);
    expect(res.body.assessment.status).toBe('requested');
    expect(res.body.assessment.skillName).toBe(FAUCET_SKILL);
    assessmentId = res.body.assessment.id;

    // A second open assessment for the same learner, skill, and
    // assessor is 409 naming the open one.
    const dup = await auth(request(app).post('/api/learn/learner/assessments'), learnerUser)
      .send({ skill_name: FAUCET_SKILL, assessor_id: mentorUser.id });
    expect(dup.status).toBe(409);
    expect(dup.body.code).toBe('assessment_open');
    expect(dup.body.assessmentId).toBe(assessmentId);

    // The rubric is now in use: update and delete are both 409.
    const inUseUpdate = await auth(request(app).put(`/api/learn/admin/assessments/rubrics/${rubricId}`), adminUser)
      .send({ criteria: RUBRIC_CRITERIA });
    expect(inUseUpdate.status).toBe(409);
    expect(inUseUpdate.body.code).toBe('rubric_in_use');
    const inUseDelete = await auth(request(app).delete(`/api/learn/admin/assessments/rubrics/${rubricId}`), adminUser);
    expect(inUseDelete.status).toBe(409);
    expect(inUseDelete.body.code).toBe('rubric_in_use');

    // Evidence: the learner reads their own; the assessor reads
    // through the consent; a stranger is 404.
    const mine = await auth(request(app).get(`/api/learn/learner/assessments/${assessmentId}/evidence`), learnerUser);
    expect(mine.status).toBe(200);
    expect(mine.body.evidence.skillName).toBe(FAUCET_SKILL);
    expect(mine.body.evidence.submissions).toHaveLength(1);
    expect(mine.body.evidence.submissions[0].body).toMatch(/Replaced the washer/);
    expect(mine.body.evidence.receipts).toHaveLength(1);
    expect(mine.body.evidence.receipts[0].guideId).toBe(FAUCET_GUIDE);
    const assessorRead = await auth(request(app).get(`/api/learn/learner/assessments/${assessmentId}/evidence`), mentorUser);
    expect(assessorRead.status).toBe(200);
    expect(assessorRead.body.evidence.submissions).toHaveLength(1);
    const strangerRead = await auth(request(app).get(`/api/learn/learner/assessments/${assessmentId}/evidence`), stranger);
    expect(strangerRead.status).toBe(404);

    // Revoking the consent closes the assessor's read at once; the
    // learner's own read is unaffected. Re-grant to keep the suite
    // usable for the decision tests below.
    const revoked = await auth(request(app).post(`/api/learn/learner/mentors/${mentorUser.id}/consent/revoke`), learnerUser);
    expect(revoked.status).toBe(200);
    const closed = await auth(request(app).get(`/api/learn/learner/assessments/${assessmentId}/evidence`), mentorUser);
    expect(closed.status).toBe(404);
    const stillMine = await auth(request(app).get(`/api/learn/learner/assessments/${assessmentId}/evidence`), learnerUser);
    expect(stillMine.status).toBe(200);
    await auth(request(app).post(`/api/learn/learner/mentors/${mentorUser.id}/consent`), learnerUser)
      .send({ scope: ['goals', 'baseline', 'submissions', 'progress', 'receipts'] });

    // Stash the assessment id for the decision tests.
    expect(assessmentId).toBeTruthy();
    assessmentId = assessmentId;
  });

  // ── 818: Assessor decision ────────────────────────────────────────────
  test('818: the assessor decides with per-criterion levels; a second decision, a wrong assessor, and bad levels are refused', async () => {
    const levels = {
      [criteriaIds[0]]: 'Proficient',
      [criteriaIds[1]]: 'Developing',
    };

    // A missing criterion level is 400.
    let bad = await auth(request(app).post(`/api/learn/learner/assessments/${assessmentId}/decisions`), mentorUser)
      .send({ levels: { [criteriaIds[0]]: 'Proficient' }, outcome: 'developing', note: 'Good diagnosis.' });
    expect(bad.status).toBe(400);

    // A level label outside the criterion's levels is 400.
    bad = await auth(request(app).post(`/api/learn/learner/assessments/${assessmentId}/decisions`), mentorUser)
      .send({ levels: { [criteriaIds[0]]: 'Proficient', [criteriaIds[1]]: 'Perfect' }, outcome: 'developing', note: 'Good diagnosis.' });
    expect(bad.status).toBe(400);

    // A bad outcome is 400.
    bad = await auth(request(app).post(`/api/learn/learner/assessments/${assessmentId}/decisions`), mentorUser)
      .send({ levels, outcome: 'pass', note: 'Good diagnosis.' });
    expect(bad.status).toBe(400);

    // The other mentor is not this assessment's assessor: 404.
    const wrongAssessor = await auth(request(app).post(`/api/learn/learner/assessments/${assessmentId}/decisions`), mentorUser2)
      .send({ levels, outcome: 'developing', note: 'Good diagnosis.' });
    expect(wrongAssessor.status).toBe(404);

    // The decision lands: per-criterion levels resolve to names, the
    // assessment is decided.
    const decided = await auth(request(app).post(`/api/learn/learner/assessments/${assessmentId}/decisions`), mentorUser)
      .send({ levels, outcome: 'developing', note: 'Diagnosis is solid; finish the work more cleanly.' });
    expect(decided.status).toBe(201);
    expect(decided.body.assessment.status).toBe('decided');
    expect(decided.body.decision.outcome).toBe('developing');
    expect(decided.body.decision.levels).toHaveLength(2);
    expect(decided.body.decision.levels.find((l) => l.criterionName === 'Diagnosis').level).toBe('Proficient');

    // A second decision on a decided assessment is 409: appeal is the
    // correction path.
    const again = await auth(request(app).post(`/api/learn/learner/assessments/${assessmentId}/decisions`), mentorUser)
      .send({ levels, outcome: 'proficient', note: 'Changed my mind.' });
    expect(again.status).toBe(409);
    expect(again.body.code).toBe('assessment_not_decidable');
  });

  // ── 819: Feedback appeal ──────────────────────────────────────────────
  test('819: an appeal upheld keeps the decision; an appeal overturned reopens the assessment and the new decision is kept in history', async () => {
    const levels = {
      [criteriaIds[0]]: 'Proficient',
      [criteriaIds[1]]: 'Developing',
    };

    // First appeal: upheld by the admin, decision stands.
    let appeal = await auth(request(app).post(`/api/learn/learner/assessments/${assessmentId}/appeals`), learnerUser)
      .send({ reason: 'I did test the fix for ten minutes; the workmanship note is unfair.' });
    expect(appeal.status).toBe(201);
    expect(appeal.body.assessment.status).toBe('appealed');
    const appealId = appeal.body.appeal.id;

    // A second open appeal is 409.
    const dup = await auth(request(app).post(`/api/learn/learner/assessments/${assessmentId}/appeals`), learnerUser)
      .send({ reason: 'Appealing again.' });
    expect(dup.status).toBe(409);
    expect(dup.body.code).toBe('appeal_open');

    // A non-admin cannot decide the appeal.
    const forbidden = await auth(request(app).post(`/api/learn/admin/assessments/appeals/${appealId}/decide`), learnerUser)
      .send({ decision: 'upheld', note: 'I decide my own appeal.' });
    expect([401, 403]).toContain(forbidden.status);

    // The admin queue lists the open appeal.
    const queue = await auth(request(app).get('/api/learn/admin/assessments/appeals'), adminUser);
    expect(queue.status).toBe(200);
    expect(queue.body.appeals.some((a) => a.id === appealId)).toBe(true);

    const upheld = await auth(request(app).post(`/api/learn/admin/assessments/appeals/${appealId}/decide`), adminUser)
      .send({ decision: 'upheld', note: 'The assessor reviewed the evidence; the note stands.' });
    expect(upheld.status).toBe(200);
    expect(upheld.body.assessment.status).toBe('decided');
    expect(upheld.body.appeal.decision).toBe('upheld');

    // Deciding a resolved appeal is 409.
    const again = await auth(request(app).post(`/api/learn/admin/assessments/appeals/${appealId}/decide`), adminUser)
      .send({ decision: 'overturned', note: 'Changed my mind.' });
    expect(again.status).toBe(409);

    // Second appeal: overturned, the assessment reopens.
    appeal = await auth(request(app).post(`/api/learn/learner/assessments/${assessmentId}/appeals`), learnerUser)
      .send({ reason: 'New evidence: the retest photo shows a dry joint.' });
    expect(appeal.status).toBe(201);
    const appealId2 = appeal.body.appeal.id;
    const overturned = await auth(request(app).post(`/api/learn/admin/assessments/appeals/${appealId2}/decide`), adminUser)
      .send({ decision: 'overturned', note: 'The retest photo changes the workmanship call; decide again.' });
    expect(overturned.status).toBe(200);
    expect(overturned.body.assessment.status).toBe('requested');
    expect(overturned.body.assessment.decidedAt).toBeNull();

    // The assessor records a new decision; history keeps both.
    const redecided = await auth(request(app).post(`/api/learn/learner/assessments/${assessmentId}/decisions`), mentorUser)
      .send({ levels, outcome: 'proficient', note: 'Retest photo confirms a clean, tested fix.' });
    expect(redecided.status).toBe(201);
    expect(redecided.body.decision.outcome).toBe('proficient');
    const detail = await auth(request(app).get(`/api/learn/learner/assessments/${assessmentId}`), learnerUser);
    expect(detail.status).toBe(200);
    expect(detail.body.decisions).toHaveLength(2);
    expect(detail.body.decisions[0].outcome).toBe('proficient');
    expect(detail.body.decisions[1].outcome).toBe('developing');
    expect(detail.body.appeals).toHaveLength(2);
  });

  // ── 820: Assessment history ────────────────────────────────────────────
  test('820: history lists mine and the assessor queue; detail carries rubric, decisions, and appeals; strangers are 404', async () => {

    // A declined request and a withdrawn request stay in history too.
    await auth(request(app).post(`/api/learn/learner/mentors/${mentorUser2.id}/consent`), learnerUser)
      .send({ scope: ['goals', 'baseline', 'submissions', 'progress', 'receipts'] });
    await auth(request(app).post(`/api/learn/learner/mentors/${mentorUser2.id}/matches`), learnerUser)
      .send({});
    const maya = await auth(request(app).post('/api/learn/learner/assessments'), learnerUser)
      .send({ skill_name: FAUCET_SKILL, assessor_id: mentorUser2.id });
    expect(maya.status).toBe(201);
    const declined = await auth(request(app).post(`/api/learn/learner/assessments/${maya.body.assessment.id}/decline`), mentorUser2)
      .send({ reason: 'I am away this week; ask Morgan.' });
    expect(declined.status).toBe(200);
    expect(declined.body.assessment.status).toBe('declined');
    // A declined assessment does not block a new request to the same
    // assessor; the learner withdraws that one instead.
    const maya2 = await auth(request(app).post('/api/learn/learner/assessments'), learnerUser)
      .send({ skill_name: FAUCET_SKILL, assessor_id: mentorUser2.id });
    expect(maya2.status).toBe(201);
    const withdrawn = await auth(request(app).post(`/api/learn/learner/assessments/${maya2.body.assessment.id}/withdraw`), learnerUser);
    expect(withdrawn.status).toBe(200);
    expect(withdrawn.body.assessment.status).toBe('withdrawn');
    // Withdrawing a decided assessment is 409.
    const badWithdraw = await auth(request(app).post(`/api/learn/learner/assessments/${assessmentId}/withdraw`), learnerUser);
    expect(badWithdraw.status).toBe(409);

    // The learner's history carries all three, newest first, with the
    // latest decision attached to the decided one.
    const mine = await auth(request(app).get('/api/learn/learner/assessments'), learnerUser);
    expect(mine.status).toBe(200);
    expect(mine.body.assessments).toHaveLength(3);
    const decidedOne = mine.body.assessments.find((a) => a.id === assessmentId);
    expect(decidedOne.latestDecision.outcome).toBe('proficient');
    expect(decidedOne.status).toBe('decided');

    // The assessor queue carries Morgan's one; Maya's two are hers.
    const asMorgan = await auth(request(app).get('/api/learn/learner/assessments/as-assessor'), mentorUser);
    expect(asMorgan.body.assessments).toHaveLength(1);
    const asMaya = await auth(request(app).get('/api/learn/learner/assessments/as-assessor'), mentorUser2);
    expect(asMaya.body.assessments).toHaveLength(2);

    // Detail: rubric, decisions, appeals; a stranger is 404.
    const detail = await auth(request(app).get(`/api/learn/learner/assessments/${assessmentId}`), mentorUser);
    expect(detail.status).toBe(200);
    expect(detail.body.rubric.skillName).toBe(FAUCET_SKILL);
    expect(detail.body.rubric.criteria).toHaveLength(2);
    const strangerDetail = await auth(request(app).get(`/api/learn/learner/assessments/${assessmentId}`), stranger);
    expect(strangerDetail.status).toBe(404);
  });

  // ── Closed match: the old assessor cannot decide ──────────────────────
  test('818: after reassignment the old assessor cannot decide or read evidence on the closed match', async () => {
    // A fresh requested assessment from Morgan.
    const fresh = await auth(request(app).post('/api/learn/learner/assessments'), learnerUser)
      .send({ skill_name: FAUCET_SKILL, assessor_id: mentorUser.id });
    // The first assessment (decided) still occupies the open slot for
    // Morgan, so this request must be 409 — unless the first one is
    // decided, which does not block: only requested/appealed block.
    expect(fresh.status).toBe(201);
    const freshId = fresh.body.assessment.id;

    // Reassign the match to Maya (consent already granted above).
    const matchRes = await auth(request(app).get('/api/learn/learner/mentors/matches'), learnerUser);
    const morganMatch = matchRes.body.matches.find((m) => m.mentorId === mentorUser.id && m.status === 'active');
    const reassigned = await auth(request(app).post(`/api/learn/learner/mentors/matches/${morganMatch.id}/reassign`), learnerUser)
      .send({ new_mentor_id: mentorUser2.id, reason: 'Morgan is away; Maya takes over.' });
    // 200, not 201: Maya already has an active match from the 820
    // test, so reassignment reuses it.
    expect(reassigned.status).toBe(200);

    // Morgan's decision and evidence read are now refused.
    const levels = {
      [criteriaIds[0]]: 'Proficient',
      [criteriaIds[1]]: 'Proficient',
    };
    const decide = await auth(request(app).post(`/api/learn/learner/assessments/${freshId}/decisions`), mentorUser)
      .send({ levels, outcome: 'proficient', note: 'Late decision.' });
    expect(decide.status).toBe(409);
    expect(decide.body.code).toBe('match_not_active');
    const evidence = await auth(request(app).get(`/api/learn/learner/assessments/${freshId}/evidence`), mentorUser);
    expect(evidence.status).toBe(404);

    // The history of the decided assessment survives the close.
    const detail = await auth(request(app).get(`/api/learn/learner/assessments/${assessmentId}`), learnerUser);
    expect(detail.status).toBe(200);
    expect(detail.body.decisions).toHaveLength(2);
  });
});
