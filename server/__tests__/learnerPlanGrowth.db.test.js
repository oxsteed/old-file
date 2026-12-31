'use strict';
const { fixtureContactParams } = require('./helpers/canonicalFixtureContact');

// Group 16 Slice 8g (831-835, D-980..D-984): Plan growth —
// real-database execution tests.
//
// Verify-first: growth goals derive progress from stored facts
// (two completed logistics guides, one verified plumbing skill,
// one completed helper-foundations enrollment); the Pulse Score
// explanation reads the XP ledger (two seeded learn_guide_completion
// events, 10 + 25 XP); milestones derive from the same facts plus
// a badge, a completed mentor session, a published portfolio, a
// share, a link, a shortlist row, and a done reminder. Skill names
// are distinct from the 8d/8e/8f suites ('Pipe thread sealing'
// verified, 'Valve seat grinding' unused). Guide ids are the
// catalog logistics guides; openings use distinct slugs so they
// never collide with the careers suites on the shared test
// database.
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

const VERIFIED_SKILL = 'Pipe thread sealing';
const LOGISTICS_GUIDES = [
  'source-goods-for-a-job',
  'join-a-pooled-order',
  'track-freight-shipment',
  'manage-last-mile-distribution',
  'set-up-inventory-system',
];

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

test('learner plan growth DB suite requires explicit synthetic disposable database opt-in', () => {
  expect(permitted).toBe(Boolean(databaseUrl && permitted));
});

