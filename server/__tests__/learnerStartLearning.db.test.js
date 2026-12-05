'use strict';

// Group 16 Slice 8a (801-805, D-883..D-887): Start learning — real-database
// execution tests.
//
// Verify-first: the Learn domain already has a guide catalog
// (learn_guides, 117 published guides), per-guide completions
// (user_guide_completions), workforce programs (learn_programs +
// learn_enrollments), and a skills vocabulary (skills_lookup). What does
// not exist: a learning-goal model, a skill baseline, lesson
// prerequisites, or guide content in any language but English. These
// tests pin the new tables and the derivation rules against real guide
// rows (plumbing guides from the seeded catalog) — no invented guides.
//
// Explicit opt-in to the shared disposable synthetic database; never
// load .env. The real learn router is mounted (supertest + real auth
// tokens), the same pattern as learnPrograms.db.test.js; the admin
// prerequisite handlers are also mounted directly with a stubbed admin
// user, the learnGuidesCatalog.test.js pattern, because the router-level
// requireAdmin/requirePermission gate needs a real permission grant.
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

// Real seeded plumbing guides (migration 627). fix-leaky-faucet teaches
// Shutoff valve operation / Basic disassembly / Washer replacement;
// unclog-drain teaches Drain snake use / P-trap removal / Slip-joint
// fittings; fix-running-toilet is the Medium guide the prerequisite
// tests gate on.
const FAUCET = 'fix-leaky-faucet';
const DRAIN = 'unclog-drain';
const TOILET = 'fix-running-toilet';
const FAUCET_SKILLS = ['Shutoff valve operation', 'Basic disassembly', 'Washer replacement'];

test('learner start learning DB suite requires explicit synthetic disposable database opt-in', () => {
  expect(permitted).toBe(Boolean(databaseUrl && permitted));
});

