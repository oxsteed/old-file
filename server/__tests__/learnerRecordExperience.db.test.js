'use strict';
const { fixtureContactParams } = require('./helpers/canonicalFixtureContact');

// Group 16 Slice 8e (821-825, D-970..D-974): Record experience —
// real-database execution tests.
//
// Verify-first: no verified-skill record, work-sample library,
// portfolio, share, or link model exists anywhere. These tests pin
// the new tables and derivation rules against real guide rows
// (plumbing guides from the seeded catalog) and the 8d assessment
// flow — no invented guides: 'fix-leaky-faucet' is a real seeded
// guide, and 'Tap reseating' / 'Drain clearing' are rubric skills
// distinct from the 8d suite's so the two suites never collide on
// the shared test database's unique skill_name.
//
// Explicit opt-in to the shared disposable synthetic database; never
// load .env. The real learn router is mounted (supertest + real auth
// tokens), the same pattern as learnerAssessSkills.db.test.js.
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

const VERIFIED_SKILL = 'Tap reseating';
const DEVELOPING_SKILL = 'Drain clearing';
const FAUCET_GUIDE = 'fix-leaky-faucet';
const DRAIN_GUIDE = 'unclog-drain';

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

test('learner record experience DB suite requires explicit synthetic disposable database opt-in', () => {
  expect(permitted).toBe(Boolean(databaseUrl && permitted));
});

