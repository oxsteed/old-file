'use strict';
const { fixtureContactParams } = require('./helpers/canonicalFixtureContact');

// G16 country slice (audit-fix 2026-12-13): B22 withdrawn-learner
// read windows, B23 bounded opportunity match walk, B24 announcement
// fan-out counts/concurrency, B25 result-link one-open race, B2
// residual promoted opening by id, B16(i) admin withdrawn
// enrollments, sweep admin fan-out pagination (no oldest-100
// starvation). Pure unit assertions for the fan-outs run without a
// database; the rest follow the learnerRunCohortsG16Fixes pattern:
// explicit opt-in to a disposable synthetic database, real learn
// router mounted, real auth tokens. Never load .env.
jest.unmock('pg');
const databaseUrl = process.env.STATEMENT_TEST_DATABASE_URL;
const permitted = (() => {
  try {
    const u = new URL(databaseUrl);
    return ['postgres:', 'postgresql:'].includes(u.protocol)
      && ['127.0.0.1', 'localhost', '[::1]'].includes(u.hostname)
      && u.pathname.startsWith('/credit_statement_test');
  } catch { return false; }
})();
if (permitted) process.env.DATABASE_URL = databaseUrl;
const dbDescribe = permitted ? describe : describe.skip;
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const express = require('express');
const request = require('supertest');

jest.setTimeout(60000);

test('g16 country slice DB suite requires explicit synthetic disposable database opt-in', () => {
  expect(permitted).toBe(Boolean(databaseUrl && permitted));
});

// ── Pure: G16-B24 announcement fan-out ────────────────────────────────
describe('G16-B24 announcement fan-out (pure)', () => {
  const { fanOutAnnouncementNotifications } = require('../controllers/learnerCohortController');

  test('chunks sends at capped concurrency, excludes the author, keeps idempotency keys', async () => {
    const memberIds = Array.from({ length: 45 }, (_, i) => `member-${i}`);
    let inFlight = 0;
    let maxInFlight = 0;
    const keys = [];
    const send = async (payload) => {
      inFlight += 1;
      maxInFlight = Math.max(maxInFlight, inFlight);
      keys.push(payload.idempotencyKey);
      await new Promise((resolve) => setTimeout(resolve, 1));
      inFlight -= 1;
      return { success: true };
    };
    const out = await fanOutAnnouncementNotifications({
      memberIds: [...memberIds, 'author-1'],
      authorId: 'author-1',
      cohortId: 'cohort-1',
      announcementId: 'ann-1',
      send,
    });
    expect(out).toEqual({ attempted: 45, sent: 45, failed: 0, complete: true });
    expect(maxInFlight).toBeLessThanOrEqual(20);
    expect(maxInFlight).toBeGreaterThan(1);
    expect(keys).toContain('learn-cohort-announcement:ann-1:member-0');
    expect(keys.some((k) => k.endsWith(':author-1'))).toBe(false);
  });

  test('partial failure reports honest counts and complete=false', async () => {
    const send = async (payload) => {
      if (payload.userId === 'bad-1' || payload.userId === 'bad-2') throw new Error('nope');
      return { success: true };
    };
    const out = await fanOutAnnouncementNotifications({
      memberIds: ['ok-1', 'bad-1', 'ok-2', 'bad-2'],
      authorId: 'author-1',
      cohortId: 'cohort-1',
      announcementId: 'ann-2',
      send,
    });
    expect(out).toEqual({ attempted: 4, sent: 2, failed: 2, complete: false });
  });
});

