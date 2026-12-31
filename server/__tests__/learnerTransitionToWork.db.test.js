'use strict';
const { fixtureContactParams } = require('./helpers/canonicalFixtureContact');

// Group 16 Slice 8h (836-840, D-985..D-989): Transition to work —
// real-database execution tests.
//
// Verify-first: the application itself already exists —
// career_applications through careers applyAsUser. The handoff is
// the learner-side record around it: same-transaction apply +
// handoff row, frozen verified-progress snapshot, missing-evidence
// checklist from the 8f gaps, token result link, first-assignment
// support once hired. Openings seeded here are platform openings
// with distinct slugs, so they never collide with the careers suites
// on the shared test database. Skill names are distinct from the
// 8d/8e/8f suites' ('Pipe wrench use' verified, 'Valve seating'
// verified later, 'Trap clearing' baseline-only).
//
// Explicit opt-in to the shared disposable synthetic database; never
// load .env. The real learn router is mounted (supertest + real auth
// tokens), the same pattern as learnerFindOpportunities.db.test.js.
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

const VERIFIED_SKILL = 'Pipe wrench use';
const LATER_SKILL = 'Valve seating';
const BASELINE_SKILL = 'Trap clearing';
const LOGISTICS_GUIDE_1 = 'source-goods-for-a-job';
const LOGISTICS_GUIDE_2 = 'join-a-pooled-order';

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

test('learner transition to work DB suite requires explicit synthetic disposable database opt-in', () => {
  expect(permitted).toBe(Boolean(databaseUrl && permitted));
});

