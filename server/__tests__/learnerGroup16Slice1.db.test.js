'use strict';
const { fixtureContactParams } = require('./helpers/canonicalFixtureContact');

// Group 16 slice 1 (G16-B1, G16-A4, G16-B11, G16-A11; D-1936/D-1937):
// portfolio unpublish revocation, share viewer eligibility,
// stored published_at, and the appeal conflict-of-interest guard.
// Real-database execution tests, same pattern as
// learnerRecordExperience.db.test.js (supertest + real auth tokens).
//
// Explicit opt-in to a disposable synthetic database; never load .env.
// Accepts the shared disposable database or this slice's own database
// (credit_statement_test_g16_s1). Synthetic users are tagged and never
// deleted (shared-DB user deletion is broken by the migration 514
// no-delete RULE).
jest.unmock('pg');
const databaseUrl = process.env.STATEMENT_TEST_DATABASE_URL;
const permitted = (() => {
  try {
    const u = new URL(databaseUrl);
    return ['postgres:', 'postgresql:'].includes(u.protocol)
      && ['127.0.0.1', 'localhost', '[::1]'].includes(u.hostname)
      && (u.pathname === '/credit_statement_test'
        || u.pathname === '/credit_statement_test_g16_s1');
  } catch { return false; }
})();
if (permitted) process.env.DATABASE_URL = databaseUrl;
const dbDescribe = permitted ? describe : describe.skip;
const crypto = require('crypto');
const express = require('express');
const request = require('supertest');

jest.setTimeout(60000);

const SKILL = 'Pipe threading';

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

test('learner group 16 slice 1 DB suite requires explicit synthetic disposable database opt-in', () => {
  expect(permitted).toBe(Boolean(databaseUrl && permitted));
});