// ── Pure: sweep admin fan-out pagination ─────────────────────────────
describe('admin grant fan-out pagination (pure)', () => {
  const { listAdminsWithGlobalGrant, MAX_FANOUT_TOTAL } = require('../services/adminGrantFanout');

  function fakeRunner(total) {
    const all = Array.from({ length: total }, (_, i) => ({
      id: `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`,
      role: 'admin',
      created_at: new Date(Date.UTC(2026, 0, 1) + i * 1000),
    }));
    const calls = [];
    return {
      calls,
      async query(sql, params) {
        calls.push(params);
        const [, want, cursorAt, cursorId] = params;
        let start = 0;
        if (cursorId) {
          start = all.findIndex((r) => r.id === cursorId) + 1;
          expect(cursorAt).toBe(all[start - 1].created_at);
        }
        return { rows: all.slice(start, start + want) };
      },
    };
  }

  test('returns ALL eligible admins past the old 100 cap, newest included', async () => {
    const runner = fakeRunner(250);
    const admins = await listAdminsWithGlobalGrant('manage_financials', { runner });
    expect(admins).toHaveLength(250);
    expect(admins[249].id).toContain('000000000249');
    expect(admins.truncated).toBe(false);
    expect(admins.totalEligible).toBe(250);
    // Paged in batches of at most 100, keyset-cursored after page one.
    expect(runner.calls.length).toBe(3);
    expect(runner.calls[0]).toEqual(['manage_financials', 100]);
    expect(runner.calls[1][2]).toBeInstanceOf(Date);
  });

  test('safety ceiling truncates honestly instead of silently', async () => {
    const runner = fakeRunner(MAX_FANOUT_TOTAL + 25);
    const admins = await listAdminsWithGlobalGrant('manage_financials', { runner });
    expect(admins).toHaveLength(MAX_FANOUT_TOTAL);
    expect(admins.truncated).toBe(true);
    expect(admins.totalEligible).toBeNull();
  });
});

// ── Pure: migration + route pins ─────────────────────────────────────
describe('G16-B25/B23 static pins (pure)', () => {
  test('result-link migration is a guarded partial unique index', () => {
    const sql = fs.readFileSync(
      path.join(__dirname, '..', 'migrations', '20261213150000_learner_result_link_one_open.sql'),
      'utf8',
    );
    expect(sql).toMatch(/CREATE UNIQUE INDEX IF NOT EXISTS learner_result_link_one_open_idx/);
    expect(sql).toMatch(/ON learner_application_result_links \(application_id\)/);
    expect(sql).toMatch(/WHERE revoked_at IS NULL/);
    expect(sql).toMatch(/RAISE NOTICE/);
    expect(sql).toMatch(/HAVING COUNT\(\*\) > 1/);
  });

  test('opportunities list route carries a rate limiter and the walk cap is exported', () => {
    const routes = fs.readFileSync(path.join(__dirname, '..', 'routes', 'learn.js'), 'utf8');
    expect(routes).toMatch(/router\.get\('\/learner\/opportunities',\s+authenticate, opportunitiesLimiter, listOpportunities\)/);
    const opp = require('../services/learnerOpportunities');
    expect(opp.MATCH_MAX_CANDIDATES).toBe(500);
  });
});