dbDescribe('transition to work against the real database', () => {
  let pool;
  let app;

  async function makeUser(firstName = 'Test', role = 'customer', location = {}) {
    const id = crypto.randomUUID();
    const email = `learn8h-${id}@example.invalid`;
    await pool.query(
      `INSERT INTO users (id, email, password_hash, first_name, last_name, role, email_verified, is_active, totp_enabled, city, state, country, preferred_language, email_encrypted, email_blind_index, phone_encrypted, phone_blind_index)
       VALUES ($1, $2, 'x', $3, 'Fixture', $4, TRUE, TRUE, TRUE, $5, $6, $7, $8, $9, $10, $11, $12)`,
      [id, email, firstName, role, location.city || 'Columbus', location.state || 'OH', location.country || 'US', location.language || 'en', ...fixtureContactParams(id,email)],
    );
    return { id, email };
  }

  const tokenFor = (user) => require('../middleware/auth').generateTokens(user).accessToken;
  const auth = (call, user) => call.set('Authorization', `Bearer ${tokenFor(user)}`);

  let learnerUser;
  let mentorUser;
  let stranger;
  let adminUser;
  const users = [];
  const openings = {};
  const handoffs = {};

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

  // Verify one skill end to end: baseline, rubric, assessment
  // request, mentor decision. The mentor profile already lists both
  // skills, so the same assessor can decide both.
  async function verifySkill(skillName) {
    await auth(request(app).put('/api/learn/learner/baseline'), learnerUser)
      .send({ skill_name: skillName, level: 'learning' });
    const rubric = await auth(request(app).post('/api/learn/admin/assessments/rubrics'), adminUser)
      .send({ skill_name: skillName, criteria: RUBRIC_CRITERIA });
    expect(rubric.status).toBe(201);
    const req = await auth(request(app).post('/api/learn/learner/assessments'), learnerUser)
      .send({ skill_name: skillName, assessor_id: mentorUser.id });
    expect(req.status).toBe(201);
    const levels = {
      [rubric.body.rubric.criteria[0].id]: 'Proficient',
      [rubric.body.rubric.criteria[1].id]: 'Proficient',
    };
    const decided = await auth(request(app).post(`/api/learn/learner/assessments/${req.body.assessment.id}/decisions`), mentorUser)
      .send({ levels, outcome: 'proficient', note: `Verified ${skillName}.` });
    expect(decided.status).toBe(201);
  }

  const applyBody = { authorized_to_work: true, needs_sponsorship: false };

  beforeAll(async () => {
    pool = require('../db');
    app = express();
    app.use(express.json());
    app.use('/api/learn', require('../routes/learn'));
    app.use(require('../middleware/errorHandler').errorHandler);
    learnerUser = await makeUser('Learner');
    mentorUser = await makeUser('Morgan');
    stranger = await makeUser('Stranger', 'customer', { city: 'Dayton', state: 'OH' });
    adminUser = await makeUser('Admin', 'super_admin');
    users.push(learnerUser.id, mentorUser.id, stranger.id, adminUser.id);

    // The learner is an adult for Careers (growth_subject_eligibility
    // is the single gate input; no date of birth is ever stored).
    await pool.query(
      `INSERT INTO growth_subject_eligibility (user_id, adult_confirmed) VALUES ($1, TRUE)
       ON CONFLICT (user_id) DO UPDATE SET adult_confirmed = TRUE`,
      [learnerUser.id],
    );

    // Two completed logistics guides, one baseline-only skill, one
    // verified skill — the same readiness facts as the 8f suite.
    for (const guideId of [LOGISTICS_GUIDE_1, LOGISTICS_GUIDE_2]) {
      await pool.query(
        `INSERT INTO user_guide_completions (user_id, guide_id, completed_at) VALUES ($1, $2, NOW())`,
        [learnerUser.id, guideId],
      );
    }
    await auth(request(app).put('/api/learn/learner/baseline'), learnerUser)
      .send({ skill_name: BASELINE_SKILL, level: 'know' });
    await auth(request(app).put('/api/learn/learner/mentors/profile'), mentorUser)
      .send({
        bio: 'Plumber for ten years. Happy to walk through your first fix.',
        skills: [VERIFIED_SKILL, LATER_SKILL],
        categories: ['plumbing'],
        languages: ['en'],
      });
    // D-1301 (24): the fixture mentor is admin-approved so consent and
    // matching work in this suite.
    await auth(request(app).post(`/api/learn/admin/learn-mentors/${mentorUser.id}/review`), adminUser)
      .send({ decision: 'approve' });
    await auth(request(app).post(`/api/learn/learner/mentors/${mentorUser.id}/consent`), learnerUser)
      .send({ scope: ['goals', 'baseline', 'submissions', 'progress', 'receipts'] });
    await auth(request(app).post(`/api/learn/learner/mentors/${mentorUser.id}/matches`), learnerUser)
      .send({});
    await verifySkill(VERIFIED_SKILL);

    const suffix = crypto.randomUUID().slice(0, 8);
    openings.logistics = await makeOpening(`8h-logistics-${suffix}`, {
      title: 'Logistics coordinator', department: 'logistics', workplace: 'onsite',
      region: 'OH', city: 'Columbus', experience: 'entry',
      required: ['food_handler'], requiredLanguages: ['en'],
    });
    openings.sales = await makeOpening(`8h-sales-${suffix}`, {
      title: 'Senior sales lead', department: 'sales', workplace: 'onsite',
      region: 'OH', city: 'Cleveland', experience: 'senior',
      required: [VERIFIED_SKILL], requiredLanguages: ['es'],
    });
    openings.support = await makeOpening(`8h-support-${suffix}`, {
      title: 'Remote support agent', department: 'support', workplace: 'remote',
      experience: 'mid', preferred: [BASELINE_SKILL],
    });
    openings.closed = await makeOpening(`8h-closed-${suffix}`, {
      title: 'Closed logistics role', department: 'logistics', workplace: 'onsite',
      region: 'OH', city: 'Columbus', status: 'closed', experience: 'entry',
    });
  });

  afterAll(async () => {
    if (!pool) return;
    // Clean only this suite's rows; the synthetic users stay (514 RULE).
    await pool.query(`DELETE FROM learner_first_assignment_items WHERE assignment_id IN (SELECT id FROM learner_first_assignments WHERE learner_id = ANY($1))`, [users]);
    await pool.query(`DELETE FROM learner_first_assignments WHERE learner_id = ANY($1)`, [users]);
    await pool.query(`DELETE FROM learner_application_result_links WHERE learner_id = ANY($1)`, [users]);
    await pool.query(`DELETE FROM learner_application_handoffs WHERE learner_id = ANY($1)`, [users]);
    await pool.query(`DELETE FROM career_application_events WHERE application_id IN (SELECT id FROM career_applications WHERE user_id = ANY($1))`, [users]);
    await pool.query(`DELETE FROM career_applications WHERE user_id = ANY($1)`, [users]);
    await pool.query(`DELETE FROM career_openings WHERE id = ANY($1::bigint[])`, [Object.values(openings)]);
    await pool.query(`DELETE FROM learner_assessment_decisions WHERE assessor_id = ANY($1)`, [users]);
    await pool.query(`DELETE FROM learner_skill_assessments WHERE learner_id = ANY($1) OR assessor_id = ANY($1)`, [users]);
    await pool.query(`DELETE FROM learner_assessment_rubric_criteria WHERE rubric_id IN (SELECT id FROM learner_assessment_rubrics WHERE skill_name = ANY($1))`, [[VERIFIED_SKILL, LATER_SKILL]]);
    await pool.query(`DELETE FROM learner_assessment_rubrics WHERE skill_name = ANY($1)`, [[VERIFIED_SKILL, LATER_SKILL]]);
    await pool.query(`DELETE FROM learner_mentor_matches WHERE learner_id = ANY($1) OR mentor_id = ANY($1)`, [users]);
    await pool.query(`DELETE FROM learner_mentor_consents WHERE learner_id = ANY($1) OR mentor_id = ANY($1)`, [users]);
    await pool.query(`DELETE FROM learn_mentors WHERE user_id = ANY($1)`, [users]);
    await pool.query(`DELETE FROM user_guide_completions WHERE user_id = ANY($1)`, [users]);
    await pool.query(`DELETE FROM learner_skill_baseline WHERE user_id = ANY($1)`, [users]);
    await pool.query(`DELETE FROM learner_goals WHERE user_id = ANY($1)`, [users]);
    await pool.query(`DELETE FROM growth_subject_eligibility WHERE user_id = ANY($1)`, [users]);
    await pool.query(`DELETE FROM learner_portfolios WHERE learner_id = ANY($1)`, [users]);
    await pool.end();
  });

  // ── 836: Application handoff ────────────────────────────────────────
  test('836: a handoff runs the real apply and stores the frozen snapshot; a duplicate 409s', async () => {
    const res = await auth(request(app).post('/api/learn/learner/applications'), learnerUser)
      .send({ opening_id: openings.logistics, ...applyBody });
    expect(res.status).toBe(201);
    expect(res.body.handoff.openingId).toBe(String(openings.logistics));
    expect(res.body.handoff.application.stage).toBe('received');
    expect(res.body.handoff.application.applicantNumber).toBe(1);
    // The snapshot is frozen at handoff time: one verified skill, two
    // completed guides, and the food_handler credential still missing.
    const snapshot = res.body.handoff.verifiedSnapshot;
    expect(snapshot.verifiedSkills.map((s) => s.skillName)).toEqual([VERIFIED_SKILL]);
    expect(snapshot.completedGuides).toHaveLength(2);
    expect(res.body.handoff.missingRequiredCount).toBe(1);
    handoffs.logistics = res.body.handoff;

    const again = await auth(request(app).post('/api/learn/learner/applications'), learnerUser)
      .send({ opening_id: openings.logistics, ...applyBody });
    expect(again.status).toBe(409);
    expect(again.body.code).toBe('handoff_exists');

    // A stranger reads a foreign handoff as a 404, never a 403.
    const strangerRes = await auth(request(app).get(`/api/learn/learner/applications/${handoffs.logistics.id}`), stranger);
    expect(strangerRes.status).toBe(404);

    // A closed opening is the same 404 as a missing one.
    const closed = await auth(request(app).post('/api/learn/learner/applications'), learnerUser)
      .send({ opening_id: openings.closed, ...applyBody });
    expect(closed.status).toBe(404);
  });

  test('836: a handoff adopts an application made through Careers directly', async () => {
    const { rows: [application] } = await pool.query(
      `INSERT INTO career_applications (opening_id, user_id, applicant_email, first_name, last_name, stage, applicant_number)
       VALUES ($1, $2, $3, 'Learner', 'Fixture', 'received', 1) RETURNING *`,
      [openings.support, learnerUser.id, learnerUser.email],
    );
    const res = await auth(request(app).post('/api/learn/learner/applications'), learnerUser)
      .send({ opening_id: openings.support, ...applyBody });
    expect(res.status).toBe(201);
    expect(res.body.handoff.applicationId).toBe(String(application.id));
    // No second application was created for the same opening.
    const { rows } = await pool.query(
      `SELECT id FROM career_applications WHERE user_id = $1 AND opening_id = $2`,
      [learnerUser.id, openings.support],
    );
    expect(rows).toHaveLength(1);
    handoffs.support = res.body.handoff;
  });

  test('836: a draft portfolio 409s; a published one attaches', async () => {
    const created = await auth(request(app).post('/api/learn/learner/portfolio'), learnerUser)
      .send({ title: 'My work', summary: 'First fixes.' });
    expect(created.status).toBe(201);
    const portfolioId = created.body.portfolio.id;
    const draft = await auth(request(app).post('/api/learn/learner/applications'), learnerUser)
      .send({ opening_id: openings.sales, portfolio_id: portfolioId, ...applyBody });
    expect(draft.status).toBe(409);
    expect(draft.body.code).toBe('portfolio_not_published');
    const published = await auth(request(app).patch('/api/learn/learner/portfolio'), learnerUser)
      .send({ status: 'published' });
    expect(published.status).toBe(200);
    const res = await auth(request(app).post('/api/learn/learner/applications'), learnerUser)
      .send({ opening_id: openings.sales, portfolio_id: portfolioId, ...applyBody });
    expect(res.status).toBe(201);
    expect(res.body.handoff.portfolioId).toBe(portfolioId);
    handoffs.sales = res.body.handoff;
  });

  // ── 837: Verified progress transfer ─────────────────────────────────
  test('837: a re-transfer refreshes the frozen snapshot; a decided application 409s', async () => {
    await verifySkill(LATER_SKILL);
    const res = await auth(request(app).post(`/api/learn/learner/applications/${handoffs.logistics.id}/retransfer`), learnerUser)
      .send({});
    expect(res.status).toBe(200);
    const names = res.body.handoff.verifiedSnapshot.verifiedSkills.map((s) => s.skillName).sort();
    expect(names).toEqual([LATER_SKILL, VERIFIED_SKILL].sort());
    expect(new Date(res.body.handoff.verifiedSnapshot.capturedAt).getTime())
      .toBeGreaterThan(new Date(handoffs.logistics.verifiedSnapshot.capturedAt).getTime());

    // Decide the application, then the snapshot is frozen for good.
    await pool.query(
      `UPDATE career_applications SET stage = 'rejected', updated_at = NOW() WHERE id = $1`,
      [handoffs.logistics.applicationId],
    );
    const frozen = await auth(request(app).post(`/api/learn/learner/applications/${handoffs.logistics.id}/retransfer`), learnerUser)
      .send({});
    expect(frozen.status).toBe(409);
    expect(frozen.body.code).toBe('application_final');
  });

  // ── 838: Missing evidence checklist ─────────────────────────────────
  test('838: the checklist names a next step per gap and never blocks a handoff', async () => {
    const res = await auth(request(app).get(`/api/learn/learner/opportunities/${openings.logistics}/evidence-checklist`), learnerUser);
    expect(res.status).toBe(200);
    expect(res.body.checklist.missingRequired).toBe(1);
    const credential = res.body.checklist.items.find((i) => i.kind === 'credential' && i.code === 'food_handler');
    expect(credential.status).toBe('not_shown');
    expect(credential.required).toBe(true);
    expect(credential.blocksHandoff).toBe(false);
    expect(['complete_guide', 'request_assessment', 'no_mapped_step']).toContain(credential.nextStep.type);
    const language = res.body.checklist.items.find((i) => i.kind === 'language');
    expect(language.status).toBe('met');
    expect(language.nextStep.type).toBe('already_shown');
    expect(res.body.checklist.items.every((i) => i.blocksHandoff === false)).toBe(true);

    const closed = await auth(request(app).get(`/api/learn/learner/opportunities/${openings.closed}/evidence-checklist`), learnerUser);
    expect(closed.status).toBe(404);
  });

  // ── 839: Application result link ────────────────────────────────────
  test('839: one open result link per application; the public read shows the live stage and no identity', async () => {
    const created = await auth(request(app).post(`/api/learn/learner/applications/${handoffs.support.applicationId}/result-link`), learnerUser)
      .send({});
    expect(created.status).toBe(201);
    expect(created.body.link.token).toMatch(/^[0-9a-f]{64}$/);
    const token = created.body.link.token;
    const again = await auth(request(app).post(`/api/learn/learner/applications/${handoffs.support.applicationId}/result-link`), learnerUser)
      .send({});
    expect(again.status).toBe(409);
    expect(again.body.code).toBe('result_link_exists');

    const listed = await auth(request(app).get(`/api/learn/learner/applications/${handoffs.support.applicationId}/result-links`), learnerUser)
      .send();
    expect(listed.status).toBe(200);
    expect(listed.body.links).toHaveLength(1);

    // A stranger cannot mint a link for someone else's application.
    const strangerLink = await auth(request(app).post(`/api/learn/learner/applications/${handoffs.support.applicationId}/result-link`), stranger)
      .send({});
    expect(strangerLink.status).toBe(404);

    const pub = await request(app).get(`/api/learn/application-result/${token}`);
    expect(pub.status).toBe(200);
    expect(pub.body.result.stage).toBe('received');
    expect(pub.body.result.openingTitle).toBe('Remote support agent');
    expect(pub.body.result.employerName).toBe('OxSteed');
    expect(pub.body.result.isFinal).toBe(false);
    expect(JSON.stringify(pub.body)).not.toContain(learnerUser.email);
    expect(JSON.stringify(pub.body)).not.toContain('Learner');

    // The public read follows the live stage: move it to interview
    // and the same token reads interview with the event date.
    await pool.query(
      `INSERT INTO career_application_events (application_id, actor_user_id, from_stage, to_stage)
       VALUES ($1, $2, 'received', 'interview')`,
      [handoffs.support.applicationId, adminUser.id],
    );
    await pool.query(
      `UPDATE career_applications SET stage = 'interview', updated_at = NOW() WHERE id = $1`,
      [handoffs.support.applicationId],
    );
    const moved = await request(app).get(`/api/learn/application-result/${token}`);
    expect(moved.status).toBe(200);
    expect(moved.body.result.stage).toBe('interview');
    expect(moved.body.result.stageReachedAt).toBeTruthy();

    const revoked = await auth(request(app).post(`/api/learn/learner/applications/${handoffs.support.applicationId}/result-links/${created.body.link.id}/revoke`), learnerUser)
      .send({});
    expect(revoked.status).toBe(200);
    expect(revoked.body.link.revokedAt).toBeTruthy();
    const dead = await request(app).get(`/api/learn/application-result/${token}`);
    expect(dead.status).toBe(404);
    const unknown = await request(app).get(`/api/learn/application-result/${'0'.repeat(64)}`);
    expect(unknown.status).toBe(404);
  });

  // ── 840: First assignment support ───────────────────────────────────
  test('840: support opens only once hired; starter items stay, custom items come and go', async () => {
    const early = await auth(request(app).post(`/api/learn/learner/applications/${handoffs.sales.applicationId}/first-assignment`), learnerUser)
      .send({});
    expect(early.status).toBe(409);
    expect(early.body.code).toBe('not_hired_yet');

    await pool.query(
      `UPDATE career_applications SET stage = 'hired', updated_at = NOW() WHERE id = $1`,
      [handoffs.sales.applicationId],
    );
    const created = await auth(request(app).post(`/api/learn/learner/applications/${handoffs.sales.applicationId}/first-assignment`), learnerUser)
      .send({});
    expect(created.status).toBe(201);
    expect(created.body.assignment.status).toBe('active');
    expect(created.body.assignment.items).toHaveLength(5);
    expect(created.body.assignment.items.every((i) => i.isStarter)).toBe(true);
    expect(created.body.assignment.items.every((i) => i.done === false)).toBe(true);
    const assignmentId = created.body.assignment.id;
    const starterId = created.body.assignment.items[0].id;

    const again = await auth(request(app).post(`/api/learn/learner/applications/${handoffs.sales.applicationId}/first-assignment`), learnerUser)
      .send({});
    expect(again.status).toBe(409);
    expect(again.body.code).toBe('assignment_exists');

    // A starter item can be marked done but never deleted.
    const done = await auth(request(app).post(`/api/learn/learner/first-assignments/${assignmentId}/items/${starterId}/done`), learnerUser)
      .send({});
    expect(done.status).toBe(200);
    expect(done.body.assignment.items.find((i) => i.id === starterId).done).toBe(true);
    const delStarter = await auth(request(app).delete(`/api/learn/learner/first-assignments/${assignmentId}/items/${starterId}`), learnerUser)
      .send();
    expect(delStarter.status).toBe(409);
    expect(delStarter.body.code).toBe('starter_item');

    // A custom item can be added and deleted.
    const added = await auth(request(app).post(`/api/learn/learner/first-assignments/${assignmentId}/items`), learnerUser)
      .send({ label: 'Ask about the break room' });
    expect(added.status).toBe(201);
    expect(added.body.item.isStarter).toBe(false);
    const deleted = await auth(request(app).delete(`/api/learn/learner/first-assignments/${assignmentId}/items/${added.body.item.id}`), learnerUser)
      .send();
    expect(deleted.status).toBe(200);

    // A mentor check-in needs an active matched mentor.
    const noMatch = await auth(request(app).post(`/api/learn/learner/first-assignments/${assignmentId}/mentor-checkin`), learnerUser)
      .send({ mentor_id: stranger.id, note: 'First week nerves.' });
    expect(noMatch.status).toBe(404);
    expect(noMatch.body.code).toBe('mentor_match_not_found');
    const checkin = await auth(request(app).post(`/api/learn/learner/first-assignments/${assignmentId}/mentor-checkin`), learnerUser)
      .send({ mentor_id: mentorUser.id, note: 'First week nerves.' });
    expect(checkin.status).toBe(200);
    expect(checkin.body.assignment.mentorId).toBe(mentorUser.id);
    expect(checkin.body.assignment.mentorCheckinRequestedAt).toBeTruthy();
    // D-1298 (21): the learner cannot complete their own check-in; only
    // the mentor confirms it, from the mentor's check-in list.
    const learnerDone = await auth(request(app).post(`/api/learn/learner/first-assignments/${assignmentId}/mentor-checkin/complete`), learnerUser)
      .send({});
    expect(learnerDone.status).toBe(409);
    expect(learnerDone.body.code).toBe('checkin_requires_mentor_confirmation');
    const mentorList = await auth(request(app).get('/api/learn/learner/mentor/checkins'), mentorUser);
    expect(mentorList.status).toBe(200);
    expect(mentorList.body.checkins.map((c) => c.id)).toContain(assignmentId);
    const checkinDone = await auth(request(app).post(`/api/learn/learner/mentor/checkins/${assignmentId}/confirm`), mentorUser)
      .send({});
    expect(checkinDone.status).toBe(200);
    expect(checkinDone.body.assignment.mentorCheckinCompletedAt).toBeTruthy();
    expect(checkinDone.body.assignment.mentorCheckinConfirmedBy).toBe(mentorUser.id);
    const mentorListAfter = await auth(request(app).get('/api/learn/learner/mentor/checkins'), mentorUser);
    expect(mentorListAfter.body.checkins.map((c) => c.id)).not.toContain(assignmentId);
    const confirmAgain = await auth(request(app).post(`/api/learn/learner/mentor/checkins/${assignmentId}/confirm`), mentorUser)
      .send({});
    expect(confirmAgain.status).toBe(409);
    expect(confirmAgain.body.code).toBe('checkin_completed');

    // Completing needs every item done.
    const earlyComplete = await auth(request(app).post(`/api/learn/learner/first-assignments/${assignmentId}/complete`), learnerUser)
      .send({});
    expect(earlyComplete.status).toBe(409);
    expect(earlyComplete.body.code).toBe('items_incomplete');
    const current = await auth(request(app).get(`/api/learn/learner/applications/${handoffs.sales.applicationId}/first-assignment`), learnerUser);
    for (const item of current.body.assignment.items.filter((i) => !i.done)) {
      const marked = await auth(request(app).post(`/api/learn/learner/first-assignments/${assignmentId}/items/${item.id}/done`), learnerUser)
        .send({});
      expect(marked.status).toBe(200);
    }
    const completed = await auth(request(app).post(`/api/learn/learner/first-assignments/${assignmentId}/complete`), learnerUser)
      .send({});
    expect(completed.status).toBe(200);
    expect(completed.body.assignment.status).toBe('completed');
    expect(completed.body.assignment.completedAt).toBeTruthy();
  });
});