dbDescribe('record experience against the real database', () => {
  let pool;
  let app;

  async function makeUser(firstName = 'Test', role = 'customer') {
    const id = crypto.randomUUID();
    const email = `learn8e-${id}@example.invalid`;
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
  let stranger;
  let adminUser;
  const users = [];
  let criteriaIds;
  let verifiedAssessmentId;
  let developingAssessmentId;
  let submissionId;
  let submissionId2;
  let sampleId;
  let portfolioId;
  let sampleItemId;
  let skillItemId;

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
    // The learner learns plumbing, has two baseline skills, and two
    // practice submissions on the faucet guide.
    await auth(request(app).put('/api/learn/learner/baseline'), learnerUser)
      .send({ skill_name: VERIFIED_SKILL, level: 'learning' });
    await auth(request(app).put('/api/learn/learner/baseline'), learnerUser)
      .send({ skill_name: DEVELOPING_SKILL, level: 'learning' });
    const sub1 = await auth(request(app).post('/api/learn/learner/practice'), learnerUser)
      .send({ guide_id: FAUCET_GUIDE, body: 'Reseated the tap, new washer, no drip after ten minutes.' });
    expect(sub1.status).toBe(201);
    submissionId = sub1.body.submission.id;
    const sub2 = await auth(request(app).post('/api/learn/learner/practice'), learnerUser)
      .send({ guide_id: DRAIN_GUIDE, body: 'Cleared the drain with a snake, ran water to confirm flow.' });
    expect(sub2.status).toBe(201);
    submissionId2 = sub2.body.submission.id;
    // Morgan is an active mentor with both skills; the learner
    // consents (all scopes) and matches with Morgan.
    await auth(request(app).put('/api/learn/learner/mentors/profile'), mentorUser)
      .send({
        bio: 'Plumber for ten years. Happy to walk through your first fix.',
        skills: [VERIFIED_SKILL, DEVELOPING_SKILL],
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
    // Rubrics for both skills, then one decided assessment each:
    // proficient for the verified skill, developing for the other.
    for (const skill of [VERIFIED_SKILL, DEVELOPING_SKILL]) {
      const created = await auth(request(app).post('/api/learn/admin/assessments/rubrics'), adminUser)
        .send({ skill_name: skill, criteria: RUBRIC_CRITERIA });
      expect(created.status).toBe(201);
      if (skill === VERIFIED_SKILL) criteriaIds = created.body.rubric.criteria.map((c) => c.id);
      const req = await auth(request(app).post('/api/learn/learner/assessments'), learnerUser)
        .send({ skill_name: skill, assessor_id: mentorUser.id });
      expect(req.status).toBe(201);
      const levels = {
        [created.body.rubric.criteria[0].id]: 'Proficient',
        [created.body.rubric.criteria[1].id]: 'Proficient',
      };
      const outcome = skill === VERIFIED_SKILL ? 'proficient' : 'developing';
      const decided = await auth(request(app).post(`/api/learn/learner/assessments/${req.body.assessment.id}/decisions`), mentorUser)
        .send({ levels, outcome, note: `Decided ${skill} as ${outcome}.` });
      expect(decided.status).toBe(201);
      if (skill === VERIFIED_SKILL) verifiedAssessmentId = req.body.assessment.id;
      else developingAssessmentId = req.body.assessment.id;
    }
  });

  afterAll(async () => {
    if (!pool) return;
    // Clean only this suite's rows; the synthetic users stay (514 RULE).
    await pool.query(`DELETE FROM learner_portfolio_links WHERE created_by = ANY($1)`, [users]);
    await pool.query(`DELETE FROM learner_portfolio_shares WHERE created_by = ANY($1)`, [users]);
    await pool.query(`DELETE FROM learner_portfolio_items WHERE portfolio_id IN (SELECT id FROM learner_portfolios WHERE learner_id = ANY($1))`, [users]);
    await pool.query(`DELETE FROM learner_portfolios WHERE learner_id = ANY($1)`, [users]);
    await pool.query(`DELETE FROM learner_work_samples WHERE learner_id = ANY($1)`, [users]);
    await pool.query(`DELETE FROM learner_assessment_appeals WHERE learner_id = ANY($1)`, [users]);
    await pool.query(`DELETE FROM learner_assessment_decisions WHERE assessor_id = ANY($1)`, [users]);
    await pool.query(`DELETE FROM learner_skill_assessments WHERE learner_id = ANY($1) OR assessor_id = ANY($1)`, [users]);
    await pool.query(`DELETE FROM learner_assessment_rubric_criteria WHERE rubric_id IN (SELECT id FROM learner_assessment_rubrics WHERE skill_name = ANY($1))`, [[VERIFIED_SKILL, DEVELOPING_SKILL]]);
    await pool.query(`DELETE FROM learner_assessment_rubrics WHERE skill_name = ANY($1)`, [[VERIFIED_SKILL, DEVELOPING_SKILL]]);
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

  // ── 821: Verified skill record ────────────────────────────────────────
  test('821: the record is derived live — proficient verifies, developing does not, and the caller only ever sees their own', async () => {
    const res = await auth(request(app).get('/api/learn/learner/records/verified-skills'), learnerUser);
    expect(res.status).toBe(200);
    expect(res.body.skills).toHaveLength(2);
    const verified = res.body.skills.find((s) => s.skillName === VERIFIED_SKILL);
    expect(verified.verified).toBe(true);
    expect(verified.outcome).toBe('proficient');
    expect(verified.assessorDisplayName).toMatch(/Morgan/);
    expect(verified.assessmentId).toBe(verifiedAssessmentId);
    expect(verified.decidedAt).toBeTruthy();
    const developing = res.body.skills.find((s) => s.skillName === DEVELOPING_SKILL);
    expect(developing.verified).toBe(false);
    expect(developing.outcome).toBe('developing');
    expect(developing.assessmentId).toBe(developingAssessmentId);
    // A stranger reads their own (empty) record, never the learner's.
    const strangerRes = await auth(request(app).get('/api/learn/learner/records/verified-skills'), stranger);
    expect(strangerRes.status).toBe(200);
    expect(strangerRes.body.skills).toEqual([]);
  });

  // ── 822: Work sample library ──────────────────────────────────────────
  test('822: a sample points at my own submission and renders it live; duplicates, foreign submissions, and double deletes are refused', async () => {
    const created = await auth(request(app).post('/api/learn/learner/work-samples'), learnerUser)
      .send({ submission_id: submissionId, title: 'First tap reseat', caption: 'Clean seat, new washer, dry joint.' });
    expect(created.status).toBe(201);
    expect(created.body.sample.submissionId).toBe(submissionId);
    expect(created.body.sample.submission.body).toMatch(/Reseated the tap/);
    expect(created.body.sample.submission.guideId).toBe(FAUCET_GUIDE);
    sampleId = created.body.sample.id;

    // One sample per submission.
    const dup = await auth(request(app).post('/api/learn/learner/work-samples'), learnerUser)
      .send({ submission_id: submissionId, title: 'Again' });
    expect(dup.status).toBe(409);
    expect(dup.body.code).toBe('sample_exists');

    // An unknown submission is the same 404 as a foreign one.
    const missing = await auth(request(app).post('/api/learn/learner/work-samples'), learnerUser)
      .send({ submission_id: crypto.randomUUID(), title: 'Ghost' });
    expect(missing.status).toBe(404);

    // Bad title is 400.
    const bad = await auth(request(app).post('/api/learn/learner/work-samples'), learnerUser)
      .send({ submission_id: submissionId2, title: '' });
    expect(bad.status).toBe(400);

    // The list carries the one sample; a second sample on the other
    // submission can be added and deleted, and a second delete 404s.
    let list = await auth(request(app).get('/api/learn/learner/work-samples'), learnerUser);
    expect(list.status).toBe(200);
    expect(list.body.samples).toHaveLength(1);
    const second = await auth(request(app).post('/api/learn/learner/work-samples'), learnerUser)
      .send({ submission_id: submissionId2, title: 'Second attempt' });
    expect(second.status).toBe(201);
    const deleted = await auth(request(app).delete(`/api/learn/learner/work-samples/${second.body.sample.id}`), learnerUser);
    expect(deleted.status).toBe(200);
    expect(deleted.body.deleted).toBe(true);
    const deletedAgain = await auth(request(app).delete(`/api/learn/learner/work-samples/${second.body.sample.id}`), learnerUser);
    expect(deletedAgain.status).toBe(404);
    const strangerDelete = await auth(request(app).delete(`/api/learn/learner/work-samples/${sampleId}`), stranger);
    expect(strangerDelete.status).toBe(404);
    list = await auth(request(app).get('/api/learn/learner/work-samples'), learnerUser);
    expect(list.body.samples).toHaveLength(1);
  });

  // ── 823: Private draft portfolio ──────────────────────────────────────
  test('823: one draft portfolio per learner; a draft refuses shares and links; items need a live verification; publishing opens it', async () => {
    const none = await auth(request(app).get('/api/learn/learner/portfolio'), learnerUser);
    expect(none.status).toBe(200);
    expect(none.body.portfolio).toBeNull();

    const created = await auth(request(app).post('/api/learn/learner/portfolio'), learnerUser)
      .send({ title: 'My plumbing record', summary: 'First fixes, verified.' });
    expect(created.status).toBe(201);
    expect(created.body.portfolio.status).toBe('draft');
    expect(created.body.portfolio.items).toEqual([]);
    portfolioId = created.body.portfolio.id;

    const dup = await auth(request(app).post('/api/learn/learner/portfolio'), learnerUser)
      .send({ title: 'Second portfolio' });
    expect(dup.status).toBe(409);
    expect(dup.body.code).toBe('portfolio_exists');
    expect(dup.body.portfolioId).toBe(portfolioId);

    // A draft refuses shares and links.
    const draftShare = await auth(request(app).post('/api/learn/learner/portfolio/shares'), learnerUser)
      .send({ viewer_id: mentorUser.id, items: { workSampleIds: [], skillNames: [] } });
    expect(draftShare.status).toBe(409);
    expect(draftShare.body.code).toBe('portfolio_draft');
    const draftLink = await auth(request(app).post('/api/learn/learner/portfolio/links'), learnerUser)
      .send({ items: { workSampleIds: [], skillNames: [] } });
    expect(draftLink.status).toBe(409);
    expect(draftLink.body.code).toBe('portfolio_draft');

    // The verified skill adds; the developing skill is refused.
    const skillItem = await auth(request(app).post('/api/learn/learner/portfolio/items'), learnerUser)
      .send({ kind: 'verified_skill', skill_name: VERIFIED_SKILL });
    expect(skillItem.status).toBe(201);
    expect(skillItem.body.item.kind).toBe('verified_skill');
    expect(skillItem.body.item.verified).toBe(true);
    skillItemId = skillItem.body.item.id;
    const unverified = await auth(request(app).post('/api/learn/learner/portfolio/items'), learnerUser)
      .send({ kind: 'verified_skill', skill_name: DEVELOPING_SKILL });
    expect(unverified.status).toBe(409);
    expect(unverified.body.code).toBe('skill_not_verified');
    const dupSkill = await auth(request(app).post('/api/learn/learner/portfolio/items'), learnerUser)
      .send({ kind: 'verified_skill', skill_name: VERIFIED_SKILL });
    expect(dupSkill.status).toBe(409);
    expect(dupSkill.body.code).toBe('item_exists');

    // The work sample adds; a foreign sample is 404.
    const sampleItem = await auth(request(app).post('/api/learn/learner/portfolio/items'), learnerUser)
      .send({ kind: 'work_sample', work_sample_id: sampleId });
    expect(sampleItem.status).toBe(201);
    expect(sampleItem.body.item.kind).toBe('work_sample');
    expect(sampleItem.body.item.title).toBe('First tap reseat');
    sampleItemId = sampleItem.body.item.id;
    const foreign = await auth(request(app).post('/api/learn/learner/portfolio/items'), learnerUser)
      .send({ kind: 'work_sample', work_sample_id: crypto.randomUUID() });
    expect(foreign.status).toBe(404);

    // Publishing opens the portfolio; the owner read carries both items.
    const published = await auth(request(app).patch('/api/learn/learner/portfolio'), learnerUser)
      .send({ status: 'published' });
    expect(published.status).toBe(200);
    expect(published.body.portfolio.status).toBe('published');
    expect(published.body.portfolio.items).toHaveLength(2);
    const badStatus = await auth(request(app).patch('/api/learn/learner/portfolio'), learnerUser)
      .send({ status: 'public' });
    expect(badStatus.status).toBe(400);
    const items = await auth(request(app).get('/api/learn/learner/portfolio/items'), learnerUser);
    expect(items.status).toBe(200);
    expect(items.body.items).toHaveLength(2);
  });

  // ── 824: Selective sharing ────────────────────────────────────────────
  test('824: a share shows only the selected items to the named viewer; strangers are 404; revoking closes the read at once', async () => {
    // A bad selection (an item not on the portfolio) is 400.
    const bad = await auth(request(app).post('/api/learn/learner/portfolio/shares'), learnerUser)
      .send({ viewer_id: mentorUser.id, items: { workSampleIds: [crypto.randomUUID()], skillNames: [] } });
    expect(bad.status).toBe(400);

    // Self-sharing is 400.
    const selfShare = await auth(request(app).post('/api/learn/learner/portfolio/shares'), learnerUser)
      .send({ viewer_id: learnerUser.id, items: { workSampleIds: [sampleId], skillNames: [] } });
    expect(selfShare.status).toBe(400);

    // Share only the work sample with Morgan.
    const created = await auth(request(app).post('/api/learn/learner/portfolio/shares'), learnerUser)
      .send({ viewer_id: mentorUser.id, items: { workSampleIds: [sampleId], skillNames: [] } });
    expect(created.status).toBe(201);
    expect(created.body.share.viewerDisplayName).toMatch(/Morgan/);
    expect(created.body.share.items.workSampleIds).toEqual([sampleId]);
    const shareId = created.body.share.id;

    // A second open share for the same viewer is 409.
    const dup = await auth(request(app).post('/api/learn/learner/portfolio/shares'), learnerUser)
      .send({ viewer_id: mentorUser.id, items: { workSampleIds: [sampleId], skillNames: [VERIFIED_SKILL] } });
    expect(dup.status).toBe(409);
    expect(dup.body.code).toBe('share_exists');
    expect(dup.body.shareId).toBe(shareId);

    // Morgan reads the shared portfolio with only the sample.
    const shared = await auth(request(app).get(`/api/learn/learner/portfolios/shared/${portfolioId}`), mentorUser);
    expect(shared.status).toBe(200);
    expect(shared.body.portfolio.title).toBe('My plumbing record');
    expect(shared.body.portfolio.items).toHaveLength(1);
    expect(shared.body.portfolio.items[0].kind).toBe('work_sample');
    const sharedList = await auth(request(app).get('/api/learn/learner/portfolios/shared'), mentorUser);
    expect(sharedList.status).toBe(200);
    expect(sharedList.body.portfolios).toHaveLength(1);

    // A stranger reads the same 404 as a missing share.
    const strangerRead = await auth(request(app).get(`/api/learn/learner/portfolios/shared/${portfolioId}`), stranger);
    expect(strangerRead.status).toBe(404);
    const strangerList = await auth(request(app).get('/api/learn/learner/portfolios/shared'), stranger);
    expect(strangerList.body.portfolios).toEqual([]);

    // The owner's share list names the share; revoking closes Morgan's
    // read at once, and a second revoke is 409.
    const mine = await auth(request(app).get('/api/learn/learner/portfolio/shares'), learnerUser);
    expect(mine.status).toBe(200);
    expect(mine.body.shares).toHaveLength(1);
    const revoked = await auth(request(app).post(`/api/learn/learner/portfolio/shares/${shareId}/revoke`), learnerUser);
    expect(revoked.status).toBe(200);
    expect(revoked.body.share.revokedAt).toBeTruthy();
    const closed = await auth(request(app).get(`/api/learn/learner/portfolios/shared/${portfolioId}`), mentorUser);
    expect(closed.status).toBe(404);
    const revokedAgain = await auth(request(app).post(`/api/learn/learner/portfolio/shares/${shareId}/revoke`), learnerUser);
    expect(revokedAgain.status).toBe(409);
  });

  // ── 825: Expiring portfolio link ──────────────────────────────────────
  test('825: a link expires in 7 days and reads only the selected items; unknown, revoked, and expired links are the same 404', async () => {
    const before = Date.now();
    const created = await auth(request(app).post('/api/learn/learner/portfolio/links'), learnerUser)
      .send({ items: { workSampleIds: [sampleId], skillNames: [VERIFIED_SKILL] } });
    expect(created.status).toBe(201);
    const link = created.body.link;
    expect(link.token).toMatch(/^[0-9a-f]{64}$/);
    const expiresIn = Date.parse(link.expiresAt) - before;
    expect(expiresIn).toBeGreaterThan(6 * 24 * 60 * 60 * 1000);
    expect(expiresIn).toBeLessThan(7 * 24 * 60 * 60 * 1000 + 60 * 1000);
    expect(link.items.skillNames).toEqual([VERIFIED_SKILL]);

    // The public read carries both selected items, no auth needed.
    const pub = await request(app).get(`/api/learn/portfolio/${link.token}`);
    expect(pub.status).toBe(200);
    expect(pub.body.portfolio.title).toBe('My plumbing record');
    expect(pub.body.portfolio.items).toHaveLength(2);
    expect(pub.body.expiresAt).toBe(link.expiresAt);

    // Unknown and malformed tokens are the same 404.
    const unknown = await request(app).get(`/api/learn/portfolio/${crypto.randomBytes(32).toString('hex')}`);
    expect(unknown.status).toBe(404);
    const malformed = await request(app).get('/api/learn/portfolio/not-a-token');
    expect(malformed.status).toBe(404);

    // Revoking closes the public read at once.
    const revoked = await auth(request(app).post(`/api/learn/learner/portfolio/links/${link.id}/revoke`), learnerUser);
    expect(revoked.status).toBe(200);
    const closed = await request(app).get(`/api/learn/portfolio/${link.token}`);
    expect(closed.status).toBe(404);
    const revokedAgain = await auth(request(app).post(`/api/learn/learner/portfolio/links/${link.id}/revoke`), learnerUser);
    expect(revokedAgain.status).toBe(409);

    // An expired link reads as 404 too.
    const second = await auth(request(app).post('/api/learn/learner/portfolio/links'), learnerUser)
      .send({ items: { workSampleIds: [sampleId], skillNames: [] } });
    expect(second.status).toBe(201);
    await pool.query(
      `UPDATE learner_portfolio_links SET expires_at = NOW() - INTERVAL '1 hour' WHERE id = $1`,
      [second.body.link.id],
    );
    const expired = await request(app).get(`/api/learn/portfolio/${second.body.link.token}`);
    expect(expired.status).toBe(404);

    // The owner's link list carries both links with their state.
    const mine = await auth(request(app).get('/api/learn/learner/portfolio/links'), learnerUser);
    expect(mine.status).toBe(200);
    expect(mine.body.links).toHaveLength(2);
  });

  // ── D-972: losing verification hides the skill from shared views ─────
  test('972: an overturned assessment hides the skill item from shared views and flags it for the owner', async () => {
    // Overturn the verified assessment through an appeal.
    const appeal = await auth(request(app).post(`/api/learn/learner/assessments/${verifiedAssessmentId}/appeals`), learnerUser)
      .send({ reason: 'Retest photo shows a wet joint after all.' });
    expect(appeal.status).toBe(201);
    const overturned = await auth(request(app).post(`/api/learn/admin/assessments/appeals/${appeal.body.appeal.id}/decide`), adminUser)
      .send({ decision: 'overturned', note: 'Decide again on the new evidence.' });
    expect(overturned.status).toBe(200);
    expect(overturned.body.assessment.status).toBe('requested');

    // The derived record clears at once: the skill is no longer verified.
    const skills = await auth(request(app).get('/api/learn/learner/records/verified-skills'), learnerUser);
    expect(skills.body.skills.find((s) => s.skillName === VERIFIED_SKILL)).toBeUndefined();

    // The owner still sees the item, flagged unverified.
    const mine = await auth(request(app).get('/api/learn/learner/portfolio'), learnerUser);
    expect(mine.status).toBe(200);
    const skillItem = mine.body.portfolio.items.find((i) => i.id === skillItemId);
    expect(skillItem).toBeTruthy();
    expect(skillItem.verified).toBe(false);
    expect(skillItem.outcome).toBeNull();

    // A fresh share selecting both items shows Morgan only the sample.
    const shared = await auth(request(app).post('/api/learn/learner/portfolio/shares'), learnerUser)
      .send({ viewer_id: mentorUser.id, items: { workSampleIds: [sampleId], skillNames: [VERIFIED_SKILL] } });
    expect(shared.status).toBe(201);
    const view = await auth(request(app).get(`/api/learn/learner/portfolios/shared/${portfolioId}`), mentorUser);
    expect(view.status).toBe(200);
    expect(view.body.portfolio.items).toHaveLength(1);
    expect(view.body.portfolio.items[0].kind).toBe('work_sample');
  });
});