dbDescribe('plan growth against the real database', () => {
  let pool;
  let app;

  async function makeUser(firstName = 'Test', role = 'customer') {
    const id = crypto.randomUUID();
    const email = `learn8g-${id}@example.invalid`;
    await pool.query(
      `INSERT INTO users (id, email, password_hash, first_name, last_name, role, email_verified, is_active, totp_enabled, city, state, country, preferred_language, email_encrypted, email_blind_index, phone_encrypted, phone_blind_index)
       VALUES ($1, $2, 'x', $3, 'Fixture', $4, TRUE, TRUE, TRUE, 'Columbus', 'OH', 'US', 'en', $5, $6, $7, $8)`,
      [id, email, firstName, role, ...fixtureContactParams(id, email)],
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
  let openingId;
  let helperProgramId;
  let portfolioId;
  let goalIds = {};

  async function makeOpening(slug) {
    const { rows: [row] } = await pool.query(
      `INSERT INTO career_openings (employer_type, slug, title, department, workplace_type,
          country_code, region, city, status, moderation_status, is_internal, published_at,
          experience_level, required_credentials, preferred_credentials, required_languages, languages,
          compensation_min, compensation_max, compensation_period)
       VALUES ('platform', $1, 'Logistics coordinator', 'logistics', 'onsite',
          'US', 'OH', 'Columbus', 'open', 'ok', FALSE, NOW(), 'entry',
          ARRAY[]::text[], ARRAY[]::text[], ARRAY['en']::text[], ARRAY['en']::text[],
          15, 25, 'hourly')
       RETURNING id`,
      [slug],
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
    stranger = await makeUser('Stranger');
    adminUser = await makeUser('Admin', 'super_admin');
    users.push(learnerUser.id, mentorUser.id, stranger.id, adminUser.id);

    // Two completed logistics guides; the business-plan test completes
    // the other three, so the milestone test (declared last) sees five.
    for (const guideId of LOGISTICS_GUIDES.slice(0, 2)) {
      await pool.query(
        `INSERT INTO user_guide_completions (user_id, guide_id, completed_at) VALUES ($1, $2, NOW())`,
        [learnerUser.id, guideId],
      );
    }

    // Verified skill via the real assessment flow (8d), same as 8f.
    // The skill must be baselined before an assessment can be requested.
    await auth(request(app).put('/api/learn/learner/baseline'), learnerUser)
      .send({ skill_name: VERIFIED_SKILL, level: 'learning' });
    await auth(request(app).put('/api/learn/learner/mentors/profile'), mentorUser)
      .send({
        bio: 'Plumber for ten years. Happy to walk through your first fix.',
        skills: [VERIFIED_SKILL],
        categories: ['plumbing'],
        languages: ['en'],
      });
    // D-1301 (24): the fixture mentor is admin-approved so consent and
    // matching work in this suite.
    await auth(request(app).post(`/api/learn/admin/learn-mentors/${mentorUser.id}/review`), adminUser)
      .send({ decision: 'approve' });
    await auth(request(app).post(`/api/learn/learner/mentors/${mentorUser.id}/consent`), learnerUser)
      .send({ scope: ['goals', 'baseline', 'submissions', 'progress', 'receipts'] });
    const match = await auth(request(app).post(`/api/learn/learner/mentors/${mentorUser.id}/matches`), learnerUser)
      .send({});
    expect(match.status).toBe(201);
    const rubric = await auth(request(app).post('/api/learn/admin/assessments/rubrics'), adminUser)
      .send({ skill_name: VERIFIED_SKILL, criteria: RUBRIC_CRITERIA });
    expect(rubric.status).toBe(201);
    const req = await auth(request(app).post('/api/learn/learner/assessments'), learnerUser)
      .send({ skill_name: VERIFIED_SKILL, assessor_id: mentorUser.id });
    expect(req.status).toBe(201);
    const levels = {
      [rubric.body.rubric.criteria[0].id]: 'Proficient',
      [rubric.body.rubric.criteria[1].id]: 'Proficient',
    };
    const decided = await auth(request(app).post(`/api/learn/learner/assessments/${req.body.assessment.id}/decisions`), mentorUser)
      .send({ levels, outcome: 'proficient', note: 'Verified pipe thread sealing.' });
    expect(decided.status).toBe(201);

    // One completed mentor session on the same match.
    await pool.query(
      `INSERT INTO learner_mentor_sessions (match_id, learner_id, mentor_id, scheduled_at, duration_minutes, status, completed_at)
       VALUES ($1, $2, $3, NOW() - INTERVAL '1 hour', 30, 'completed', NOW() - INTERVAL '30 minutes')`,
      [match.body.match.id, learnerUser.id, mentorUser.id],
    );

    // XP ledger: two learn_guide_completion events, 10 + 25 XP.
    for (const [sourceId, xp, difficulty] of [
      ['source-goods-for-a-job', 10, 'Easy'],
      ['join-a-pooled-order', 25, 'Medium'],
    ]) {
      await pool.query(
        `INSERT INTO pulse_score_events (user_id, event_type, source, source_id, xp_awarded, metadata)
         VALUES ($1, 'learn_guide_completion', 'learn', $2, $3, $4)`,
        [learnerUser.id, sourceId, xp, JSON.stringify({ guide_id: sourceId, difficulty })],
      );
    }

    // One category badge, one completed enrollment, one business row.
    await pool.query(
      `INSERT INTO skill_badges (user_id, category) VALUES ($1, 'logistics')`,
      [learnerUser.id],
    );
    const { rows: [program] } = await pool.query(
      `SELECT id FROM learn_programs WHERE slug = 'helper-foundations'`,
    );
    helperProgramId = String(program.id);
    await pool.query(
      `INSERT INTO learn_enrollments (user_id, program_id, status, completed_at)
       VALUES ($1, $2, 'completed', NOW())`,
      [learnerUser.id, helperProgramId],
    );
    await pool.query(
      `INSERT INTO businesses (user_id, business_name, business_type, is_primary, is_active)
       VALUES ($1, 'Pipe Pros LLC', 'llc', TRUE, TRUE)`,
      [learnerUser.id],
    );

    // Published portfolio with one share and one link.
    const { rows: [portfolioRow] } = await pool.query(
      `INSERT INTO learner_portfolios (learner_id, title, summary, status)
       VALUES ($1, 'My work', 'Pipes and fixtures.', 'published') RETURNING id`,
      [learnerUser.id],
    );
    portfolioId = String(portfolioRow.id);
    await pool.query(
      `INSERT INTO learner_portfolio_shares (portfolio_id, viewer_id, created_by)
       VALUES ($1, $2, $3)`,
      [portfolioId, mentorUser.id, learnerUser.id],
    );
    await pool.query(
      `INSERT INTO learner_portfolio_links (portfolio_id, token, created_by, expires_at)
       VALUES ($1, $2, $3, NOW() + INTERVAL '7 days')`,
      [portfolioId, crypto.randomBytes(32).toString('hex'), learnerUser.id],
    );

    // One shortlisted opening and one done reminder.
    openingId = await makeOpening(`8g-logistics-${crypto.randomUUID().slice(0, 8)}`);
    const shortlisted = await auth(request(app).post('/api/learn/learner/opportunity-shortlist'), learnerUser)
      .send({ opening_id: openingId });
    expect(shortlisted.status).toBe(201);
    const reminder = await auth(request(app).post('/api/learn/learner/opportunity-reminders'), learnerUser)
      .send({ opening_id: openingId, remind_at: new Date(Date.now() + 86400000).toISOString(), note: 'Apply after the course.' });
    expect(reminder.status).toBe(201);
    const done = await auth(request(app).post(`/api/learn/learner/opportunity-reminders/${reminder.body.reminder.id}/done`), learnerUser);
    expect(done.status).toBe(200);
  });

  afterAll(async () => {
    if (!pool) return;
    // Clean only this suite's rows; the synthetic users stay (514 RULE).
    await pool.query(`DELETE FROM learner_business_plan_steps WHERE plan_id IN (SELECT id FROM learner_business_plans WHERE learner_id = ANY($1))`, [users]);
    await pool.query(`DELETE FROM learner_business_plans WHERE learner_id = ANY($1)`, [users]);
    await pool.query(`DELETE FROM learner_equipment_goals WHERE learner_id = ANY($1)`, [users]);
    await pool.query(`DELETE FROM learner_growth_goals WHERE learner_id = ANY($1)`, [users]);
    await pool.query(`DELETE FROM learner_opportunity_reminders WHERE learner_id = ANY($1)`, [users]);
    await pool.query(`DELETE FROM learner_opportunity_shortlist WHERE learner_id = ANY($1)`, [users]);
    await pool.query(`DELETE FROM career_openings WHERE id = $1`, [openingId]);
    await pool.query(`DELETE FROM learner_portfolio_links WHERE portfolio_id = $1`, [portfolioId]);
    await pool.query(`DELETE FROM learner_portfolio_shares WHERE portfolio_id = $1`, [portfolioId]);
    await pool.query(`DELETE FROM learner_portfolios WHERE id = $1`, [portfolioId]);
    await pool.query(`DELETE FROM businesses WHERE user_id = ANY($1)`, [users]);
    await pool.query(`DELETE FROM learn_enrollments WHERE user_id = ANY($1)`, [users]);
    await pool.query(`DELETE FROM skill_badges WHERE user_id = ANY($1)`, [users]);
    await pool.query(`DELETE FROM pulse_score_events WHERE user_id = ANY($1)`, [users]);
    await pool.query(`DELETE FROM learner_mentor_sessions WHERE learner_id = ANY($1)`, [users]);
    await pool.query(`DELETE FROM learner_assessment_decisions WHERE assessor_id = ANY($1)`, [users]);
    await pool.query(`DELETE FROM learner_skill_assessments WHERE learner_id = ANY($1) OR assessor_id = ANY($1)`, [users]);
    await pool.query(`DELETE FROM learner_assessment_rubric_criteria WHERE rubric_id IN (SELECT id FROM learner_assessment_rubrics WHERE skill_name = $1)`, [VERIFIED_SKILL]);
    await pool.query(`DELETE FROM learner_assessment_rubrics WHERE skill_name = $1`, [VERIFIED_SKILL]);
    await pool.query(`DELETE FROM learner_mentor_matches WHERE learner_id = ANY($1) OR mentor_id = ANY($1)`, [users]);
    await pool.query(`DELETE FROM learner_mentor_consents WHERE learner_id = ANY($1) OR mentor_id = ANY($1)`, [users]);
    await pool.query(`DELETE FROM learn_mentors WHERE user_id = ANY($1)`, [users]);
    await pool.query(`DELETE FROM user_guide_completions WHERE user_id = ANY($1)`, [users]);
    await pool.query(`DELETE FROM learner_skill_baseline WHERE user_id = ANY($1)`, [users]);
    await pool.end();
  });

  // ── 831: Growth goals ─────────────────────────────────────────────
  test('831: growth goals derive progress live; duplicate active targets 409; archive frees the target', async () => {
    const badKind = await auth(request(app).post('/api/learn/learner/growth/goals'), learnerUser)
      .send({ kind: 'become_rich', target_count: 1 });
    expect(badKind.status).toBe(400);
    const badTarget = await auth(request(app).post('/api/learn/learner/growth/goals'), learnerUser)
      .send({ kind: 'complete_guides', category: 'logistics', target_count: 0 });
    expect(badTarget.status).toBe(400);
    const badCategory = await auth(request(app).post('/api/learn/learner/growth/goals'), learnerUser)
      .send({ kind: 'complete_guides', category: 'teleportation', target_count: 2 });
    expect(badCategory.status).toBe(400);
    const pastDate = await auth(request(app).post('/api/learn/learner/growth/goals'), learnerUser)
      .send({ kind: 'complete_guides', category: 'logistics', target_count: 2, target_date: '2020-01-01' });
    expect(pastDate.status).toBe(400);

    const guides = await auth(request(app).post('/api/learn/learner/growth/goals'), learnerUser)
      .send({ kind: 'complete_guides', category: 'logistics', target_count: 2 });
    expect(guides.status).toBe(201);
    // Two logistics guides are complete, so the goal already reads reached.
    expect(guides.body.goal.target).toBe(2);
    expect(guides.body.goal.current).toBe(2);
    expect(guides.body.goal.reached).toBe(true);
    expect(guides.body.goal.reachedAt).not.toBeNull();
    goalIds.guides = guides.body.goal.id;

    const duplicate = await auth(request(app).post('/api/learn/learner/growth/goals'), learnerUser)
      .send({ kind: 'complete_guides', category: 'logistics', target_count: 2 });
    expect(duplicate.status).toBe(409);
    expect(duplicate.body.code).toBe('growth_goal_exists');

    const skill = await auth(request(app).post('/api/learn/learner/growth/goals'), learnerUser)
      .send({ kind: 'earn_verified_skill', skill_name: VERIFIED_SKILL });
    expect(skill.status).toBe(201);
    expect(skill.body.goal.target).toBe(1);
    expect(skill.body.goal.current).toBe(1);
    expect(skill.body.goal.reached).toBe(true);
    expect(skill.body.goal.reachedAt).not.toBeNull();
    goalIds.skill = skill.body.goal.id;

    const unmet = await auth(request(app).post('/api/learn/learner/growth/goals'), learnerUser)
      .send({ kind: 'earn_verified_skill', skill_name: 'Valve seat grinding' });
    expect(unmet.status).toBe(201);
    expect(unmet.body.goal.current).toBe(0);
    expect(unmet.body.goal.reached).toBe(false);
    expect(unmet.body.goal.reachedAt).toBeNull();
    goalIds.unmetSkill = unmet.body.goal.id;

    const program = await auth(request(app).post('/api/learn/learner/growth/goals'), learnerUser)
      .send({ kind: 'complete_program', program_id: helperProgramId });
    expect(program.status).toBe(201);
    // Helper-foundations has 7 published guides, none completed — but
    // the seeded enrollment already reads completed, so the goal
    // reads reached from the enrollment, with its completed_at.
    expect(program.body.goal.target).toBe(7);
    expect(program.body.goal.current).toBe(0);
    expect(program.body.goal.reached).toBe(true);
    expect(program.body.goal.reachedAt).not.toBeNull();
    goalIds.program = program.body.goal.id;

    const { rows: [customerProgram] } = await pool.query(
      `SELECT id FROM learn_programs WHERE slug = 'customer-service-essentials'`,
    );
    const unmetProgram = await auth(request(app).post('/api/learn/learner/growth/goals'), learnerUser)
      .send({ kind: 'complete_program', program_id: String(customerProgram.id) });
    expect(unmetProgram.status).toBe(201);
    // Customer-service-essentials has 9 published guides, no
    // enrollment at all, so the goal reads unreached.
    expect(unmetProgram.body.goal.target).toBe(9);
    expect(unmetProgram.body.goal.current).toBe(0);
    expect(unmetProgram.body.goal.reached).toBe(false);
    expect(unmetProgram.body.goal.reachedAt).toBeNull();
    goalIds.unmetProgram = unmetProgram.body.goal.id;

    const archived = await auth(request(app).post(`/api/learn/learner/growth/goals/${goalIds.guides}/archive`), learnerUser);
    expect(archived.status).toBe(200);
    expect(archived.body.archived).toBe(true);
    const again = await auth(request(app).post(`/api/learn/learner/growth/goals/${goalIds.guides}/archive`), learnerUser);
    expect(again.status).toBe(409);
    expect(again.body.code).toBe('growth_goal_archived');
    const list = await auth(request(app).get('/api/learn/learner/growth/goals'), learnerUser);
    expect(list.status).toBe(200);
    expect(list.body.goals.map((g) => g.id)).not.toContain(goalIds.guides);
    expect(list.body.goals).toHaveLength(4);
    // Archiving frees the target: the same goal can be created again.
    const recreated = await auth(request(app).post('/api/learn/learner/growth/goals'), learnerUser)
      .send({ kind: 'complete_guides', category: 'logistics', target_count: 2 });
    expect(recreated.status).toBe(201);
    goalIds.guides2 = recreated.body.goal.id;

    // A stranger's archive of the learner's goal is the same 404.
    const strangerArchive = await auth(request(app).post(`/api/learn/learner/growth/goals/${goalIds.skill}/archive`), stranger);
    expect(strangerArchive.status).toBe(404);
  });

  // ── 832: Pulse Score explanation ──────────────────────────────────
  test('832: the explanation states the formula, the XP ledger, and that learning XP does not move the score', async () => {
    const res = await auth(request(app).get('/api/learn/learner/growth/pulse-score'), learnerUser);
    expect(res.status).toBe(200);
    expect(res.body.formula.kind).toBe('income_over_obligations');
    expect(res.body.formula.cap).toBe(100);
    expect(res.body.formula.noData).toBe('null');
    expect(res.body.components).toEqual(['coverage', 'buffer', 'reliability', 'obligations']);
    expect(res.body.learningAffectsScore).toBe(false);
    expect(res.body.lifePulseEndpoint).toBe('/api/life/pulse');
    expect(res.body.xpByDifficulty).toEqual({ Easy: 10, Medium: 25, Hard: 50 });
    expect(res.body.xp.total).toBe(35);
    expect(res.body.xp.eventCount).toBe(2);
    expect(res.body.xp.byType).toEqual({ learn_guide_completion: 2 });
    const easy = res.body.xp.events.find((e) => e.sourceId === 'source-goods-for-a-job');
    expect(easy.xpAwarded).toBe(10);
    expect(easy.difficulty).toBe('Easy');

    // A stranger reads their own (empty) ledger, never the learner's.
    const strangerRes = await auth(request(app).get('/api/learn/learner/growth/pulse-score'), stranger);
    expect(strangerRes.status).toBe(200);
    expect(strangerRes.body.xp.total).toBe(0);
    expect(strangerRes.body.xp.eventCount).toBe(0);
  });

  // ── 834: Equipment goal tracker ───────────────────────────────────
  test('834: equipment goals track learner-entered amounts; funded reads live; strangers 404', async () => {
    const badCost = await auth(request(app).post('/api/learn/learner/growth/equipment-goals'), learnerUser)
      .send({ title: 'Pipe wrench set', estimated_cost: 0 });
    expect(badCost.status).toBe(400);
    const badSaved = await auth(request(app).post('/api/learn/learner/growth/equipment-goals'), learnerUser)
      .send({ title: 'Pipe wrench set', estimated_cost: 249.99, saved_amount: -5 });
    expect(badSaved.status).toBe(400);
    const pastDate = await auth(request(app).post('/api/learn/learner/growth/equipment-goals'), learnerUser)
      .send({ title: 'Pipe wrench set', estimated_cost: 249.99, target_date: '2020-01-01' });
    expect(pastDate.status).toBe(400);

    const created = await auth(request(app).post('/api/learn/learner/growth/equipment-goals'), learnerUser)
      .send({ title: 'Pipe wrench set', note: 'For drain jobs.', estimated_cost: 249.99, saved_amount: 0 });
    expect(created.status).toBe(201);
    expect(created.body.equipmentGoal.progressPct).toBe(0);
    expect(created.body.equipmentGoal.funded).toBe(false);
    const goalId = created.body.equipmentGoal.id;

    const partial = await auth(request(app).patch(`/api/learn/learner/growth/equipment-goals/${goalId}`), learnerUser)
      .send({ saved_amount: 100 });
    expect(partial.status).toBe(200);
    expect(partial.body.equipmentGoal.savedAmount).toBe(100);
    expect(partial.body.equipmentGoal.progressPct).toBe(40);
    expect(partial.body.equipmentGoal.funded).toBe(false);

    const funded = await auth(request(app).patch(`/api/learn/learner/growth/equipment-goals/${goalId}`), learnerUser)
      .send({ saved_amount: 249.99 });
    expect(funded.status).toBe(200);
    expect(funded.body.equipmentGoal.funded).toBe(true);
    expect(funded.body.equipmentGoal.progressPct).toBe(100);

    const over = await auth(request(app).patch(`/api/learn/learner/growth/equipment-goals/${goalId}`), learnerUser)
      .send({ saved_amount: 300 });
    expect(over.status).toBe(200);
    expect(over.body.equipmentGoal.funded).toBe(true);
    expect(over.body.equipmentGoal.progressPct).toBe(100);

    const badPatch = await auth(request(app).patch(`/api/learn/learner/growth/equipment-goals/${goalId}`), learnerUser)
      .send({ saved_amount: -1 });
    expect(badPatch.status).toBe(400);
    const strangerPatch = await auth(request(app).patch(`/api/learn/learner/growth/equipment-goals/${goalId}`), stranger)
      .send({ saved_amount: 1 });
    expect(strangerPatch.status).toBe(404);

    const archived = await auth(request(app).post(`/api/learn/learner/growth/equipment-goals/${goalId}/archive`), learnerUser);
    expect(archived.status).toBe(200);
    const list = await auth(request(app).get('/api/learn/learner/growth/equipment-goals'), learnerUser);
    expect(list.status).toBe(200);
    expect(list.body.equipmentGoals).toEqual([]);
  });

  // ── 835: Business readiness plan ──────────────────────────────────
  // Declared before the milestones test: it completes the remaining
  // three logistics guides, so the milestones read five completions.
  test('835: the plan pairs derived checks with manual steps; ready only when all of both are met', async () => {
    const empty = await auth(request(app).get('/api/learn/learner/growth/business-plan'), learnerUser);
    expect(empty.status).toBe(200);
    expect(empty.body.plan).toBeNull();
    expect(empty.body.ready).toBe(false);
    const checks = Object.fromEntries(empty.body.derivedChecks.map((c) => [c.key, c]));
    expect(checks.verified_skill.met).toBe(true);
    expect(checks.verified_skill.current).toBe(1);
    expect(checks.guides_completed.met).toBe(false);
    expect(checks.guides_completed.current).toBe(2);
    expect(checks.mentor_session.met).toBe(true);
    expect(checks.portfolio_published.met).toBe(true);
    expect(checks.opportunity_shortlisted.met).toBe(true);
    expect(checks.business_created.met).toBe(true);

    const stepWithoutPlan = await auth(request(app).post('/api/learn/learner/growth/business-plan/steps'), learnerUser)
      .send({ label: 'Register the business name' });
    expect(stepWithoutPlan.status).toBe(404);

    const created = await auth(request(app).post('/api/learn/learner/growth/business-plan'), learnerUser)
      .send({ business_name: 'Pipe Pros LLC' });
    expect(created.status).toBe(201);
    expect(created.body.plan.businessName).toBe('Pipe Pros LLC');
    expect(created.body.ready).toBe(false);
    const duplicate = await auth(request(app).post('/api/learn/learner/growth/business-plan'), learnerUser)
      .send({ business_name: 'Pipe Pros LLC' });
    expect(duplicate.status).toBe(409);
    expect(duplicate.body.code).toBe('business_plan_exists');

    const step = await auth(request(app).post('/api/learn/learner/growth/business-plan/steps'), learnerUser)
      .send({ label: 'Register the business name' });
    expect(step.status).toBe(201);
    const stepId = step.body.step.id;
    expect(step.body.ready).toBe(false);

    const toggled = await auth(request(app).patch(`/api/learn/learner/growth/business-plan/steps/${stepId}`), learnerUser)
      .send({ done: true });
    expect(toggled.status).toBe(200);
    expect(toggled.body.steps.find((s) => s.id === stepId).done).toBe(true);
    // The manual step is done but the guides check is still unmet.
    expect(toggled.body.ready).toBe(false);

    const renamed = await auth(request(app).patch('/api/learn/learner/growth/business-plan'), learnerUser)
      .send({ business_name: 'Pipe Pros LLC' });
    expect(renamed.status).toBe(200);
    expect(renamed.body.plan.businessName).toBe('Pipe Pros LLC');

    // Complete the remaining three logistics guides: five in total,
    // so the guides check flips to met and the plan reads ready.
    for (const guideId of LOGISTICS_GUIDES.slice(2)) {
      await pool.query(
        `INSERT INTO user_guide_completions (user_id, guide_id, completed_at) VALUES ($1, $2, NOW())`,
        [learnerUser.id, guideId],
      );
    }
    const ready = await auth(request(app).get('/api/learn/learner/growth/business-plan'), learnerUser);
    expect(ready.status).toBe(200);
    expect(ready.body.derivedChecks.find((c) => c.key === 'guides_completed').current).toBe(5);
    expect(ready.body.derivedChecks.find((c) => c.key === 'guides_completed').met).toBe(true);
    expect(ready.body.ready).toBe(true);

    const removed = await auth(request(app).delete(`/api/learn/learner/growth/business-plan/steps/${stepId}`), learnerUser);
    expect(removed.status).toBe(200);
    // With no manual steps left, the derived checks alone decide.
    const stillReady = await auth(request(app).get('/api/learn/learner/growth/business-plan'), learnerUser);
    expect(stillReady.body.ready).toBe(true);
    expect(stillReady.body.steps).toEqual([]);

    const strangerStep = await auth(request(app).post('/api/learn/learner/growth/business-plan/steps'), stranger)
      .send({ label: 'Not mine' });
    expect(strangerStep.status).toBe(404);
    const archived = await auth(request(app).post('/api/learn/learner/growth/business-plan/archive'), learnerUser);
    expect(archived.status).toBe(200);
    const gone = await auth(request(app).get('/api/learn/learner/growth/business-plan'), learnerUser);
    expect(gone.body.plan).toBeNull();
    expect(gone.body.ready).toBe(false);
  });

  // ── 833: Learning milestone dashboard ─────────────────────────────
  // Declared last: the business-plan test completes all five
  // logistics guides, so this read sees five completions.
  test('833: milestones derive live from stored facts with honest achieved dates', async () => {
    const res = await auth(request(app).get('/api/learn/learner/growth/milestones'), learnerUser);
    expect(res.status).toBe(200);
    const byKey = Object.fromEntries(res.body.milestones.map((m) => [m.key, m]));
    expect(byKey.first_guide.achieved).toBe(true);
    expect(byKey.first_guide.current).toBe(5);
    expect(byKey.first_guide.achievedAt).not.toBeNull();
    expect(byKey.guides_5.achieved).toBe(true);
    expect(byKey.guides_5.current).toBe(5);
    expect(byKey.guides_5.achievedAt).not.toBeNull();
    expect(byKey.guides_10.achieved).toBe(false);
    expect(byKey.guides_10.current).toBe(5);
    expect(byKey.guides_10.achievedAt).toBeNull();
    expect(byKey.guides_25.achieved).toBe(false);
    expect(byKey.first_badge.achieved).toBe(true);
    expect(byKey.badges_3.achieved).toBe(false);
    expect(byKey.first_verified_skill.achieved).toBe(true);
    expect(byKey.verified_skills_3.achieved).toBe(false);
    expect(byKey.first_assessment.achieved).toBe(true);
    expect(byKey.first_session.achieved).toBe(true);
    expect(byKey.sessions_5.achieved).toBe(false);
    expect(byKey.first_program.achieved).toBe(true);
    expect(byKey.first_work_sample.achieved).toBe(false);
    expect(byKey.portfolio_published.achieved).toBe(true);
    expect(byKey.first_share.achieved).toBe(true);
    expect(byKey.first_link.achieved).toBe(true);
    expect(byKey.first_shortlist.achieved).toBe(true);
    expect(byKey.first_reminder_done.achieved).toBe(true);
    expect(res.body.summary).toEqual({
      completedGuides: 5,
      verifiedSkills: 1,
      badges: 1,
      completedSessions: 1,
      totalXp: 35,
    });

    // A stranger reads their own (empty) milestones, never the learner's.
    const strangerRes = await auth(request(app).get('/api/learn/learner/growth/milestones'), stranger);
    expect(strangerRes.status).toBe(200);
    expect(strangerRes.body.milestones.every((m) => m.achieved === false)).toBe(true);
    expect(strangerRes.body.summary).toEqual({
      completedGuides: 0,
      verifiedSkills: 0,
      badges: 0,
      completedSessions: 0,
      totalXp: 0,
    });
  });
});