dbDescribe('start learning against the real database', () => {
  let pool;
  let app;
  let adminApp;

  async function makeUser(role = 'customer') {
    const id = crypto.randomUUID();
    const email = `learn8a-${id}@example.invalid`;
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
    const learnerCtrl = require('../controllers/learnerController');
    app = express();
    app.use(express.json());
    app.use('/api/learn', require('../routes/learn'));
    app.use(require('../middleware/errorHandler').errorHandler);
    // Admin prerequisite handlers mounted directly with a stubbed admin
    // user (learnGuidesCatalog.test.js pattern); the router-level gate is
    // pinned separately by the non-admin 403 test below.
    adminApp = express();
    adminApp.use(express.json());
    adminApp.use((req, _res, next) => { req.user = { id: 'admin-1', role: 'admin' }; next(); });
    adminApp.get('/api/admin/learn/guides/:id/prerequisites', learnerCtrl.listGuidePrerequisites);
    adminApp.post('/api/admin/learn/guides/:id/prerequisites', learnerCtrl.addGuidePrerequisite);
    adminApp.delete('/api/admin/learn/guides/:id/prerequisites/:prerequisiteId', learnerCtrl.deleteGuidePrerequisite);
    adminApp.use(require('../middleware/errorHandler').errorHandler);
    owner = await makeUser('customer');
    stranger = await makeUser('customer');
  });

  afterAll(async () => {
    if (!pool) return;
    // Clean only this suite's rows; the synthetic users stay (514 RULE).
    await pool.query(`DELETE FROM user_guide_completions WHERE user_id IN ($1, $2)`, [owner.id, stranger.id]);
    await pool.query(`DELETE FROM learner_skill_baseline WHERE user_id IN ($1, $2)`, [owner.id, stranger.id]);
    await pool.query(`DELETE FROM learner_goals WHERE user_id IN ($1, $2)`, [owner.id, stranger.id]);
    await pool.query(
      `DELETE FROM learn_guide_prerequisites WHERE guide_id IN ($1, $2, $3)`,
      [FAUCET, DRAIN, TOILET],
    );
    await pool.end();
  });

  // ── 801: Goal selector ──────────────────────────────────────────────
  test('801: category goal creates the path, re-pick is idempotent, select/archive work', async () => {
    const created = await auth(request(app).post('/api/learn/learner/goals'), owner)
      .send({ kind: 'category', category: 'plumbing' });
    expect(created.status).toBe(201);
    expect(created.body.goal.kind).toBe('category');
    expect(created.body.goal.category).toBe('plumbing');
    expect(created.body.goal.isCurrent).toBe(true);
    const goalId = created.body.goal.id;

    const again = await auth(request(app).post('/api/learn/learner/goals'), owner)
      .send({ kind: 'category', category: 'plumbing' });
    expect(again.status).toBe(200);
    expect(again.body.alreadyExists).toBe(true);
    expect(again.body.goal.id).toBe(goalId);

    const bad = await auth(request(app).post('/api/learn/learner/goals'), owner)
      .send({ kind: 'category', category: 'not-a-category' });
    expect(bad.status).toBe(400);
    const badProgram = await auth(request(app).post('/api/learn/learner/goals'), owner)
      .send({ kind: 'program', program_slug: 'no-such-program' });
    expect(badProgram.status).toBe(404);
    const badKind = await auth(request(app).post('/api/learn/learner/goals'), owner)
      .send({ kind: 'skill', skill_name: 'Drywall Repair' });
    expect(badKind.status).toBe(400);

    // A program goal becomes current; the category goal stays listed.
    const program = await auth(request(app).post('/api/learn/learner/goals'), owner)
      .send({ kind: 'program', program_slug: 'helper-foundations' });
    expect(program.status).toBe(201);
    expect(program.body.goal.kind).toBe('program');
    expect(program.body.goal.programSlug).toBe('helper-foundations');
    expect(program.body.goal.category).toBe('helper');

    const listed = await auth(request(app).get('/api/learn/learner/goals'), owner);
    expect(listed.status).toBe(200);
    expect(listed.body.goals).toHaveLength(2);
    expect(listed.body.goals.find((g) => g.id === goalId).isCurrent).toBe(false);
    expect(listed.body.goals.find((g) => g.id === program.body.goal.id).isCurrent).toBe(true);

    // A stranger's goal id is the same 404 as a missing one.
    const strangerSelect = await auth(request(app).post(`/api/learn/learner/goals/${goalId}/select`), stranger);
    expect(strangerSelect.status).toBe(404);
    const selected = await auth(request(app).post(`/api/learn/learner/goals/${goalId}/select`), owner);
    expect(selected.status).toBe(200);
    expect(selected.body.goal.isCurrent).toBe(true);

    const archived = await auth(request(app).post(`/api/learn/learner/goals/${goalId}/archive`), owner);
    expect(archived.status).toBe(200);
    expect(archived.body.goal.status).toBe('archived');
    const relisted = await auth(request(app).get('/api/learn/learner/goals'), owner);
    expect(relisted.body.goals.map((g) => g.id)).not.toContain(goalId);
    const reselect = await auth(request(app).post(`/api/learn/learner/goals/${goalId}/select`), owner);
    expect(reselect.status).toBe(404);
  });

  // ── 802: Personalized path ──────────────────────────────────────────
  test('802: path derives from the goal, ordered Easy before Medium, with progress', async () => {
    await auth(request(app).post('/api/learn/learner/goals'), owner)
      .send({ kind: 'category', category: 'plumbing' });
    const state = await auth(request(app).get('/api/learn/learner/state'), owner);
    expect(state.status).toBe(200);
    expect(state.body.goal.category).toBe('plumbing');
    expect(state.body.categories).toContain('plumbing');
    expect(state.body.programs.map((p) => p.slug)).toEqual(
      expect.arrayContaining(['helper-foundations']),
    );
    const { path } = state.body;
    expect(path.total).toBeGreaterThan(0);
    expect(path.items.every((i) => i.category === 'plumbing')).toBe(true);
    // Ordered by difficulty, then minutes, then title.
    const rank = { Easy: 0, Medium: 1, Hard: 2 };
    const keys = path.items.map((i) => [rank[i.difficulty], i.minutes ?? 1e9, i.title]);
    const sorted = [...keys].sort((a, b) => a[0] - b[0] || a[1] - b[1] || (a[2] < b[2] ? -1 : 1));
    expect(keys).toEqual(sorted);
    expect(path.completed).toBe(0);
    expect(path.items.find((i) => i.guideId === FAUCET).state).toBe('ready');
  });

  // ── 803: Skill baseline checklist ───────────────────────────────────
  test('803: baseline marks guides known only when every taught skill is known', async () => {
    const vocab = await auth(request(app).get('/api/learn/learner/skills'), owner);
    expect(vocab.status).toBe(200);
    expect(vocab.body.skills.map((s) => s.name)).toContain('Shutoff valve operation');

    // One skill known: the faucet guide is not known yet.
    await auth(request(app).put('/api/learn/learner/baseline'), owner)
      .send({ skill_name: 'Shutoff valve operation', level: 'know' });
    let state = await auth(request(app).get('/api/learn/learner/state'), owner);
    expect(state.body.path.items.find((i) => i.guideId === FAUCET).state).toBe('ready');
    expect(state.body.path.items.find((i) => i.guideId === FAUCET).knownSkills)
      .toEqual(['Shutoff valve operation']);

    // All three faucet skills known: the guide reads known.
    for (const skill of FAUCET_SKILLS.slice(1)) {
      const res = await auth(request(app).put('/api/learn/learner/baseline'), owner)
        .send({ skill_name: skill, level: 'know' });
      expect(res.status).toBe(200);
    }
    state = await auth(request(app).get('/api/learn/learner/state'), owner);
    const faucet = state.body.path.items.find((i) => i.guideId === FAUCET);
    expect(faucet.state).toBe('known');
    expect(faucet.newSkills).toEqual([]);
    expect(state.body.path.known).toBeGreaterThanOrEqual(1);

    // A 'learning' level does not make a guide known.
    const learning = await auth(request(app).put('/api/learn/learner/baseline'), owner)
      .send({ skill_name: 'Drain snake use', level: 'learning' });
    expect(learning.status).toBe(200);
    state = await auth(request(app).get('/api/learn/learner/state'), owner);
    const drain = state.body.path.items.find((i) => i.guideId === DRAIN);
    expect(drain.state).toBe('ready');
    expect(drain.learningSkills).toEqual(['Drain snake use']);

    // A name no guide teaches is recorded honestly and matches nothing.
    const unknown = await auth(request(app).put('/api/learn/learner/baseline'), owner)
      .send({ skill_name: 'Underwater basket weaving', level: 'know' });
    expect(unknown.status).toBe(200);
    const baseline = await auth(request(app).get('/api/learn/learner/baseline'), owner);
    expect(baseline.body.baseline.map((b) => b.skillName))
      .toContain('Underwater basket weaving');

    const badLevel = await auth(request(app).put('/api/learn/learner/baseline'), owner)
      .send({ skill_name: 'Shutoff valve operation', level: 'expert' });
    expect(badLevel.status).toBe(400);

    // Delete clears back to unset; a second delete is 404.
    const deleted = await auth(
      request(app).delete(`/api/learn/learner/baseline/${encodeURIComponent('Underwater basket weaving')}`),
      owner,
    );
    expect(deleted.status).toBe(200);
    const deletedAgain = await auth(
      request(app).delete(`/api/learn/learner/baseline/${encodeURIComponent('Underwater basket weaving')}`),
      owner,
    );
    expect(deletedAgain.status).toBe(404);
  });

  // ── 804: Lesson prerequisites ───────────────────────────────────────
  test('804: prerequisite gates completion, cycle refused, path reads locked', async () => {
    // Admin: toilet requires faucet. Duplicate is an idempotent 200.
    const added = await request(adminApp)
      .post(`/api/admin/learn/guides/${TOILET}/prerequisites`)
      .send({ prerequisite_guide_id: FAUCET });
    expect(added.status).toBe(201);
    const dup = await request(adminApp)
      .post(`/api/admin/learn/guides/${TOILET}/prerequisites`)
      .send({ prerequisite_guide_id: FAUCET });
    expect(dup.status).toBe(200);
    expect(dup.body.alreadyExists).toBe(true);

    // The reverse edge would close a cycle.
    const cycle = await request(adminApp)
      .post(`/api/admin/learn/guides/${FAUCET}/prerequisites`)
      .send({ prerequisite_guide_id: TOILET });
    expect(cycle.status).toBe(409);
    expect(cycle.body.code).toBe('prerequisite_cycle');

    const self = await request(adminApp)
      .post(`/api/admin/learn/guides/${TOILET}/prerequisites`)
      .send({ prerequisite_guide_id: TOILET });
    expect(self.status).toBe(400);
    const unknown = await request(adminApp)
      .post(`/api/admin/learn/guides/${TOILET}/prerequisites`)
      .send({ prerequisite_guide_id: 'no-such-guide' });
    expect(unknown.status).toBe(400);
    const unknownGuide = await request(adminApp)
      .post('/api/admin/learn/guides/no-such-guide/prerequisites')
      .send({ prerequisite_guide_id: FAUCET });
    expect(unknownGuide.status).toBe(404);

    // The router-level admin gate refuses a non-admin.
    const gated = await auth(
      request(app).post(`/api/learn/admin/guides/${TOILET}/prerequisites`),
      owner,
    ).send({ prerequisite_guide_id: FAUCET });
    expect(gated.status).toBe(403);

    // Learner: the toilet is locked until the faucet is complete.
    let state = await auth(request(app).get('/api/learn/learner/state'), owner);
    const toilet = state.body.path.items.find((i) => i.guideId === TOILET);
    expect(toilet.state).toBe('locked');
    expect(toilet.unmetPrerequisites.map((p) => p.id)).toEqual([FAUCET]);

    const blocked = await auth(request(app).post('/api/learn/completions'), owner)
      .send({ guide_id: TOILET, difficulty: 'Medium' });
    expect(blocked.status).toBe(409);
    expect(blocked.body.code).toBe('prerequisites_unmet');
    expect(blocked.body.unmetPrerequisites.map((p) => p.id)).toEqual([FAUCET]);

    const detail = await auth(request(app).get(`/api/learn/learner/guides/${TOILET}`), owner);
    expect(detail.status).toBe(200);
    expect(detail.body.unmetPrerequisites.map((p) => p.id)).toEqual([FAUCET]);
    expect(detail.body.prerequisites).toHaveLength(1);

    // Complete the prerequisite, then the toilet completes.
    const faucetDone = await auth(request(app).post('/api/learn/completions'), owner)
      .send({ guide_id: FAUCET, difficulty: 'Easy' });
    expect(faucetDone.status).toBe(200);
    const toiletDone = await auth(request(app).post('/api/learn/completions'), owner)
      .send({ guide_id: TOILET, difficulty: 'Medium' });
    expect(toiletDone.status).toBe(200);
    expect(toiletDone.body.already_completed).toBe(false);
    const toiletAgain = await auth(request(app).post('/api/learn/completions'), owner)
      .send({ guide_id: TOILET, difficulty: 'Medium' });
    expect(toiletAgain.status).toBe(200);
    expect(toiletAgain.body.already_completed).toBe(true);

    state = await auth(request(app).get('/api/learn/learner/state'), owner);
    expect(state.body.path.items.find((i) => i.guideId === TOILET).state).toBe('completed');

    // Admin list + delete round-trip.
    const listed = await request(adminApp)
      .get(`/api/admin/learn/guides/${TOILET}/prerequisites`);
    expect(listed.status).toBe(200);
    expect(listed.body.prerequisites.map((p) => p.id)).toEqual([FAUCET]);
    const removed = await request(adminApp)
      .delete(`/api/admin/learn/guides/${TOILET}/prerequisites/${FAUCET}`);
    expect(removed.status).toBe(200);
    const removedAgain = await request(adminApp)
      .delete(`/api/admin/learn/guides/${TOILET}/prerequisites/${FAUCET}`);
    expect(removedAgain.status).toBe(404);
  });

  // ── 805: Preferred language content ──────────────────────────────────
  test('805: guide content reports English-only honestly against the stored preference', async () => {
    // Default preference is English: the content language matches.
    let state = await auth(request(app).get('/api/learn/learner/state'), owner);
    expect(state.body.language).toEqual({
      preferredLanguage: 'en',
      languages: ['en'],
      contentLanguage: 'en',
      translationAvailable: true,
    });
    // A Spanish preference is stored on the user; the content stays
    // English and the read says no translation exists.
    await pool.query(`UPDATE users SET preferred_language = 'es' WHERE id = $1`, [owner.id]);
    state = await auth(request(app).get('/api/learn/learner/state'), owner);
    expect(state.body.language).toEqual({
      preferredLanguage: 'es',
      languages: ['es'],
      contentLanguage: 'en',
      translationAvailable: false,
    });
    const detail = await auth(request(app).get(`/api/learn/learner/guides/${FAUCET}`), owner);
    expect(detail.body.language).toEqual({
      preferredLanguage: 'es',
      contentLanguage: 'en',
      translationAvailable: false,
      availableLocales: ['en'],
    });
    await pool.query(`UPDATE users SET preferred_language = 'en' WHERE id = $1`, [owner.id]);
  });

  // ── Scope: a learner sees only their own learning state ─────────────
  test('scope: a stranger sees none of the owner goal, baseline, or path', async () => {
    const state = await auth(request(app).get('/api/learn/learner/state'), stranger);
    expect(state.status).toBe(200);
    expect(state.body.goal).toBeNull();
    expect(state.body.path.total).toBe(0);
    expect(state.body.baseline).toEqual([]);
    const unauth = await request(app).get('/api/learn/learner/state');
    expect(unauth.status).toBe(401);
  });
});