// ── DB: cohort windows, admin enrollments, opportunities, links ─────
dbDescribe('g16 country slice against the real database', () => {
  let pool;
  let app;

  async function makeUser(firstName = 'Test', role = 'customer') {
    const id = crypto.randomUUID();
    const email = `g16country-${id}@example.invalid`;
    await pool.query(
      `INSERT INTO users (id, email, password_hash, first_name, last_name, role, email_verified, is_active, totp_enabled, email_encrypted, email_blind_index, phone_encrypted, phone_blind_index)
       VALUES ($1, $2, 'x', $3, 'Fixture', $4, TRUE, TRUE, TRUE, $5, $6, $7, $8)`,
      [id, email, firstName, role, ...fixtureContactParams(id,email)],
    );
    return { id, email };
  }

  const tokenFor = (user) => require('../middleware/auth').generateTokens(user).accessToken;
  const auth = (call, user) => call.set('Authorization', `Bearer ${tokenFor(user)}`);
  const daysAgo = (days) => new Date(Date.now() - days * 86400000).toISOString();
  const daysAhead = (days) => new Date(Date.now() + days * 86400000).toISOString();

  let adminUser;
  let withdrawnLearner;
  let activeLearner;
  let reLearner;
  const users = [];
  let programId;
  let cohortId;
  let announcementResponse;
  const openings = {};
  const suffix = crypto.randomUUID().slice(0, 8);
  const bulkSlugPrefix = `g16country-bulk-${suffix}-`;

  async function makeOpening(slug, fields = {}) {
    const { rows: [row] } = await pool.query(
      `INSERT INTO career_openings (employer_type, slug, title, department, workplace_type,
          country_code, region, city, status, moderation_status, is_internal, published_at,
          experience_level, required_credentials, preferred_credentials, required_languages, languages,
          compensation_min, compensation_max, compensation_period, promoted_until)
       VALUES ('platform', $1, $2, 'logistics', 'onsite', 'US', 'OH', 'Columbus', 'open', 'ok', FALSE, NOW(),
               'entry', ARRAY[]::text[], ARRAY[]::text[], ARRAY[]::text[], ARRAY['en']::text[],
               15, 25, 'hourly', $3)
       RETURNING id`,
      [slug, fields.title || slug, fields.promotedUntil || null],
    );
    return Number(row.id);
  }

  beforeAll(async () => {
    pool = require('../db');
    app = express();
    app.use(express.json());
    app.use('/api/learn', require('../routes/learn'));
    app.use(require('../middleware/errorHandler').errorHandler);
    adminUser = await makeUser('Admin', 'super_admin');
    withdrawnLearner = await makeUser('Withdrawn');
    activeLearner = await makeUser('Active');
    reLearner = await makeUser('Reenrolled');
    users.push(adminUser.id, withdrawnLearner.id, activeLearner.id, reLearner.id);

    const { rows } = await pool.query(
      `INSERT INTO learn_programs (slug, category) VALUES ('cohort-g16country-plumbing', 'plumbing')
       ON CONFLICT (slug) DO UPDATE SET category = EXCLUDED.category
       RETURNING id`,
    );
    programId = rows[0].id;
    const cohort = await auth(request(app).post('/api/learn/admin/cohorts'), adminUser)
      .send({ program_id: programId, name: 'G16 country cohort', starts_on: '2026-12-01', ends_on: '2027-03-01', capacity: 10 });
    expect(cohort.status).toBe(201);
    cohortId = cohort.body.cohort.id;

    for (const learner of [withdrawnLearner, activeLearner, reLearner]) {
      const enrolled = await auth(request(app).post(`/api/learn/learner/cohorts/${cohortId}/enroll`), learner).send({});
      expect(enrolled.status).toBe(201);
    }
    // Everyone joined 10 days ago; content is placed relative to that.
    await pool.query(
      `UPDATE learner_cohort_enrollments SET enrolled_at = $2
        WHERE cohort_id = $1 AND status = 'enrolled'`,
      [cohortId, daysAgo(10)],
    );

    // Sessions: before enrollment, inside the window, and upcoming.
    for (const [title, at, location] of [
      ['Before enrollment session', daysAgo(20), 'Old room'],
      ['Inside window session', daysAgo(5), 'Room A'],
      ['Future session', daysAhead(5), 'Future secret room'],
    ]) {
      await pool.query(
        `INSERT INTO learner_cohort_sessions (cohort_id, title, scheduled_at, duration_minutes, mode, location, status)
         VALUES ($1, $2, $3, 60, 'in-person', $4, 'scheduled')`,
        [cohortId, title, at, location],
      );
    }

    // Withdrawn learner leaves; the next announcement is for current
    // members only (and exercises the B24 fan-out response).
    const withdrew = await auth(request(app).post(`/api/learn/learner/cohorts/${cohortId}/withdraw`), withdrawnLearner).send({});
    expect(withdrew.status).toBe(200);
    announcementResponse = await auth(request(app).post(`/api/learn/admin/cohorts/${cohortId}/announcements`), adminUser)
      .send({ title: 'After withdrawn left', body: 'Current members only.' });
    expect(announcementResponse.status).toBe(201);

    // Announcements inside the window and before enrollment.
    for (const [title, at] of [
      ['Inside window announcement', daysAgo(5)],
      ['Before enrollment announcement', daysAgo(20)],
    ]) {
      await pool.query(
        `INSERT INTO learner_cohort_announcements (cohort_id, author_id, title, body, created_at)
         VALUES ($1, $2, $3, 'Body', $4)`,
        [cohortId, adminUser.id, title, at],
      );
    }

    openings.organic = await makeOpening(`g16country-organic-${suffix}`, { title: 'G16 country organic role' });
    openings.promoted = await makeOpening(`g16country-promoted-${suffix}`, {
      title: 'G16 country promoted role',
      promotedUntil: daysAhead(1),
    });
  });

  afterAll(async () => {
    if (!pool) return;
    await pool.query(`DELETE FROM notifications WHERE user_id = ANY($1)`, [users]);
    await pool.query(`DELETE FROM learner_application_result_links WHERE learner_id = ANY($1)`, [users]);
    await pool.query(`DELETE FROM career_application_events WHERE application_id IN (SELECT id FROM career_applications WHERE user_id = ANY($1))`, [users]);
    await pool.query(`DELETE FROM career_applications WHERE user_id = ANY($1)`, [users]);
    await pool.query(`DELETE FROM learner_opportunity_shortlist WHERE learner_id = ANY($1)`, [users]);
    await pool.query(`DELETE FROM learner_opportunity_reminders WHERE learner_id = ANY($1)`, [users]);
    await pool.query(`DELETE FROM learner_opportunity_filters WHERE learner_id = ANY($1)`, [users]);
    await pool.query(`DELETE FROM career_openings WHERE slug LIKE $1`, [`${bulkSlugPrefix}%`]);
    await pool.query(`DELETE FROM career_openings WHERE id = ANY($1::bigint[])`, [Object.values(openings)]);
    await pool.query(`DELETE FROM learner_cohort_announcements WHERE cohort_id = $1`, [cohortId]);
    await pool.query(`DELETE FROM learner_cohort_sessions WHERE cohort_id = $1`, [cohortId]);
    await pool.query(`DELETE FROM learner_cohort_enrollments WHERE learner_id = ANY($1)`, [users]);
    await pool.query(`DELETE FROM learner_cohorts WHERE id = $1`, [cohortId]);
    await pool.query(`DELETE FROM learn_enrollments WHERE user_id = ANY($1) AND program_id = $2`, [users, programId]);
    await pool.query(`DELETE FROM learn_programs WHERE id = $1`, [programId]);
    await pool.end();
  });

  test('G16-B24: announcement create reports fan-out counts for enrolled members only', () => {
    const { notifications } = announcementResponse.body;
    // Active + re-enrolled learner were enrolled; withdrawn was not,
    // and the author is never notified about their own announcement.
    expect(notifications.attempted).toBe(2);
    expect(notifications.sent + notifications.failed).toBe(2);
    expect(notifications.complete).toBe(notifications.failed === 0);
  });

  test('G16-B22: withdrawn learner sees only in-window sessions and announcements; active member unchanged', async () => {
    const wSessions = await auth(request(app).get(`/api/learn/learner/cohorts/${cohortId}/sessions`), withdrawnLearner);
    expect(wSessions.status).toBe(200);
    expect(wSessions.body.sessions.map((s) => s.title)).toEqual(['Inside window session']);
    expect(JSON.stringify(wSessions.body)).not.toContain('Future secret room');

    const wAnnouncements = await auth(request(app).get(`/api/learn/learner/cohorts/${cohortId}/announcements`), withdrawnLearner);
    expect(wAnnouncements.status).toBe(200);
    expect(wAnnouncements.body.announcements.map((a) => a.title)).toEqual(['Inside window announcement']);

    const aSessions = await auth(request(app).get(`/api/learn/learner/cohorts/${cohortId}/sessions`), activeLearner);
    expect(aSessions.body.sessions.map((s) => s.title).sort()).toEqual([
      'Before enrollment session', 'Future session', 'Inside window session',
    ]);
    const aAnnouncements = await auth(request(app).get(`/api/learn/learner/cohorts/${cohortId}/announcements`), activeLearner);
    expect(aAnnouncements.body.announcements.map((a) => a.title).sort()).toEqual([
      'After withdrawn left', 'Before enrollment announcement', 'Inside window announcement',
    ]);
  });

  test('G16-B22: re-enrollment windows union; the gap between windows stays hidden', async () => {
    // First window [10d ago, 8d ago], second [2d ago, 1d ago].
    await pool.query(
      `UPDATE learner_cohort_enrollments
          SET status = 'withdrawn', withdrawn_at = $3
        WHERE learner_id = $1 AND cohort_id = $2 AND status = 'enrolled'`,
      [reLearner.id, cohortId, daysAgo(8)],
    );
    await pool.query(
      `INSERT INTO learner_cohort_enrollments (cohort_id, learner_id, status, enrolled_at, withdrawn_at)
       VALUES ($1, $2, 'withdrawn', $3, $4)`,
      [cohortId, reLearner.id, daysAgo(2), daysAgo(1)],
    );
    await pool.query(
      `INSERT INTO learner_cohort_announcements (cohort_id, author_id, title, body, created_at)
       VALUES ($1, $2, 'First window announcement', 'Body', $3),
              ($1, $2, 'Second window announcement', 'Body', $4)`,
      [cohortId, adminUser.id, daysAgo(9), daysAgo(1.5)],
    );
    await pool.query(
      `INSERT INTO learner_cohort_sessions (cohort_id, title, scheduled_at, duration_minutes, mode, location, status)
       VALUES ($1, 'Second window session', $2, 60, 'in-person', 'Room B', 'scheduled')`,
      [cohortId, daysAgo(1.5)],
    );

    const announcements = await auth(request(app).get(`/api/learn/learner/cohorts/${cohortId}/announcements`), reLearner);
    expect(announcements.body.announcements.map((a) => a.title).sort()).toEqual([
      'First window announcement', 'Second window announcement',
    ]);
    const sessions = await auth(request(app).get(`/api/learn/learner/cohorts/${cohortId}/sessions`), reLearner);
    expect(sessions.body.sessions.map((s) => s.title)).toEqual(['Second window session']);
  });

  test('G16-B16(i): admin enrollment list filters by status; default stays enrolled-only; learners are refused', async () => {
    const byDefault = await auth(request(app).get(`/api/learn/admin/cohorts/${cohortId}/enrollments`), adminUser);
    expect(byDefault.status).toBe(200);
    expect(byDefault.body.enrollments.map((e) => e.learnerId)).toEqual([activeLearner.id]);

    const withdrawn = await auth(request(app).get(`/api/learn/admin/cohorts/${cohortId}/enrollments?status=withdrawn`), adminUser);
    expect(withdrawn.status).toBe(200);
    expect(withdrawn.body.enrollments).toHaveLength(3);
    expect(withdrawn.body.enrollments.every((e) => e.status === 'withdrawn' && e.withdrawnAt)).toBe(true);
    expect(new Set(withdrawn.body.enrollments.map((e) => e.learnerId)))
      .toEqual(new Set([withdrawnLearner.id, reLearner.id]));

    const all = await auth(request(app).get(`/api/learn/admin/cohorts/${cohortId}/enrollments?status=all`), adminUser);
    expect(all.body.enrollments).toHaveLength(4);

    const bogus = await auth(request(app).get(`/api/learn/admin/cohorts/${cohortId}/enrollments?status=bogus`), adminUser);
    expect(bogus.status).toBe(400);

    const learnerView = await auth(request(app).get(`/api/learn/admin/cohorts/${cohortId}/enrollments?status=all`), activeLearner);
    expect([401, 403]).toContain(learnerView.status);
  });

  test('G16-B2 residual: promoted opening is a 404 by id for detail, shortlist, and reminder', async () => {
    const detail = await auth(request(app).get(`/api/learn/learner/opportunities/${openings.promoted}`), activeLearner);
    expect(detail.status).toBe(404);
    expect(detail.body.code).toBe('opening_not_found');

    const shortlist = await auth(request(app).post('/api/learn/learner/opportunity-shortlist'), activeLearner)
      .send({ opening_id: openings.promoted });
    expect(shortlist.status).toBe(404);
    expect(shortlist.body.code).toBe('opening_not_found');

    const reminder = await auth(request(app).post('/api/learn/learner/opportunity-reminders'), activeLearner)
      .send({ opening_id: openings.promoted, remind_at: daysAhead(2) });
    expect(reminder.status).toBe(404);
    expect(reminder.body.code).toBe('opening_not_found');

    // The organic twin still reads fine.
    const organic = await auth(request(app).get(`/api/learn/learner/opportunities/${openings.organic}`), activeLearner);
    expect(organic.status).toBe(200);
    expect(organic.body.opening.id).toBe(String(openings.organic));
  });

  test('G16-B23: matched list bounds the candidate walk and flags truncation honestly', async () => {
    await pool.query(
      `INSERT INTO career_openings (employer_type, slug, title, department, workplace_type,
          country_code, status, moderation_status, is_internal, published_at,
          experience_level, required_credentials, preferred_credentials, required_languages, languages,
          compensation_min, compensation_max, compensation_period)
       SELECT 'platform', $1 || g, 'G16 country bulk role ' || g, 'logistics', 'remote',
              'US', 'open', 'ok', FALSE, NOW(), 'entry',
              ARRAY[]::text[], ARRAY[]::text[], ARRAY[]::text[], ARRAY['en']::text[],
              15, 25, 'hourly'
         FROM generate_series(1, 501) AS g`,
      [bulkSlugPrefix],
    );
    const res = await auth(request(app).get('/api/learn/learner/opportunities?department=logistics&page_size=50'), activeLearner);
    expect(res.status).toBe(200);
    expect(res.body.candidatesScanned).toBe(500);
    expect(res.body.candidatesTotal).toBeGreaterThanOrEqual(501);
    expect(res.body.truncated).toBe(true);
    expect(res.body.total).toBeLessThanOrEqual(500);
    expect(res.body.openings.length).toBeLessThanOrEqual(50);
  });

  test('G16-B25: concurrent result-link creates yield exactly one open link', async () => {
    const { rows: [application] } = await pool.query(
      `INSERT INTO career_applications (opening_id, user_id, applicant_email, first_name, last_name, stage, applicant_number)
       VALUES ($1, $2, $3, 'Active', 'Fixture', 'received', 1) RETURNING id`,
      [openings.organic, activeLearner.id, activeLearner.email],
    );
    const create = () => auth(
      request(app).post(`/api/learn/learner/applications/${application.id}/result-link`),
      activeLearner,
    ).send({});
    const [first, second] = await Promise.all([create(), create()]);
    expect([first.status, second.status].sort()).toEqual([201, 409]);
    const conflicted = first.status === 409 ? first : second;
    expect(conflicted.body.code).toBe('result_link_exists');
    const { rows } = await pool.query(
      `SELECT id FROM learner_application_result_links
        WHERE application_id = $1 AND revoked_at IS NULL`,
      [application.id],
    );
    expect(rows).toHaveLength(1);
  });
});