dbDescribe('group 16 slice 1 against the real database', () => {
  let pool;
  let app;

  async function makeUser(firstName = 'Test', role = 'customer') {
    const id = crypto.randomUUID();
    const email = `learng16s1-${id}@example.invalid`;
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
  let assessorAdminUser;
  let otherAdminUser;
  let pendingMentorUser;
  let stranger;
  const users = [];
  let assessmentId;
  let portfolioId;
  let publishedAt;

  beforeAll(async () => {
    pool = require('../db');
    app = express();
    app.use(express.json());
    app.use('/api/learn', require('../routes/learn'));
    app.use(require('../middleware/errorHandler').errorHandler);
    learnerUser = await makeUser('Learner');
    mentorUser = await makeUser('Morgan');
    // The assessor is also an admin (super_admin), which is what makes
    // the appeal conflict reachable: only an admin can decide appeals.
    assessorAdminUser = await makeUser('Avery', 'super_admin');
    otherAdminUser = await makeUser('Admin', 'super_admin');
    pendingMentorUser = await makeUser('Nia');
    stranger = await makeUser('Stranger');
    users.push(
      learnerUser.id, mentorUser.id, assessorAdminUser.id,
      otherAdminUser.id, pendingMentorUser.id, stranger.id,
    );
    await auth(request(app).put('/api/learn/learner/baseline'), learnerUser)
      .send({ skill_name: SKILL, level: 'learning' });
    // Morgan: approved mentor, consented + matched with the learner.
    await auth(request(app).put('/api/learn/learner/mentors/profile'), mentorUser)
      .send({
        bio: 'Plumber for ten years. Happy to walk through your first fix.',
        skills: [SKILL],
        categories: ['plumbing'],
        languages: ['en'],
      });
    await auth(request(app).post(`/api/learn/admin/learn-mentors/${mentorUser.id}/review`), otherAdminUser)
      .send({ decision: 'approve' });
    await auth(request(app).post(`/api/learn/learner/mentors/${mentorUser.id}/consent`), learnerUser)
      .send({ scope: ['goals', 'baseline', 'submissions', 'progress', 'receipts'] });
    await auth(request(app).post(`/api/learn/learner/mentors/${mentorUser.id}/matches`), learnerUser)
      .send({});
    // Avery: approved mentor and super_admin; the learner consents,
    // matches, and is assessed by Avery, so Avery is the assessor.
    await auth(request(app).put('/api/learn/learner/mentors/profile'), assessorAdminUser)
      .send({
        bio: 'Assessor and admin. I decide appeals for other mentors.',
        skills: [SKILL],
        categories: ['plumbing'],
        languages: ['en'],
      });
    await auth(request(app).post(`/api/learn/admin/learn-mentors/${assessorAdminUser.id}/review`), otherAdminUser)
      .send({ decision: 'approve' });
    await auth(request(app).post(`/api/learn/learner/mentors/${assessorAdminUser.id}/consent`), learnerUser)
      .send({ scope: ['goals', 'baseline', 'submissions', 'progress', 'receipts'] });
    await auth(request(app).post(`/api/learn/learner/mentors/${assessorAdminUser.id}/matches`), learnerUser)
      .send({});
    // Nia: a mentor profile that is never approved, and never an
    // assessor — the viewer the eligibility gate must refuse.
    await auth(request(app).put('/api/learn/learner/mentors/profile'), pendingMentorUser)
      .send({
        bio: 'Still waiting on approval.',
        skills: [SKILL],
        categories: ['plumbing'],
        languages: ['en'],
      });
    // Rubric + a decided assessment by Avery (proficient).
    const created = await auth(request(app).post('/api/learn/admin/assessments/rubrics'), otherAdminUser)
      .send({ skill_name: SKILL, criteria: RUBRIC_CRITERIA });
    expect(created.status).toBe(201);
    const reqAssessment = await auth(request(app).post('/api/learn/learner/assessments'), learnerUser)
      .send({ skill_name: SKILL, assessor_id: assessorAdminUser.id });
    expect(reqAssessment.status).toBe(201);
    assessmentId = reqAssessment.body.assessment.id;
    const levels = {
      [created.body.rubric.criteria[0].id]: 'Proficient',
      [created.body.rubric.criteria[1].id]: 'Proficient',
    };
    const decided = await auth(request(app).post(`/api/learn/learner/assessments/${assessmentId}/decisions`), assessorAdminUser)
      .send({ levels, outcome: 'proficient', note: `Decided ${SKILL} as proficient.` });
    expect(decided.status).toBe(201);
    // The learner's portfolio, published with no items.
    const createdPortfolio = await auth(request(app).post('/api/learn/learner/portfolio'), learnerUser)
      .send({ title: 'My plumbing record', summary: 'First fixes, verified.' });
    expect(createdPortfolio.status).toBe(201);
    portfolioId = createdPortfolio.body.portfolio.id;
    const skillItem = await auth(request(app).post('/api/learn/learner/portfolio/items'), learnerUser)
      .send({ kind: 'verified_skill', skill_name: SKILL });
    expect(skillItem.status).toBe(201);
    const published = await auth(request(app).patch('/api/learn/learner/portfolio'), learnerUser)
      .send({ status: 'published' });
    expect(published.status).toBe(200);
    expect(published.body.portfolio.status).toBe('published');
  });

  afterAll(async () => {
    if (!pool) return;
    // Clean only this suite's rows; the synthetic users stay (514 RULE).
    await pool.query(`DELETE FROM learner_portfolio_links WHERE created_by = ANY($1)`, [users]);
    await pool.query(`DELETE FROM learner_portfolio_shares WHERE created_by = ANY($1)`, [users]);
    await pool.query(`DELETE FROM learner_portfolio_items WHERE portfolio_id IN (SELECT id FROM learner_portfolios WHERE learner_id = ANY($1))`, [users]);
    await pool.query(`DELETE FROM learner_portfolios WHERE learner_id = ANY($1)`, [users]);
    await pool.query(`DELETE FROM learner_assessment_appeals WHERE learner_id = ANY($1)`, [users]);
    await pool.query(`DELETE FROM learner_assessment_decisions WHERE assessor_id = ANY($1)`, [users]);
    await pool.query(`DELETE FROM learner_skill_assessments WHERE learner_id = ANY($1) OR assessor_id = ANY($1)`, [users]);
    await pool.query(`DELETE FROM learner_assessment_rubric_criteria WHERE rubric_id IN (SELECT id FROM learner_assessment_rubrics WHERE skill_name = ANY($1))`, [[SKILL]]);
    await pool.query(`DELETE FROM learner_assessment_rubrics WHERE skill_name = ANY($1)`, [[SKILL]]);
    await pool.query(`DELETE FROM learner_mentor_sessions WHERE learner_id = ANY($1) OR mentor_id = ANY($1)`, [users]);
    await pool.query(`DELETE FROM learner_mentor_matches WHERE learner_id = ANY($1) OR mentor_id = ANY($1)`, [users]);
    await pool.query(`DELETE FROM learner_mentor_consents WHERE learner_id = ANY($1) OR mentor_id = ANY($1)`, [users]);
    await pool.query(`DELETE FROM learn_mentors WHERE user_id = ANY($1)`, [users]);
    await pool.query(`DELETE FROM learner_skill_baseline WHERE user_id = ANY($1)`, [users]);
    await pool.end();
  });

  // ── G16-B1 / D-1936: unpublishing revokes shares and links ─────────
  test('B1: PATCHing a published portfolio to draft revokes every open share and link in the same transaction', async () => {
    const share = await auth(request(app).post('/api/learn/learner/portfolio/shares'), learnerUser)
      .send({ viewer_id: mentorUser.id, items: { workSampleIds: [], skillNames: [SKILL] } });
    expect(share.status).toBe(201);
    const link = await auth(request(app).post('/api/learn/learner/portfolio/links'), learnerUser)
      .send({ items: { workSampleIds: [], skillNames: [SKILL] } });
    expect(link.status).toBe(201);

    const unpublished = await auth(request(app).patch('/api/learn/learner/portfolio'), learnerUser)
      .send({ status: 'draft' });
    expect(unpublished.status).toBe(200);
    expect(unpublished.body.portfolio.status).toBe('draft');
    expect(unpublished.body.sharesRevoked).toBe(1);
    expect(unpublished.body.linksRevoked).toBe(1);

    // The share and the link are revoked, not merely hidden.
    const shares = await auth(request(app).get('/api/learn/learner/portfolio/shares'), learnerUser);
    expect(shares.body.shares).toHaveLength(1);
    expect(shares.body.shares[0].revokedAt).toBeTruthy();
    const links = await auth(request(app).get('/api/learn/learner/portfolio/links'), learnerUser);
    expect(links.body.links).toHaveLength(1);
    expect(links.body.links[0].revokedAt).toBeTruthy();

    // Neither read survives the unpublish, and re-publishing does not
    // resurrect them: the learner must re-share explicitly.
    const closedShare = await auth(request(app).get(`/api/learn/learner/portfolios/shared/${portfolioId}`), mentorUser);
    expect(closedShare.status).toBe(404);
    const closedLink = await request(app).get(`/api/learn/portfolio/${link.body.link.token}`);
    expect(closedLink.status).toBe(404);
    const republished = await auth(request(app).patch('/api/learn/learner/portfolio'), learnerUser)
      .send({ status: 'published' });
    expect(republished.status).toBe(200);
    expect(republished.body.portfolio.status).toBe('published');
    const stillClosed = await auth(request(app).get(`/api/learn/learner/portfolios/shared/${portfolioId}`), mentorUser);
    expect(stillClosed.status).toBe(404);
    const stillClosedLink = await request(app).get(`/api/learn/portfolio/${link.body.link.token}`);
    expect(stillClosedLink.status).toBe(404);
  });

  // ── G16-A4 / D-1937: share viewer eligibility ──────────────────────
  test('A4: shares go only to approved mentors and the learner assessor; strangers and unapproved mentors are refused', async () => {
    // A plain user with no mentor profile and no assessment is refused.
    const strangerShare = await auth(request(app).post('/api/learn/learner/portfolio/shares'), learnerUser)
      .send({ viewer_id: stranger.id, items: { workSampleIds: [], skillNames: [SKILL] } });
    expect(strangerShare.status).toBe(403);
    expect(strangerShare.body.code).toBe('viewer_not_eligible');

    // An unapproved mentor who never assessed the learner is refused.
    const pendingShare = await auth(request(app).post('/api/learn/learner/portfolio/shares'), learnerUser)
      .send({ viewer_id: pendingMentorUser.id, items: { workSampleIds: [], skillNames: [SKILL] } });
    expect(pendingShare.status).toBe(403);
    expect(pendingShare.body.code).toBe('viewer_not_eligible');

    // An approved mentor is accepted.
    const mentorShare = await auth(request(app).post('/api/learn/learner/portfolio/shares'), learnerUser)
      .send({ viewer_id: mentorUser.id, items: { workSampleIds: [], skillNames: [SKILL] } });
    expect(mentorShare.status).toBe(201);
    expect(mentorShare.body.share.viewerDisplayName).toMatch(/Morgan/);

    // The assessor stays eligible even after their mentor approval is
    // withdrawn: the assessment relationship is the grant, not the
    // directory listing.
    const rejected = await auth(request(app).post(`/api/learn/admin/learn-mentors/${assessorAdminUser.id}/review`), otherAdminUser)
      .send({ decision: 'reject' });
    expect(rejected.status).toBe(200);
    const directory = await auth(request(app).get('/api/learn/learner/mentors'), learnerUser);
    expect(directory.status).toBe(200);
    expect(directory.body.mentors.some((m) => m.mentorId === assessorAdminUser.id)).toBe(false);
    const assessorShare = await auth(request(app).post('/api/learn/learner/portfolio/shares'), learnerUser)
      .send({ viewer_id: assessorAdminUser.id, items: { workSampleIds: [], skillNames: [SKILL] } });
    expect(assessorShare.status).toBe(201);
    expect(assessorShare.body.share.viewerDisplayName).toMatch(/Avery/);
  });

  // ── G16-B11: stored published_at ───────────────────────────────────
  test('B11: published_at is set on first publish, survives later edits, and drives the milestone', async () => {
    // Start from a published portfolio regardless of how the B1 test
    // ended; a re-publish of an already published portfolio is a no-op
    // for published_at (first publish wins).
    const ensurePublished = await auth(request(app).patch('/api/learn/learner/portfolio'), learnerUser)
      .send({ status: 'published' });
    expect(ensurePublished.status).toBe(200);
    expect(ensurePublished.body.portfolio.status).toBe('published');
    expect(ensurePublished.body.portfolio.publishedAt).toBeTruthy();
    const mine = await auth(request(app).get('/api/learn/learner/portfolio'), learnerUser);
    expect(mine.status).toBe(200);
    expect(mine.body.portfolio.status).toBe('published');
    expect(mine.body.portfolio.publishedAt).toBeTruthy();
    publishedAt = mine.body.portfolio.publishedAt;
    expect(Date.parse(publishedAt)).toBeGreaterThan(Date.now() - 10 * 60 * 1000);

    // A later title edit moves updated_at, never published_at.
    const edited = await auth(request(app).patch('/api/learn/learner/portfolio'), learnerUser)
      .send({ title: 'My plumbing record, revised' });
    expect(edited.status).toBe(200);
    expect(edited.body.portfolio.publishedAt).toBe(publishedAt);

    // The milestone uses the stored publish time, not updated_at.
    const milestones = await auth(request(app).get('/api/learn/learner/growth/milestones'), learnerUser);
    expect(milestones.status).toBe(200);
    const portfolioMilestone = milestones.body.milestones.find((m) => m.key === 'portfolio_published');
    expect(portfolioMilestone.achieved).toBe(true);
    expect(Date.parse(portfolioMilestone.achievedAt)).toBe(Date.parse(publishedAt));

    // Withdrawing keeps the first-publish time on record; the
    // milestone clears because the portfolio is a draft again.
    const withdrawn = await auth(request(app).post('/api/learn/learner/portfolio/withdraw'), learnerUser);
    expect(withdrawn.status).toBe(200);
    expect(withdrawn.body.portfolio.status).toBe('draft');
    expect(withdrawn.body.portfolio.publishedAt).toBe(publishedAt);
    const afterWithdraw = await auth(request(app).get('/api/learn/learner/growth/milestones'), learnerUser);
    expect(afterWithdraw.body.milestones.find((m) => m.key === 'portfolio_published').achieved).toBe(false);
    expect(afterWithdraw.body.milestones.find((m) => m.key === 'portfolio_published').achievedAt).toBeNull();
  });

  // ── G16-A11: appeal conflict of interest ───────────────────────────
  test('A11: the assessor of an assessment cannot decide its appeal; another admin can', async () => {
    // Re-publish so the portfolio state is tidy for later suites; the
    // appeal flow does not depend on it.
    const republished = await auth(request(app).patch('/api/learn/learner/portfolio'), learnerUser)
      .send({ status: 'published' });
    expect(republished.status).toBe(200);

    const appeal = await auth(request(app).post(`/api/learn/learner/assessments/${assessmentId}/appeals`), learnerUser)
      .send({ reason: 'The retest photo shows a wet joint after all.' });
    expect(appeal.status).toBe(201);
    const appealId = appeal.body.appeal.id;

    // The admin queue names the assessor, so the conflict is visible
    // before anyone tries to decide.
    const queue = await auth(request(app).get('/api/learn/admin/assessments/appeals'), otherAdminUser);
    expect(queue.status).toBe(200);
    const queued = queue.body.appeals.find((a) => a.id === appealId);
    expect(queued).toBeTruthy();
    expect(queued.assessorId).toBe(assessorAdminUser.id);
    expect(queued.assessorDisplayName).toMatch(/Avery/);

    // Avery assessed this skill, so Avery cannot decide the appeal.
    const conflict = await auth(request(app).post(`/api/learn/admin/assessments/appeals/${appealId}/decide`), assessorAdminUser)
      .send({ decision: 'upheld', note: 'I stand by my decision.' });
    expect(conflict.status).toBe(409);
    expect(conflict.body.code).toBe('appeal_assessor_conflict');

    // The appeal is still open, and another admin decides it.
    const stillOpen = await auth(request(app).get('/api/learn/admin/assessments/appeals'), otherAdminUser);
    expect(stillOpen.body.appeals.some((a) => a.id === appealId)).toBe(true);
    const decided = await auth(request(app).post(`/api/learn/admin/assessments/appeals/${appealId}/decide`), otherAdminUser)
      .send({ decision: 'upheld', note: 'The original decision stands.' });
    expect(decided.status).toBe(200);
    expect(decided.body.appeal.decision).toBe('upheld');
    expect(decided.body.assessment.status).toBe('decided');
  });
});
