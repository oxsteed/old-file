'use strict';
const { fixtureContactParams } = require('./helpers/canonicalFixtureContact');

// Group 16 Slice 8f (826-830, D-975..D-979): Find opportunities —
// real-database execution tests.
//
// Verify-first: the opportunity source is career_openings through
// the public listing; the learner match derives from stored facts
// (one verified skill, two completed logistics guides, one baseline
// skill, city/state/country on the user). The openings seeded here
// are platform openings with distinct slugs, so they never collide
// with the careers suites on the shared test database. Skill names
// are distinct from the 8d/8e suites' ('Drain snake use' verified,
// 'Leak testing' baseline-only).
//
// Explicit opt-in to the shared disposable synthetic database; never
// load .env. The real learn router is mounted (supertest + real auth
// tokens), the same pattern as learnerRecordExperience.db.test.js.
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

const VERIFIED_SKILL = 'Drain snake use';
const BASELINE_SKILL = 'Leak testing';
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

test('learner find opportunities DB suite requires explicit synthetic disposable database opt-in', () => {
  expect(permitted).toBe(Boolean(databaseUrl && permitted));
});

dbDescribe('find opportunities against the real database', () => {
  let pool;
  let app;

  async function makeUser(firstName = 'Test', role = 'customer', location = {}) {
    const id = crypto.randomUUID();
    const email = `learn8f-${id}@example.invalid`;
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

  async function makeOpening(slug, fields) {
    const { rows: [row] } = await pool.query(
      `INSERT INTO career_openings (employer_type, slug, title, department, workplace_type,
          country_code, region, city, status, moderation_status, is_internal, published_at,
          experience_level, required_credentials, preferred_credentials, required_languages, languages,
          compensation_min, compensation_max, compensation_period, promoted_until)
       VALUES ('platform', $1, $2, $3, $4, $5, $6, $7, $8, 'ok', FALSE, NOW(), $9, $10::text[], $11::text[], $12::text[], $13::text[],
               15, 25, 'hourly', $14)
       RETURNING id`,
      [
        slug, fields.title, fields.department, fields.workplace,
        fields.country || 'US', fields.region || null, fields.city || null,
        fields.status || 'open', fields.experience || null,
        fields.required || [], fields.preferred || [], fields.requiredLanguages || [],
        fields.languages || ['en'],
        fields.promotedUntil || null,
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
    stranger = await makeUser('Stranger', 'customer', { city: 'Dayton', state: 'OH' });
    adminUser = await makeUser('Admin', 'super_admin');
    users.push(learnerUser.id, mentorUser.id, stranger.id, adminUser.id);

    // The learner completed two logistics guides and baselines one
    // plumbing skill as known; the mentor verifies a second plumbing
    // skill as proficient, so the readiness band is 'building'.
    for (const guideId of [LOGISTICS_GUIDE_1, LOGISTICS_GUIDE_2]) {
      await pool.query(
        `INSERT INTO user_guide_completions (user_id, guide_id, completed_at) VALUES ($1, $2, NOW())`,
        [learnerUser.id, guideId],
      );
    }
    await auth(request(app).put('/api/learn/learner/baseline'), learnerUser)
      .send({ skill_name: BASELINE_SKILL, level: 'know' });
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
    await auth(request(app).post(`/api/learn/learner/mentors/${mentorUser.id}/matches`), learnerUser)
      .send({});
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
      .send({ levels, outcome: 'proficient', note: 'Verified drain snake use.' });
    expect(decided.status).toBe(201);

    const suffix = crypto.randomUUID().slice(0, 8);
    openings.logistics = await makeOpening(`8f-logistics-${suffix}`, {
      title: 'Logistics coordinator', department: 'logistics', workplace: 'onsite',
      region: 'OH', city: 'Columbus', experience: 'entry',
      required: ['food_handler'], requiredLanguages: ['en'],
    });
    openings.support = await makeOpening(`8f-support-${suffix}`, {
      title: 'Remote support agent', department: 'support', workplace: 'remote',
      experience: 'mid', preferred: [BASELINE_SKILL],
    });
    openings.sales = await makeOpening(`8f-sales-${suffix}`, {
      title: 'Senior sales lead', department: 'sales', workplace: 'onsite',
      region: 'OH', city: 'Cleveland', experience: 'senior',
      required: [VERIFIED_SKILL], requiredLanguages: ['es'],
    });
    openings.restaurant = await makeOpening(`8f-restaurant-${suffix}`, {
      title: 'Remote restaurant trainer', department: 'restaurant', workplace: 'remote',
      experience: 'entry',
    });
    openings.closed = await makeOpening(`8f-closed-${suffix}`, {
      title: 'Closed logistics role', department: 'logistics', workplace: 'onsite',
      region: 'OH', city: 'Columbus', status: 'closed', experience: 'entry',
    });
  });

  afterAll(async () => {
    if (!pool) return;
    // Clean only this suite's rows; the synthetic users stay (514 RULE).
    await pool.query(`DELETE FROM learner_opportunity_reminders WHERE learner_id = ANY($1)`, [users]);
    await pool.query(`DELETE FROM learner_opportunity_shortlist WHERE learner_id = ANY($1)`, [users]);
    await pool.query(`DELETE FROM learner_opportunity_filters WHERE learner_id = ANY($1)`, [users]);
    await pool.query(`DELETE FROM career_openings WHERE id = ANY($1::bigint[])`, [Object.values(openings)]);
    await pool.query(`DELETE FROM learner_assessment_decisions WHERE assessor_id = ANY($1)`, [users]);
    await pool.query(`DELETE FROM learner_skill_assessments WHERE learner_id = ANY($1) OR assessor_id = ANY($1)`, [users]);
    await pool.query(`DELETE FROM learner_assessment_rubric_criteria WHERE rubric_id IN (SELECT id FROM learner_assessment_rubrics WHERE skill_name = $1)`, [VERIFIED_SKILL]);
    await pool.query(`DELETE FROM learner_assessment_rubrics WHERE skill_name = $1`, [VERIFIED_SKILL]);
    await pool.query(`DELETE FROM learner_mentor_matches WHERE learner_id = ANY($1) OR mentor_id = ANY($1)`, [users]);
    await pool.query(`DELETE FROM learner_mentor_consents WHERE learner_id = ANY($1) OR mentor_id = ANY($1)`, [users]);
    await pool.query(`DELETE FROM learn_mentors WHERE user_id = ANY($1)`, [users]);
    await pool.query(`DELETE FROM user_guide_completions WHERE user_id = ANY($1)`, [users]);
    await pool.query(`DELETE FROM learner_skill_baseline WHERE user_id = ANY($1)`, [users]);
    await pool.query(`DELETE FROM learner_goals WHERE user_id = ANY($1)`, [users]);
    await pool.end();
  });

  // ── 826: Readiness match ────────────────────────────────────────────
  test('826: the list scores open openings from stored facts, sorts best first, and never shows a closed opening', async () => {
    const res = await auth(request(app).get('/api/learn/learner/opportunities'), learnerUser);
    expect(res.status).toBe(200);
    expect(res.body.readiness.band).toBe('building');
    expect(res.body.readiness.verifiedSkills).toEqual([VERIFIED_SKILL]);
    expect(res.body.readiness.completedGuides).toBe(2);
    expect(res.body.total).toBe(4);
    const ids = res.body.openings.map((o) => Number(o.opening.id));
    expect(ids).not.toContain(openings.closed);
    // Best first: remote support and remote restaurant tie at 85 (no
    // goal yet, so a department with no completed guides reads as
    // neutral 0.5); the title breaks the tie. Logistics follows at
    // 68, sales last at 57.
    expect(ids[0]).toBe(openings.restaurant);
    expect(ids[1]).toBe(openings.support);
    expect(ids[ids.length - 1]).toBe(openings.sales);
    const logistics = res.body.openings.find((o) => Number(o.opening.id) === openings.logistics);
    expect(logistics.match.parts).toEqual({ category: 0.75, credential: 0, location: 1, language: 1, experience: 1 });
    expect(logistics.match.reasons).toContain('completed_category');
    expect(logistics.match.reasons).toContain('same_city');
    expect(logistics.match.score).toBeGreaterThanOrEqual(65);
    expect(logistics.match.score).toBeLessThanOrEqual(70);
    const support = res.body.openings.find((o) => Number(o.opening.id) === openings.support);
    expect(support.match.parts).toEqual({ category: 0.5, credential: 1, location: 1, language: 1, experience: 1 });
    expect(support.match.reasons).toContain('remote');
    const sales = res.body.openings.find((o) => Number(o.opening.id) === openings.sales);
    expect(sales.match.parts).toEqual({ category: 0.5, credential: 1, location: 0.85, language: 0, experience: 0 });
    // A stranger reads their own (empty) readiness, never the learner's.
    const strangerRes = await auth(request(app).get('/api/learn/learner/opportunities'), stranger);
    expect(strangerRes.status).toBe(200);
    expect(strangerRes.body.readiness.band).toBe('starting');
    expect(strangerRes.body.readiness.verifiedSkills).toEqual([]);
  });

  test('826: a goal category lifts the match and names the reason', async () => {
    const goal = await auth(request(app).post('/api/learn/learner/goals'), learnerUser)
      .send({ kind: 'category', category: 'logistics' });
    expect(goal.status).toBe(201);
    const res = await auth(request(app).get('/api/learn/learner/opportunities'), learnerUser);
    expect(res.status).toBe(200);
    const logistics = res.body.openings.find((o) => Number(o.opening.id) === openings.logistics);
    expect(logistics.match.parts.category).toBe(1);
    expect(logistics.match.reasons).toContain('goal_category');
    expect(logistics.match.score).toBeGreaterThanOrEqual(74);
    expect(logistics.match.score).toBeLessThanOrEqual(76);
  });

  // ── 827: Location filters ───────────────────────────────────────────
  test('827: filters persist, validate, and narrow the list; remote openings always pass', async () => {
    const empty = await auth(request(app).get('/api/learn/learner/opportunity-filters'), learnerUser);
    expect(empty.status).toBe(200);
    expect(empty.body.filters).toEqual({ countryCode: null, region: null, city: null, workplaceTypes: [] });
    const badCountry = await auth(request(app).put('/api/learn/learner/opportunity-filters'), learnerUser)
      .send({ countryCode: 'USA' });
    expect(badCountry.status).toBe(400);
    const badWorkplace = await auth(request(app).put('/api/learn/learner/opportunity-filters'), learnerUser)
      .send({ workplaceTypes: ['teleport'] });
    expect(badWorkplace.status).toBe(400);
    const saved = await auth(request(app).put('/api/learn/learner/opportunity-filters'), learnerUser)
      .send({ countryCode: 'US', region: null, city: 'Columbus', workplaceTypes: [] });
    expect(saved.status).toBe(200);
    expect(saved.body.filters.city).toBe('Columbus');
    let list = await auth(request(app).get('/api/learn/learner/opportunities'), learnerUser);
    expect(list.body.total).toBe(3);
    expect(list.body.openings.map((o) => Number(o.opening.id))).not.toContain(openings.sales);
    const remoteOnly = await auth(request(app).put('/api/learn/learner/opportunity-filters'), learnerUser)
      .send({ countryCode: null, region: null, city: null, workplaceTypes: ['remote'] });
    expect(remoteOnly.status).toBe(200);
    list = await auth(request(app).get('/api/learn/learner/opportunities'), learnerUser);
    expect(list.body.total).toBe(2);
    expect(list.body.openings.map((o) => Number(o.opening.id)).sort()).toEqual(
      [openings.support, openings.restaurant].sort(),
    );
    // A query param overrides the stored filter for one request only.
    list = await auth(request(app).get('/api/learn/learner/opportunities?workplace=onsite'), learnerUser);
    expect(list.body.total).toBe(2);
    expect(list.body.openings.map((o) => Number(o.opening.id)).sort()).toEqual(
      [openings.logistics, openings.sales].sort(),
    );
    // Reset so later tests see the full list.
    await auth(request(app).put('/api/learn/learner/opportunity-filters'), learnerUser)
      .send({ countryCode: null, region: null, city: null, workplaceTypes: [] });
    list = await auth(request(app).get('/api/learn/learner/opportunities'), learnerUser);
    expect(list.body.total).toBe(4);
  });

  // ── 828: Prerequisite gap display ───────────────────────────────────
  test('828: gaps name what is missing and what is met, never failed; unknown and closed openings 404', async () => {
    const sales = await auth(request(app).get(`/api/learn/learner/opportunities/${openings.sales}`), learnerUser);
    expect(sales.status).toBe(200);
    const byKind = (kind, code) => sales.body.gaps.find((g) => g.kind === kind && (code === undefined || g.code === code));
    expect(byKind('credential', VERIFIED_SKILL).status).toBe('met');
    expect(byKind('language', 'es').status).toBe('not_shown');
    const experience = byKind('experience', 'senior');
    expect(experience.status).toBe('not_shown');
    expect(experience.band).toBe('building');
    expect(experience.neededBand).toBe('ready');
    const guides = byKind('guides');
    expect(guides.status).toBe('not_shown');
    expect(guides.remaining).toBe(3);
    expect(guides.guides).toHaveLength(3);

    const logistics = await auth(request(app).get(`/api/learn/learner/opportunities/${openings.logistics}`), learnerUser);
    expect(logistics.status).toBe(200);
    expect(logistics.body.gaps.find((g) => g.kind === 'credential' && g.code === 'food_handler').status).toBe('not_shown');
    const logisticsGuides = logistics.body.gaps.find((g) => g.kind === 'guides');
    expect(logisticsGuides.status).toBe('not_shown');
    expect(logisticsGuides.remaining).toBe(3);

    const support = await auth(request(app).get(`/api/learn/learner/opportunities/${openings.support}`), learnerUser);
    expect(support.status).toBe(200);
    const baselineGap = support.body.gaps.find((g) => g.kind === 'credential' && g.code === BASELINE_SKILL);
    expect(baselineGap.status).toBe('self_declared');
    expect(baselineGap.required).toBe(false);

    const restaurant = await auth(request(app).get(`/api/learn/learner/opportunities/${openings.restaurant}`), learnerUser);
    expect(restaurant.status).toBe(200);
    expect(restaurant.body.gaps.find((g) => g.kind === 'guides').status).toBe('no_mapped_guides');

    const unknown = await auth(request(app).get('/api/learn/learner/opportunities/999999999'), learnerUser);
    expect(unknown.status).toBe(404);
    const closed = await auth(request(app).get(`/api/learn/learner/opportunities/${openings.closed}`), learnerUser);
    expect(closed.status).toBe(404);
    const badId = await auth(request(app).get('/api/learn/learner/opportunities/abc'), learnerUser);
    expect(badId.status).toBe(404);
  });

  // ── 829: Opportunity shortlist ──────────────────────────────────────
  test('829: shortlist is idempotent, owner-scoped, and flags a closed opening instead of dropping it', async () => {
    const added = await auth(request(app).post('/api/learn/learner/opportunity-shortlist'), learnerUser)
      .send({ opening_id: openings.logistics });
    expect(added.status).toBe(201);
    expect(added.body.shortlist.opening.id).toBe(String(openings.logistics));
    const again = await auth(request(app).post('/api/learn/learner/opportunity-shortlist'), learnerUser)
      .send({ opening_id: openings.logistics });
    expect(again.status).toBe(200);
    const bad = await auth(request(app).post('/api/learn/learner/opportunity-shortlist'), learnerUser)
      .send({ opening_id: 'nope' });
    expect(bad.status).toBe(400);
    const closedAdd = await auth(request(app).post('/api/learn/learner/opportunity-shortlist'), learnerUser)
      .send({ opening_id: openings.closed });
    expect(closedAdd.status).toBe(404);
    const unknownAdd = await auth(request(app).post('/api/learn/learner/opportunity-shortlist'), learnerUser)
      .send({ opening_id: 999999999 });
    expect(unknownAdd.status).toBe(404);
    let list = await auth(request(app).get('/api/learn/learner/opportunity-shortlist'), learnerUser);
    expect(list.status).toBe(200);
    expect(list.body.shortlist).toHaveLength(1);
    expect(list.body.shortlist[0].opening.isOpen).toBe(true);
    const strangerList = await auth(request(app).get('/api/learn/learner/opportunity-shortlist'), stranger);
    expect(strangerList.body.shortlist).toEqual([]);
    // Close the opening: the row stays, flagged closed.
    await pool.query(`UPDATE career_openings SET status = 'closed' WHERE id = $1`, [openings.logistics]);
    list = await auth(request(app).get('/api/learn/learner/opportunity-shortlist'), learnerUser);
    expect(list.body.shortlist).toHaveLength(1);
    expect(list.body.shortlist[0].opening.isOpen).toBe(false);
    await pool.query(`UPDATE career_openings SET status = 'open' WHERE id = $1`, [openings.logistics]);
    const removed = await auth(request(app).delete(`/api/learn/learner/opportunity-shortlist/${openings.logistics}`), learnerUser);
    expect(removed.status).toBe(200);
    const removedAgain = await auth(request(app).delete(`/api/learn/learner/opportunity-shortlist/${openings.logistics}`), learnerUser);
    expect(removedAgain.status).toBe(404);
  });

  // ── 830: Apply-later reminders ──────────────────────────────────────
  test('830: reminders need a future date, allow one open reminder per opening, and close explicitly', async () => {
    const past = await auth(request(app).post('/api/learn/learner/opportunity-reminders'), learnerUser)
      .send({ opening_id: openings.support, remind_at: new Date(Date.now() - 3600000).toISOString() });
    expect(past.status).toBe(400);
    const longNote = await auth(request(app).post('/api/learn/learner/opportunity-reminders'), learnerUser)
      .send({ opening_id: openings.support, remind_at: new Date(Date.now() + 86400000).toISOString(), note: 'x'.repeat(501) });
    expect(longNote.status).toBe(400);
    const closedRemind = await auth(request(app).post('/api/learn/learner/opportunity-reminders'), learnerUser)
      .send({ opening_id: openings.closed, remind_at: new Date(Date.now() + 86400000).toISOString() });
    expect(closedRemind.status).toBe(404);
    const future = new Date(Date.now() + 86400000).toISOString();
    const created = await auth(request(app).post('/api/learn/learner/opportunity-reminders'), learnerUser)
      .send({ opening_id: openings.support, remind_at: future, note: 'Apply after the mid-level guide.' });
    expect(created.status).toBe(201);
    expect(created.body.reminder.status).toBe('pending');
    expect(created.body.reminder.opening.id).toBe(String(openings.support));
    const reminderId = created.body.reminder.id;
    const dup = await auth(request(app).post('/api/learn/learner/opportunity-reminders'), learnerUser)
      .send({ opening_id: openings.support, remind_at: new Date(Date.now() + 2 * 86400000).toISOString() });
    expect(dup.status).toBe(409);
    expect(dup.body.code).toBe('reminder_exists');
    // A due reminder, seeded directly with a past remind_at and an
    // older created_at so the future check still holds.
    const { rows: [due] } = await pool.query(
      `INSERT INTO learner_opportunity_reminders (learner_id, opening_id, remind_at, created_at, updated_at)
       VALUES ($1, $2, NOW() - INTERVAL '1 hour', NOW() - INTERVAL '2 days', NOW() - INTERVAL '2 days')
       RETURNING id`,
      [learnerUser.id, openings.restaurant],
    );
    let list = await auth(request(app).get('/api/learn/learner/opportunity-reminders'), learnerUser);
    expect(list.status).toBe(200);
    expect(list.body.reminders).toHaveLength(2);
    const dueRow = list.body.reminders.find((r) => r.id === String(due.id));
    expect(dueRow.status).toBe('due');
    const done = await auth(request(app).post(`/api/learn/learner/opportunity-reminders/${reminderId}/done`), learnerUser);
    expect(done.status).toBe(200);
    expect(done.body.reminder.status).toBe('done');
    const doneAgain = await auth(request(app).post(`/api/learn/learner/opportunity-reminders/${reminderId}/done`), learnerUser);
    expect(doneAgain.status).toBe(409);
    expect(doneAgain.body.code).toBe('reminder_closed');
    const strangerDone = await auth(request(app).post(`/api/learn/learner/opportunity-reminders/${due.id}/done`), stranger);
    expect(strangerDone.status).toBe(404);
    const dismissed = await auth(request(app).post(`/api/learn/learner/opportunity-reminders/${due.id}/dismiss`), learnerUser);
    expect(dismissed.status).toBe(200);
    expect(dismissed.body.reminder.status).toBe('dismissed');
    list = await auth(request(app).get('/api/learn/learner/opportunity-reminders'), learnerUser);
    expect(list.body.reminders).toHaveLength(2);
    const strangerList = await auth(request(app).get('/api/learn/learner/opportunity-reminders'), stranger);
    expect(strangerList.body.reminders).toEqual([]);
  });

  // ── G16-B2 (826): promoted openings never enter the learner list ──
  test('G16-B2: a promoted opening is absent from the matched list while an otherwise identical non-promoted one is present', async () => {
    const suffix = crypto.randomUUID().slice(0, 8);
    const promotedId = await makeOpening(`g16b2-promoted-${suffix}`, {
      title: 'Promoted logistics role', department: 'logistics', workplace: 'onsite',
      region: 'OH', city: 'Columbus', experience: 'entry',
      promotedUntil: new Date(Date.now() + 86400000).toISOString(),
    });
    const organicId = await makeOpening(`g16b2-organic-${suffix}`, {
      title: 'Promoted logistics role', department: 'logistics', workplace: 'onsite',
      region: 'OH', city: 'Columbus', experience: 'entry',
    });
    try {
      // No stored filters: the full list must hold the organic twin
      // and never the promoted one.
      const list = await auth(request(app).get('/api/learn/learner/opportunities?page_size=50'), learnerUser);
      expect(list.status).toBe(200);
      const ids = list.body.openings.map((o) => Number(o.opening.id));
      expect(ids).toContain(organicId);
      expect(ids).not.toContain(promotedId);
    } finally {
      await pool.query(`DELETE FROM career_openings WHERE id = ANY($1::bigint[])`, [[promotedId, organicId]]);
    }
  });

  // ── G16-B13 (827): city/region matching normalizes both sides ─────
  test('G16-B13: equivalent city and region spellings match, different cities still do not', async () => {
    const suffix = crypto.randomUUID().slice(0, 8);
    const springfieldId = await makeOpening(`g16b13-springfield-${suffix}`, {
      title: 'Springfield logistics role', department: 'logistics', workplace: 'onsite',
      region: 'OH', city: 'Springfield', experience: 'entry',
    });
    const townshipId = await makeOpening(`g16b13-township-${suffix}`, {
      title: 'Springfield Township logistics role', department: 'logistics', workplace: 'onsite',
      region: 'OH', city: 'Springfield Township', experience: 'entry',
    });
    const daytonId = await makeOpening(`g16b13-dayton-${suffix}`, {
      title: 'Dayton logistics role', department: 'logistics', workplace: 'onsite',
      region: 'Ohio', city: 'Dayton', experience: 'entry',
    });
    try {
      const idsOf = (res) => res.body.openings.map((o) => Number(o.opening.id));
      // A trailing state qualifier and case do not stop the match.
      await auth(request(app).put('/api/learn/learner/opportunity-filters'), learnerUser)
        .send({ countryCode: null, region: null, city: 'springfield, oh', workplaceTypes: [] });
      let list = await auth(request(app).get('/api/learn/learner/opportunities?page_size=50'), learnerUser);
      expect(list.status).toBe(200);
      expect(idsOf(list)).toContain(springfieldId);
      expect(idsOf(list)).not.toContain(townshipId);
      expect(idsOf(list)).not.toContain(openings.logistics);
      // Trailing punctuation and extra spaces do not stop the match.
      await auth(request(app).put('/api/learn/learner/opportunity-filters'), learnerUser)
        .send({ countryCode: null, region: null, city: '  Springfield. ', workplaceTypes: [] });
      list = await auth(request(app).get('/api/learn/learner/opportunities?page_size=50'), learnerUser);
      expect(idsOf(list)).toContain(springfieldId);
      expect(idsOf(list)).not.toContain(townshipId);
      // Region normalizes the same way: a qualifier after a comma is
      // dropped on both sides, and a different region still misses.
      await auth(request(app).put('/api/learn/learner/opportunity-filters'), learnerUser)
        .send({ countryCode: null, region: 'ohio, usa', city: null, workplaceTypes: [] });
      list = await auth(request(app).get('/api/learn/learner/opportunities?page_size=50'), learnerUser);
      expect(idsOf(list)).toContain(daytonId);
      await auth(request(app).put('/api/learn/learner/opportunity-filters'), learnerUser)
        .send({ countryCode: null, region: 'Illinois', city: null, workplaceTypes: [] });
      list = await auth(request(app).get('/api/learn/learner/opportunities?page_size=50'), learnerUser);
      expect(idsOf(list)).not.toContain(daytonId);
      expect(idsOf(list)).not.toContain(springfieldId);
      // Scoring normalizes too: with the learner's stored city written
      // as "Springfield, OH", the Springfield opening reads same_city.
      await auth(request(app).put('/api/learn/learner/opportunity-filters'), learnerUser)
        .send({ countryCode: null, region: null, city: null, workplaceTypes: [] });
      await pool.query(`UPDATE users SET city = 'Springfield, OH' WHERE id = $1`, [learnerUser.id]);
      try {
        list = await auth(request(app).get('/api/learn/learner/opportunities?page_size=50'), learnerUser);
        const springfield = list.body.openings.find((o) => Number(o.opening.id) === springfieldId);
        expect(springfield).toBeTruthy();
        expect(springfield.match.reasons).toContain('same_city');
      } finally {
        await pool.query(`UPDATE users SET city = 'Columbus' WHERE id = $1`, [learnerUser.id]);
      }
    } finally {
      await pool.query(`DELETE FROM career_openings WHERE id = ANY($1::bigint[])`, [[springfieldId, townshipId, daytonId]]);
      await auth(request(app).put('/api/learn/learner/opportunity-filters'), learnerUser)
        .send({ countryCode: null, region: null, city: null, workplaceTypes: [] });
    }
  });

  // ── G16-B7 (826): score-then-page instead of the 50-newest cap ────
  test('G16-B7: an older high-match opening beyond the newest 50 appears, and the scored list pages', async () => {
    const suffix = crypto.randomUUID().slice(0, 8);
    const made = [];
    try {
      // The high-match opening is seeded FIRST, so in newest-first
      // order it sits past the old 50 cap: same city as the learner,
      // goal department, no requirements. The 50 fillers are
      // low-match (different country, non-goal department).
      const oldHigh = await makeOpening(`g16b7-old-high-${suffix}`, {
        title: 'Columbus logistics lead', department: 'logistics', workplace: 'onsite',
        region: 'OH', city: 'Columbus', experience: 'entry',
      });
      made.push(oldHigh);
      for (let i = 0; i < 50; i += 1) {
        made.push(await makeOpening(`g16b7-filler-${suffix}-${i}`, {
          title: `Toronto sales role ${i}`, department: 'sales', workplace: 'onsite',
          country: 'CA', region: 'Ontario', city: 'Toronto', experience: 'entry',
        }));
      }
      // Four pre-existing openings plus 51 new ones: 55 scored.
      const first = await auth(request(app).get('/api/learn/learner/opportunities'), learnerUser);
      expect(first.status).toBe(200);
      expect(first.body.total).toBe(55);
      expect(first.body.page).toBe(1);
      expect(first.body.pageSize).toBe(20);
      expect(first.body.pages).toBe(3);
      expect(first.body.openings).toHaveLength(20);
      // The older high-match opening scores first despite its age.
      expect(Number(first.body.openings[0].opening.id)).toBe(oldHigh);
      expect(first.body.openings[0].match.score).toBeGreaterThanOrEqual(95);
      const second = await auth(request(app).get('/api/learn/learner/opportunities?page=2'), learnerUser);
      expect(second.status).toBe(200);
      expect(second.body.page).toBe(2);
      expect(second.body.openings).toHaveLength(20);
      expect(second.body.openings.map((o) => Number(o.opening.id)))
        .not.toEqual(first.body.openings.map((o) => Number(o.opening.id)));
      const third = await auth(request(app).get('/api/learn/learner/opportunities?page=3'), learnerUser);
      expect(third.status).toBe(200);
      expect(third.body.openings).toHaveLength(15);
      // A page past the end clamps to the last page instead of
      // rendering an empty list for a non-empty result.
      const pastEnd = await auth(request(app).get('/api/learn/learner/opportunities?page=99'), learnerUser);
      expect(pastEnd.status).toBe(200);
      expect(pastEnd.body.page).toBe(3);
      expect(pastEnd.body.openings).toHaveLength(15);
      // Explicit page size follows the same 10/20/50 pattern as the
      // public listing.
      const sized = await auth(request(app).get('/api/learn/learner/opportunities?page_size=10'), learnerUser);
      expect(sized.body.pageSize).toBe(10);
      expect(sized.body.pages).toBe(6);
      expect(sized.body.openings).toHaveLength(10);
    } finally {
      await pool.query(`DELETE FROM career_openings WHERE id = ANY($1::bigint[])`, [made]);
    }
  });
});
