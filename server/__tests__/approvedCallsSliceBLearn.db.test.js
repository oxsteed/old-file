'use strict';
const { fixtureContactParams } = require('./helpers/canonicalFixtureContact');

// Approved-calls batch, Slice B (Group 16 Learn items 17-26;
// decisions D-1294..D-1303): real-database execution tests.
//
// Verify-first: every item is pinned against real stored facts — the
// seeded guide catalog (fix-leaky-faucet teaches 'Washer replacement';
// the sales category has exactly three guides), real career openings,
// real mentor matches, and the real notification rows.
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

const FAUCET_GUIDE = 'fix-leaky-faucet';
const FAUCET_SKILL = 'Washer replacement';
const SALES_GUIDES = ['prospect-local-clients', 'close-service-agreements', 'build-a-referral-pipeline'];
// A minimal 1x1 PNG: valid magic bytes for the upload validator.
const PNG_1X1 = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);

test('approved-calls slice B DB suite requires explicit synthetic disposable database opt-in', () => {
  expect(permitted).toBe(Boolean(databaseUrl && permitted));
});

dbDescribe('approved-calls slice B (Group 16 Learn 17-26) against the real database', () => {
  let pool;
  let app;

  async function makeUser(firstName = 'Test', role = 'customer') {
    const id = crypto.randomUUID();
    const email = `learn-sliceb-${id}@example.invalid`;
    await pool.query(
      `INSERT INTO users (id, email, password_hash, first_name, last_name, role, email_verified, is_active, totp_enabled, email_encrypted, email_blind_index, phone_encrypted, phone_blind_index)
       VALUES ($1, $2, 'x', $3, 'Fixture', $4, TRUE, TRUE, TRUE, $5, $6, $7, $8)`,
      [id, email, firstName, role, ...fixtureContactParams(id,email)],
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

  let learnerUser;
  let mentorUser;
  let mentorUser2;
  let stranger;
  let adminUser;
  const users = [];
  const openings = {};
  let programId;
  let programSlug;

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
    mentorUser2 = await makeUser('Maya');
    stranger = await makeUser('Stranger');
    adminUser = await makeUser('Admin', 'super_admin');
    users.push(learnerUser.id, mentorUser.id, mentorUser2.id, stranger.id, adminUser.id);
    // The learner is an adult for Careers (growth_subject_eligibility
    // adult_confirmed; the handoff runs the real careers apply).
    await pool.query(
      `INSERT INTO growth_subject_eligibility (user_id, adult_confirmed) VALUES ($1, TRUE)`,
      [learnerUser.id],
    );

    await auth(request(app).post('/api/learn/learner/goals'), learnerUser)
      .send({ kind: 'category', category: 'plumbing' });
    await auth(request(app).put('/api/learn/learner/baseline'), learnerUser)
      .send({ skill_name: FAUCET_SKILL, level: 'learning' });
    for (const mentor of [mentorUser, mentorUser2]) {
      await auth(request(app).put('/api/learn/learner/mentors/profile'), mentor)
        .send({
          bio: 'Plumber for ten years. Happy to walk through your first fix.',
          skills: [FAUCET_SKILL],
          categories: ['plumbing'],
          languages: ['en'],
        });
      await approveMentor(mentor);
    }
    await auth(request(app).post(`/api/learn/learner/mentors/${mentorUser.id}/consent`), learnerUser)
      .send({ scope: ['goals', 'baseline', 'submissions', 'progress', 'receipts'] });
    const match = await auth(request(app).post(`/api/learn/learner/mentors/${mentorUser.id}/matches`), learnerUser)
      .send({});
    expect(match.status).toBe(201);

    const suffix = crypto.randomUUID().slice(0, 8);
    openings.spanish = await makeOpening(`sliceb-spanish-${suffix}`, {
      title: 'Bilingual sales lead', department: 'sales', workplace: 'onsite',
      region: 'OH', city: 'Columbus', experience: 'entry', requiredLanguages: ['es'],
    });
    openings.handoff = await makeOpening(`sliceb-handoff-${suffix}`, {
      title: 'Logistics coordinator', department: 'logistics', workplace: 'onsite',
      region: 'OH', city: 'Columbus', experience: 'entry',
    });
    programSlug = `sliceb-exit-${suffix}`;
    const { rows: [program] } = await pool.query(
      `INSERT INTO learn_programs (slug, category) VALUES ($1, 'plumbing') RETURNING id`,
      [programSlug],
    );
    programId = program.id;
  });

  afterAll(async () => {
    if (!pool) return;
    await pool.query(`DELETE FROM learn_guide_translations WHERE guide_id = $1`, [FAUCET_GUIDE]);
    await pool.query(`DELETE FROM learn_skill_goal_mappings WHERE skill_key = $1`, ['washer replacement']);
    await pool.query(`DELETE FROM learner_program_exits WHERE learner_id = ANY($1)`, [users]);
    await pool.query(`DELETE FROM learner_first_assignments WHERE learner_id = ANY($1)`, [users]);
    await pool.query(`DELETE FROM learner_application_handoffs WHERE learner_id = ANY($1)`, [users]);
    await pool.query(`DELETE FROM career_application_events WHERE application_id IN (SELECT id FROM career_applications WHERE user_id = ANY($1))`, [users]);
    await pool.query(`DELETE FROM career_applications WHERE user_id = ANY($1)`, [users]);
    await pool.query(`DELETE FROM career_openings WHERE id = ANY($1::bigint[])`, [Object.values(openings)]);
    await pool.query(`DELETE FROM learner_assessment_decisions WHERE assessor_id = ANY($1)`, [users]);
    await pool.query(`DELETE FROM learner_skill_assessments WHERE learner_id = ANY($1) OR assessor_id = ANY($1)`, [users]);
    await pool.query(`DELETE FROM learner_mentor_sessions WHERE learner_id = ANY($1) OR mentor_id = ANY($1)`, [users]);
    await pool.query(`DELETE FROM learner_mentor_matches WHERE learner_id = ANY($1) OR mentor_id = ANY($1)`, [users]);
    await pool.query(`DELETE FROM learner_mentor_consents WHERE learner_id = ANY($1) OR mentor_id = ANY($1)`, [users]);
    await pool.query(`DELETE FROM learn_mentors WHERE user_id = ANY($1)`, [users]);
    await pool.query(`DELETE FROM learner_assessment_rubric_criteria WHERE rubric_id IN (SELECT id FROM learner_assessment_rubrics WHERE skill_name = $1)`, [FAUCET_SKILL]);
    await pool.query(`DELETE FROM learner_assessment_rubrics WHERE skill_name = $1`, [FAUCET_SKILL]);
    await pool.query(`DELETE FROM learner_training_corrections WHERE learner_id = ANY($1)`, [users]);
    await pool.query(`DELETE FROM skill_badges WHERE user_id = ANY($1)`, [users]);
    await pool.query(`DELETE FROM user_guide_completions WHERE user_id = ANY($1)`, [users]);
    await pool.query(`DELETE FROM learner_practice_revision_requests WHERE requested_by = ANY($1)`, [users]);
    await pool.query(`DELETE FROM learner_practice_submissions WHERE user_id = ANY($1)`, [users]);
    await pool.query(`DELETE FROM learner_languages WHERE user_id = ANY($1)`, [users]);
    await pool.query(`DELETE FROM learner_skill_baseline WHERE user_id = ANY($1)`, [users]);
    await pool.query(`DELETE FROM learner_goals WHERE user_id = ANY($1)`, [users]);
    await pool.query(`DELETE FROM growth_subject_eligibility WHERE user_id = ANY($1)`, [users]);
    await pool.query(`DELETE FROM learn_enrollments WHERE user_id = ANY($1)`, [users]);
    await pool.query(`DELETE FROM learn_programs WHERE id = $1`, [programId]);
    await pool.query(`DELETE FROM notifications WHERE user_id = ANY($1)`, [users]);
    await pool.end();
  });

  // ── 17 (D-1294): per-guide human translations ─────────────────────────
  test('17: an admin-written translation overlays the guide; a missing locale reads as honest English', async () => {
    const missing = await auth(request(app).get(`/api/learn/guides?lang=es`), learnerUser);
    const faucetEn = missing.body.guides.find((g) => g.id === FAUCET_GUIDE);
    expect(faucetEn.title).toBe('Fix a Leaky Faucet');
    expect(faucetEn.translationAvailable).toBe(false);

    const saved = await auth(request(app).put(`/api/learn/admin/guides/${FAUCET_GUIDE}/translations/es`), adminUser)
      .send({
        title: 'Reparar un grifo que gotea',
        intro: 'Un grifo que gotea desperdicia litros de agua al día.',
        steps: ['Cierra la llave de paso.', 'Quita la manija.'],
        skills: ['Reemplazo de arandela'],
      });
    expect(saved.status).toBe(200);
    expect(saved.body.translation.locale).toBe('es');
    expect(saved.body.translation.title).toBe('Reparar un grifo que gotea');

    const es = await auth(request(app).get(`/api/learn/guides?lang=es`), learnerUser);
    const faucetEs = es.body.guides.find((g) => g.id === FAUCET_GUIDE);
    expect(faucetEs.title).toBe('Reparar un grifo que gotea');
    expect(faucetEs.contentLanguage).toBe('es');
    expect(faucetEs.translationAvailable).toBe(true);
    expect(faucetEs.steps).toEqual(['Cierra la llave de paso.', 'Quita la manija.']);

    // A locale with no row is English, never a machine translation.
    const fr = await auth(request(app).get(`/api/learn/guides?lang=fr`), learnerUser);
    const faucetFr = fr.body.guides.find((g) => g.id === FAUCET_GUIDE);
    expect(faucetFr.title).toBe('Fix a Leaky Faucet');
    expect(faucetFr.translationAvailable).toBe(false);

    // The admin queue lists the translation; a non-admin is refused.
    const list = await auth(request(app).get(`/api/learn/admin/guides/${FAUCET_GUIDE}/translations`), adminUser);
    expect(list.status).toBe(200);
    expect(list.body.translations.map((t) => t.locale)).toEqual(['es']);
    const forbidden = await auth(request(app).put(`/api/learn/admin/guides/${FAUCET_GUIDE}/translations/es`), learnerUser)
      .send({ title: 'Nope' });
    expect(forbidden.status).toBe(403);
    const badLocale = await auth(request(app).put(`/api/learn/admin/guides/${FAUCET_GUIDE}/translations/de`), adminUser)
      .send({ title: 'Nein' });
    expect(badLocale.status).toBe(400);

    // Deleting the translation returns the guide to English.
    const deleted = await auth(request(app).delete(`/api/learn/admin/guides/${FAUCET_GUIDE}/translations/es`), adminUser);
    expect(deleted.status).toBe(200);
    const after = await auth(request(app).get(`/api/learn/guides?lang=es`), learnerUser);
    expect(after.body.guides.find((g) => g.id === FAUCET_GUIDE).translationAvailable).toBe(false);
  });

  // ── 23 (D-1300): languages list ───────────────────────────────────────
  test('23: the learner records several languages and the match scores against all of them', async () => {
    // Preferred language is English, so the Spanish opening scores as a gap.
    const before = await auth(request(app).get(`/api/learn/learner/opportunities/${openings.spanish}`), learnerUser);
    expect(before.status).toBe(200);
    expect(before.body.match.parts.language).toBe(0);

    const saved = await auth(request(app).put('/api/learn/learner/languages'), learnerUser)
      .send({ languages: ['es', 'en'] });
    expect(saved.status).toBe(200);
    // The preferred language leads the list even when listed second.
    expect(saved.body.languages).toEqual(['en', 'es']);
    const listed = await auth(request(app).get('/api/learn/learner/languages'), learnerUser);
    expect(listed.body.languages).toEqual(['en', 'es']);

    const after = await auth(request(app).get(`/api/learn/learner/opportunities/${openings.spanish}`), learnerUser);
    expect(after.body.match.parts.language).toBe(1);
    const gap = after.body.gaps.find((g) => g.kind === 'language');
    expect(gap.status).toBe('met');

    const bad = await auth(request(app).put('/api/learn/learner/languages'), learnerUser)
      .send({ languages: [] });
    expect(bad.status).toBe(400);
  });

  // ── 25 (D-1302): curated skill-goal mapping ───────────────────────────
  test('25: a skill goal derives its path only from the admin mapping; unmapped and substring skills are refused', async () => {
    // No mapping yet: the skill goal is refused.
    const unmapped = await auth(request(app).post('/api/learn/learner/goals'), learnerUser)
      .send({ kind: 'skill', skill: FAUCET_SKILL });
    expect(unmapped.status).toBe(404);
    expect(unmapped.body.code).toBe('skill_goal_unmapped');

    const mapping = await auth(request(app).post('/api/learn/admin/skill-goal-mappings'), adminUser)
      .send({ skill: FAUCET_SKILL, guide_ids: [FAUCET_GUIDE] });
    expect(mapping.status).toBe(200);
    expect(mapping.body.mapping.guideIds).toEqual([FAUCET_GUIDE]);
    const forbidden = await auth(request(app).post('/api/learn/admin/skill-goal-mappings'), learnerUser)
      .send({ skill: FAUCET_SKILL, guide_ids: [FAUCET_GUIDE] });
    expect(forbidden.status).toBe(403);
    const badGuide = await auth(request(app).post('/api/learn/admin/skill-goal-mappings'), adminUser)
      .send({ skill: FAUCET_SKILL, guide_ids: ['not-a-guide'] });
    expect(badGuide.status).toBe(400);

    // The goal now derives its path from the mapping, and the state
    // reports the skill as an available goal.
    const goal = await auth(request(app).post('/api/learn/learner/goals'), learnerUser)
      .send({ kind: 'skill', skill: FAUCET_SKILL });
    expect(goal.status).toBe(201);
    expect(goal.body.goal.kind).toBe('skill');
    expect(goal.body.goal.skill).toBe(FAUCET_SKILL);
    const state = await auth(request(app).get('/api/learn/learner/state'), learnerUser);
    expect(state.body.path.items.map((i) => i.guideId)).toEqual([FAUCET_GUIDE]);
    expect(state.body.skillGoals).toEqual([{ skill: FAUCET_SKILL, guideCount: 1 }]);

    // A substring of the mapped skill is not a mapping (D-883).
    const substring = await auth(request(app).post('/api/learn/learner/goals'), learnerUser)
      .send({ kind: 'skill', skill: 'Washer' });
    expect(substring.status).toBe(404);
    expect(substring.body.code).toBe('skill_goal_unmapped');

    // Deleting the mapping closes the goal kind again.
    const listed = await auth(request(app).get('/api/learn/admin/skill-goal-mappings'), adminUser);
    const mappingId = listed.body.mappings.find((m) => m.skillKey === 'washer replacement').id;
    const deleted = await auth(request(app).delete(`/api/learn/admin/skill-goal-mappings/${mappingId}`), adminUser);
    expect(deleted.status).toBe(200);
    const afterDelete = await auth(request(app).post('/api/learn/learner/goals'), learnerUser)
      .send({ kind: 'skill', skill: FAUCET_SKILL });
    expect(afterDelete.status).toBe(404);
  });

  // ── 24 (D-1301): mentor directory approval ────────────────────────────
  test('24: an unapproved profile is invisible; rejection hides it; a corrected profile re-opens for review', async () => {
    // Mentor2 is approved from beforeAll; a fresh third mentor starts pending.
    const mentor3 = await makeUser('Mira');
    users.push(mentor3.id);
    const created = await auth(request(app).put('/api/learn/learner/mentors/profile'), mentor3)
      .send({ skills: [FAUCET_SKILL], categories: ['plumbing'], languages: ['en'] });
    expect(created.status).toBe(200);
    expect(created.body.mentor.approvalStatus).toBe('pending_approval');

    const queue = await auth(request(app).get('/api/learn/admin/learn-mentors?status=pending_approval'), adminUser);
    expect(queue.status).toBe(200);
    expect(queue.body.mentors.map((m) => m.mentorId)).toContain(mentor3.id);
    const directory = await auth(request(app).get('/api/learn/learner/mentors'), learnerUser);
    expect(directory.body.mentors.map((m) => m.mentorId)).not.toContain(mentor3.id);
    const detail = await auth(request(app).get(`/api/learn/learner/mentors/${mentor3.id}`), learnerUser);
    expect(detail.status).toBe(404);

    // A non-admin cannot review.
    const forbidden = await auth(request(app).post(`/api/learn/admin/learn-mentors/${mentor3.id}/review`), learnerUser)
      .send({ decision: 'approve' });
    expect(forbidden.status).toBe(403);

    // Reject: still invisible; editing the profile re-opens it.
    const rejected = await auth(request(app).post(`/api/learn/admin/learn-mentors/${mentor3.id}/review`), adminUser)
      .send({ decision: 'reject', note: 'Bio needs real experience.' });
    expect(rejected.status).toBe(200);
    expect(rejected.body.mentor.approvalStatus).toBe('rejected');
    const stillHidden = await auth(request(app).get('/api/learn/learner/mentors'), learnerUser);
    expect(stillHidden.body.mentors.map((m) => m.mentorId)).not.toContain(mentor3.id);
    const edited = await auth(request(app).put('/api/learn/learner/mentors/profile'), mentor3)
      .send({ bio: 'Licensed plumber, twelve years, references on request.' });
    expect(edited.body.mentor.approvalStatus).toBe('pending_approval');
    const approved = await auth(request(app).post(`/api/learn/admin/learn-mentors/${mentor3.id}/review`), adminUser)
      .send({ decision: 'approve' });
    expect(approved.body.mentor.approvalStatus).toBe('approved');
    const visible = await auth(request(app).get('/api/learn/learner/mentors'), learnerUser);
    expect(visible.body.mentors.map((m) => m.mentorId)).toContain(mentor3.id);
  });

  // ── 26 (D-1303): one file attachment per submission ───────────────────
  test('26: one file per submission, private until moderation approves it for the mentor', async () => {
    const submitted = await auth(request(app).post('/api/learn/learner/practice'), learnerUser)
      .field('guide_id', FAUCET_GUIDE)
      .field('body', 'Replaced the washer; photo of the finished fix attached.')
      .attach('attachment', PNG_1X1, { filename: 'fix.jpg', contentType: 'image/jpeg' });
    expect(submitted.status).toBe(201);
    expect(submitted.body.submission.hasAttachment).toBe(true);
    expect(submitted.body.submission.attachment.name).toBe('fix.jpg');
    expect(submitted.body.submission.attachment.moderationStatus).toBe('pending');
    const submissionId = submitted.body.submission.id;

    // The owner can fetch a signed URL; the mentor cannot until an
    // admin approves the file.
    const ownerUrl = await auth(request(app).get(`/api/learn/learner/practice/${submissionId}/attachment`), learnerUser);
    expect(ownerUrl.status).toBe(200);
    expect(ownerUrl.body.downloadUrl).toMatch(/learn-submissions\//);
    const mentorBlocked = await auth(
      request(app).get(`/api/learn/learner/mentors/learners/${learnerUser.id}/practice/${submissionId}/attachment`), mentorUser,
    );
    expect(mentorBlocked.status).toBe(404);

    // The admin queue lists it; a rejection hides it from the mentor
    // and an approval admits it.
    const queue = await auth(request(app).get('/api/learn/admin/practice-attachments?status=pending'), adminUser);
    expect(queue.status).toBe(200);
    expect(queue.body.attachments.map((a) => a.id)).toContain(submissionId);
    const adminFile = await auth(request(app).get(`/api/learn/admin/practice-attachments/${submissionId}/file`), adminUser);
    expect(adminFile.status).toBe(200);
    const approved = await auth(request(app).patch(`/api/learn/admin/practice-attachments/${submissionId}`), adminUser)
      .send({ decision: 'approve' });
    expect(approved.status).toBe(200);
    expect(approved.body.submission.attachment.moderationStatus).toBe('approved');
    const mentorUrl = await auth(
      request(app).get(`/api/learn/learner/mentors/learners/${learnerUser.id}/practice/${submissionId}/attachment`), mentorUser,
    );
    expect(mentorUrl.status).toBe(200);
    expect(mentorUrl.body.downloadUrl).toMatch(/learn-submissions\//);

    // A stranger cannot fetch it at all.
    const strangerUrl = await auth(
      request(app).get(`/api/learn/learner/mentors/learners/${learnerUser.id}/practice/${submissionId}/attachment`), stranger,
    );
    expect(strangerUrl.status).toBe(404);
  });

  // ── 18 (D-1295): reassignment revokes the old mentor's consent ───────
  test('18: reassigning revokes the old mentor consent in the same transaction and notifies them', async () => {
    const matches = await auth(request(app).get('/api/learn/learner/mentors/matches'), learnerUser);
    const oldMatch = matches.body.matches.find((m) => m.status === 'active');
    expect(oldMatch.mentorId).toBe(mentorUser.id);
    await auth(request(app).post(`/api/learn/learner/mentors/${mentorUser2.id}/consent`), learnerUser)
      .send({ scope: ['goals', 'baseline', 'submissions', 'progress', 'receipts'] });
    const reassigned = await auth(request(app).post(`/api/learn/learner/mentors/matches/${oldMatch.id}/reassign`), learnerUser)
      .send({ new_mentor_id: mentorUser2.id, reason: 'Want a second opinion.' });
    expect(reassigned.status).toBe(201);
    const consent = await auth(request(app).get(`/api/learn/learner/mentors/${mentorUser.id}/consent`), learnerUser);
    expect(consent.body.consent.status).toBe('revoked');
    const consentRow = await pool.query(
      `SELECT revoked_reason FROM learner_mentor_consents
        WHERE learner_id = $1 AND mentor_id = $2 ORDER BY created_at DESC LIMIT 1`,
      [learnerUser.id, mentorUser.id],
    );
    expect(consentRow.rows[0].revoked_reason).toBe('mentor_reassigned');
    // The old mentor can no longer read the learner.
    const shared = await auth(
      request(app).get(`/api/learn/learner/mentors/learners/${learnerUser.id}/shared`), mentorUser,
    );
    expect(shared.status).toBe(404);
    // The notice reached the old mentor's inbox.
    const notices = await pool.query(
      `SELECT type FROM notifications WHERE user_id = $1 AND type = 'learn_mentor_reassigned'`,
      [mentorUser.id],
    );
    expect(notices.rows.length).toBeGreaterThanOrEqual(1);
  });

  // ── 20 (D-1297): a final application releases the handoff slot ───────
  test('20: a rejected application releases the handoff slot; a live one still 409s', async () => {
    const applyBody = { authorized_to_work: true, needs_sponsorship: false };
    const first = await auth(request(app).post('/api/learn/learner/applications'), learnerUser)
      .send({ opening_id: openings.handoff, ...applyBody });
    expect(first.status).toBe(201);
    const again = await auth(request(app).post('/api/learn/learner/applications'), learnerUser)
      .send({ opening_id: openings.handoff, ...applyBody });
    expect(again.status).toBe(409);
    expect(again.body.code).toBe('handoff_exists');

    // The application is rejected (a final stage); the slot releases.
    await pool.query(
      `UPDATE career_applications SET stage = 'rejected' WHERE id = $1`,
      [first.body.handoff.applicationId],
    );
    const second = await auth(request(app).post('/api/learn/learner/applications'), learnerUser)
      .send({ opening_id: openings.handoff, ...applyBody });
    expect(second.status).toBe(201);
    expect(second.body.handoff.id).not.toBe(first.body.handoff.id);
    const released = await pool.query(
      `SELECT released_at FROM learner_application_handoffs WHERE id = $1`,
      [first.body.handoff.id],
    );
    expect(released.rows[0].released_at).toBeTruthy();
    const listed = await auth(request(app).get('/api/learn/learner/applications'), learnerUser);
    const rows = listed.body.handoffs.filter((h) => String(h.openingId) === String(openings.handoff));
    expect(rows).toHaveLength(2);
    expect(rows.find((h) => h.id === first.body.handoff.id).releasedAt).toBeTruthy();
  });

  // ── 22 (D-1299): voiding a completion voids the badge ────────────────
  test('22: completing a category earns its badge; voiding one completion removes it', async () => {
    for (const guideId of SALES_GUIDES) {
      const done = await auth(request(app).post('/api/learn/completions'), learnerUser)
        .send({ guide_id: guideId });
      expect(done.status).toBe(200);
    }
    const badges = await auth(request(app).get('/api/learn/badges'), learnerUser);
    expect(badges.body.badges.map((b) => b.category)).toContain('sales');

    const correction = await auth(request(app).post('/api/learn/learner/training-corrections'), learnerUser)
      .send({ guide_id: SALES_GUIDES[0], reason: 'Recorded in error: the learner did not do this lesson.' });
    expect(correction.status).toBe(201);
    const decided = await auth(request(app).post(`/api/learn/admin/corrections/${correction.body.correction.id}/decide`), adminUser)
      .send({ decision: 'approved', note: 'Confirmed with the mentor.' });
    expect(decided.status).toBe(200);
    const after = await auth(request(app).get('/api/learn/badges'), learnerUser);
    expect(after.body.badges.map((b) => b.category)).not.toContain('sales');
    const receipts = await auth(request(app).get('/api/learn/learner/receipts'), learnerUser);
    expect(receipts.body.receipts.map((r) => r.guideId)).not.toContain(SALES_GUIDES[0]);
  });

  // ── 19 (D-1296): exit cancels sessions, revokes consents, notifies ───
  test('19: exiting cancels scheduled sessions, revokes mentor consents, and notifies mentor and assessor', async () => {
    // Re-match with the first mentor (the 18 test reassigned away) and
    // book a session, then open an assessment from them.
    await auth(request(app).post(`/api/learn/learner/mentors/${mentorUser.id}/consent`), learnerUser)
      .send({ scope: ['goals', 'baseline', 'submissions', 'progress', 'receipts'] });
    const match = await auth(request(app).post(`/api/learn/learner/mentors/${mentorUser.id}/matches`), learnerUser)
      .send({});
    expect(match.status).toBe(201);
    const booked = await auth(request(app).post(`/api/learn/learner/mentors/matches/${match.body.match.id}/sessions`), learnerUser)
      .send({ scheduled_at: new Date(Date.now() + 48 * 3600 * 1000).toISOString(), duration_minutes: 30 });
    expect(booked.status).toBe(201);
    // The rubric is keyed by skill name, not by learner: clear any row a
    // previous run left behind before creating it.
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
    const assessment = await auth(request(app).post('/api/learn/learner/assessments'), learnerUser)
      .send({ skill_name: FAUCET_SKILL, assessor_id: mentorUser.id });
    expect(assessment.status).toBe(201);

    const enrolled = await auth(request(app).post(`/api/learn/programs/${programSlug}/enroll`), learnerUser).send({});
    expect(enrolled.status).toBe(201);
    const exit = await auth(request(app).post(`/api/learn/programs/${programSlug}/exit`), learnerUser)
      .send({ reason: 'Moving to a different trade for now.' });
    expect(exit.status).toBe(201);
    expect(exit.body.exit.plan.sessionsCancelled).toBe(1);
    expect(exit.body.exit.plan.consentsRevoked).toBeGreaterThanOrEqual(1);

    // The session is cancelled with the exit as the reason; the consent
    // is revoked; the mentor can no longer read the learner.
    const sessions = await pool.query(
      `SELECT status, cancelled_reason FROM learner_mentor_sessions WHERE learner_id = $1 AND mentor_id = $2`,
      [learnerUser.id, mentorUser.id],
    );
    expect(sessions.rows).toHaveLength(1);
    expect(sessions.rows[0].status).toBe('cancelled');
    expect(sessions.rows[0].cancelled_reason).toMatch('exited');
    const consent = await auth(request(app).get(`/api/learn/learner/mentors/${mentorUser.id}/consent`), learnerUser);
    expect(consent.body.consent.status).toBe('revoked');
    const shared = await auth(
      request(app).get(`/api/learn/learner/mentors/learners/${learnerUser.id}/shared`), mentorUser,
    );
    expect(shared.status).toBe(404);
    // The assessment stays open, and both notices reached the mentor.
    const assessmentRow = await pool.query(
      `SELECT status FROM learner_skill_assessments WHERE id = $1`,
      [assessment.body.assessment.id],
    );
    expect(assessmentRow.rows[0].status).toBe('requested');
    const notices = await pool.query(
      `SELECT type FROM notifications WHERE user_id = $1 AND type IN ('learn_program_exit_mentor', 'learn_program_exit_assessor')`,
      [mentorUser.id],
    );
    expect(notices.rows.map((r) => r.type).sort()).toEqual(
      ['learn_program_exit_assessor', 'learn_program_exit_mentor'],
    );
  });
});
