'use strict';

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

  async function makeUser(firstName = 'Test') {
    const id = crypto.randomUUID();
    const email = `learn8c-${id}@example.invalid`;
    await pool.query(
      `INSERT INTO users (id, email, password_hash, first_name, last_name, role, email_verified, is_active, totp_enabled)
       VALUES ($1, $2, 'x', $3, 'Fixture', 'customer', TRUE, TRUE, TRUE)`,
      [id, email, firstName],
    );
    return { id, email };
  }

  const tokenFor = (user) => require('../middleware/auth').generateTokens(user).accessToken;
  const auth = (call, user) => call.set('Authorization', `Bearer ${tokenFor(user)}`);

  let learnerUser;
  let mentorUser;
  let stranger;
  const users = [];

  beforeAll(async () => {
    pool = require('../db');
    app = express();
    app.use(express.json());
    app.use('/api/learn', require('../routes/learn'));
    app.use(require('../middleware/errorHandler').errorHandler);
    learnerUser = await makeUser('Learner');
    mentorUser = await makeUser('Morgan');
    stranger = await makeUser('Stranger');
    users.push(learnerUser.id, mentorUser.id, stranger.id);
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
});
