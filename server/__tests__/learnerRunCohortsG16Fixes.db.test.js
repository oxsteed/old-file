'use strict';
const { fixtureContactParams } = require('./helpers/canonicalFixtureContact');

// Group 16 Slice 4 (audit-fix 2026-12-11, G16-B12/B14/B15/B16/B17/B19/B21):
// cohort fixes — roster taken/absent accounting (B19), facilitator
// double-booking across cohorts (B12), per-learner attendance errors
// (B14), cohort admin hygiene (B16), my-attendance + download gaps
// (B15), withdrawn-member read access (B21), roster N+1 (B17).
// D-992 pin: a session may still be created in the past (backfill),
// so B20 is parked by D-1940 and NOT built here.
//
// Explicit opt-in to a disposable synthetic database; never load
// .env. The real learn router is mounted (supertest + real auth
// tokens), the same pattern as learnerRunCohorts.db.test.js.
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
const express = require('express');
const request = require('supertest');

jest.setTimeout(60000);

const PROGRAM_SLUG = 'cohort-g16s4-plumbing';
const PROGRAM_CATEGORY = 'plumbing';

function futureTime(days, hourUtc) {
  const d = new Date(Date.now() + days * 86400000);
  d.setUTCHours(hourUtc, 0, 0, 0);
  return d.toISOString();
}

function hoursAgoIso(hours) {
  return new Date(Date.now() - hours * 3600000).toISOString();
}

test('learner run cohorts G16 fixes DB suite requires explicit synthetic disposable database opt-in', () => {
  expect(permitted).toBe(Boolean(databaseUrl && permitted));
});

dbDescribe('run cohorts G16 fixes against the real database', () => {
  let pool;
  let app;

  async function makeUser(firstName = 'Test', role = 'customer') {
    const id = crypto.randomUUID();
    const email = `learn-g16s4-${id}@example.invalid`;
    await pool.query(
      `INSERT INTO users (id, email, password_hash, first_name, last_name, role, email_verified, is_active, totp_enabled, email_encrypted, email_blind_index, phone_encrypted, phone_blind_index)
       VALUES ($1, $2, 'x', $3, 'Fixture', $4, TRUE, TRUE, TRUE, $5, $6, $7, $8)`,
      [id, email, firstName, role, ...fixtureContactParams(id,email)],
    );
    return { id, email };
  }

  const tokenFor = (user) => require('../middleware/auth').generateTokens(user).accessToken;
  const auth = (call, user) => call.set('Authorization', `Bearer ${tokenFor(user)}`);

  let learnerA;
  let learnerB;
  let learnerC;
  let learnerD;
  let learnerE;
  let learnerF;
  let learnerG;
  let learnerH;
  let facilitator;
  let stranger;
  let adminUser;
  const users = [];
  let programId;
  let cohortId;
  let cohort2Id;
  let session1Id;
  let session2Id;

  // The roster counts a learner against a session only when they
  // were enrolled at the session's time (B15-ii). Enrollments land
  // "now", so backdate them to before the sessions' scheduled times.
  async function backdateEnrollment(learnerId, cohort, hoursAgo) {
    await pool.query(
      `UPDATE learner_cohort_enrollments SET enrolled_at = $3
        WHERE learner_id = $1 AND cohort_id = $2 AND status = 'enrolled'`,
      [learnerId, cohort, hoursAgoIso(hoursAgo)],
    );
  }

  async function setSessionTime(sessionId, iso) {
    await pool.query(
      'UPDATE learner_cohort_sessions SET scheduled_at = $2 WHERE id = $1',
      [sessionId, iso],
    );
  }

  async function createCompletedSession(cohort, title, scheduledHoursAgo) {
    const created = await auth(request(app).post(`/api/learn/admin/cohorts/${cohort}/sessions`), adminUser)
      .send({ title, scheduled_at: hoursAgoIso(scheduledHoursAgo), duration_minutes: 60, mode: 'online' });
    expect(created.status).toBe(201);
    const done = await auth(request(app).post(`/api/learn/admin/cohorts/sessions/${created.body.session.id}/complete`), adminUser).send({});
    expect(done.status).toBe(200);
    return created.body.session.id;
  }

  async function getRoster(cohort) {
    const res = await auth(request(app).get(`/api/learn/admin/cohorts/${cohort}/roster`), adminUser);
    expect(res.status).toBe(200);
    return res.body.roster;
  }

  beforeAll(async () => {
    pool = require('../db');
    app = express();
    app.use(express.json());
    app.use('/api/learn', require('../routes/learn'));
    app.use(require('../middleware/errorHandler').errorHandler);
    learnerA = await makeUser('LearnerA');
    learnerB = await makeUser('LearnerB');
    learnerC = await makeUser('LearnerC');
    learnerD = await makeUser('LearnerD');
    learnerE = await makeUser('LearnerE');
    learnerF = await makeUser('LearnerF');
    learnerG = await makeUser('LearnerG');
    learnerH = await makeUser('LearnerH');
    facilitator = await makeUser('Facilitator');
    stranger = await makeUser('Stranger');
    adminUser = await makeUser('Admin', 'super_admin');
    users.push(learnerA.id, learnerB.id, learnerC.id, learnerD.id, learnerE.id,
      learnerF.id, learnerG.id, learnerH.id, facilitator.id, stranger.id, adminUser.id);
    const { rows } = await pool.query(
      `INSERT INTO learn_programs (slug, category) VALUES ($1, $2)
       ON CONFLICT (slug) DO UPDATE SET category = EXCLUDED.category
       RETURNING id`,
      [PROGRAM_SLUG, PROGRAM_CATEGORY],
    );
    programId = rows[0].id;
    const cohort = await auth(request(app).post('/api/learn/admin/cohorts'), adminUser)
      .send({ program_id: programId, name: 'G16s4 cohort', starts_on: '2026-12-01', ends_on: '2027-03-01', capacity: 10 });
    expect(cohort.status).toBe(201);
    cohortId = cohort.body.cohort.id;
    const cohort2 = await auth(request(app).post('/api/learn/admin/cohorts'), adminUser)
      .send({ program_id: programId, name: 'G16s4 second cohort', starts_on: '2026-12-01', ends_on: '2027-03-01', capacity: 10 });
    expect(cohort2.status).toBe(201);
    cohort2Id = cohort2.body.cohort.id;
  });

  afterAll(async () => {
    if (!pool) return;
    await pool.query(`DELETE FROM learner_cohort_announcements WHERE cohort_id IN (SELECT id FROM learner_cohorts WHERE program_id = $1)`, [programId]);
    await pool.query(`DELETE FROM learner_cohort_attendance WHERE session_id IN (SELECT id FROM learner_cohort_sessions WHERE cohort_id IN (SELECT id FROM learner_cohorts WHERE program_id = $1))`, [programId]);
    await pool.query(`DELETE FROM learner_cohort_sessions WHERE cohort_id IN (SELECT id FROM learner_cohorts WHERE program_id = $1)`, [programId]);
    await pool.query(`DELETE FROM learner_cohort_enrollments WHERE learner_id = ANY($1)`, [users]);
    await pool.query(`DELETE FROM learner_cohorts WHERE program_id = $1`, [programId]);
    await pool.query(`DELETE FROM learn_enrollments WHERE user_id = ANY($1) AND program_id = $2`, [users, programId]);
    await pool.query(`DELETE FROM user_guide_completions WHERE user_id = ANY($1)`, [users]);
    await pool.query(`DELETE FROM learner_opportunity_filters WHERE learner_id = ANY($1)`, [users]);
    await pool.query(`DELETE FROM learner_goals WHERE user_id = ANY($1)`, [users]);
    await pool.query(`DELETE FROM learner_growth_goals WHERE learner_id = ANY($1)`, [users]);
    await pool.query(`DELETE FROM learner_business_plans WHERE learner_id = ANY($1)`, [users]);
    await pool.query(`DELETE FROM learn_programs WHERE id = $1`, [programId]);
    await pool.end();
  });

  // ── B19: roster taken/absent accounting per D-991 ─────────────────
  test('B19: a completed session with no marks still counts as taken, and unmarked enrolled learners count as absent', async () => {
    const enrolledA = await auth(request(app).post(`/api/learn/learner/cohorts/${cohortId}/enroll`), learnerA).send({});
    expect(enrolledA.status).toBe(201);
    const enrolledB = await auth(request(app).post(`/api/learn/learner/cohorts/${cohortId}/enroll`), learnerB).send({});
    expect(enrolledB.status).toBe(201);
    await backdateEnrollment(learnerA.id, cohortId, 4);
    await backdateEnrollment(learnerB.id, cohortId, 4);

    // Session 1 completes with nobody marked: it is still taken.
    session1Id = await createCompletedSession(cohortId, 'B19 session one', 3);
    let roster = await getRoster(cohortId);
    let rowA = roster.find((r) => r.learnerId === learnerA.id);
    let rowB = roster.find((r) => r.learnerId === learnerB.id);
    expect(rowA.attendance.sessionsTaken).toBe(1);
    expect(rowA.attendance.absent).toBe(1);
    expect(rowA.attendance.rate).toBe(0);
    expect(rowB.attendance.sessionsTaken).toBe(1);
    expect(rowB.attendance.absent).toBe(1);
    expect(rowB.attendance.rate).toBe(0);

    // Marking A present leaves B absent on the same taken session.
    const marked = await auth(request(app).post(`/api/learn/admin/cohorts/sessions/${session1Id}/attendance`), adminUser)
      .send({ marks: [{ learner_id: learnerA.id, status: 'present' }] });
    expect(marked.status).toBe(200);
    roster = await getRoster(cohortId);
    rowA = roster.find((r) => r.learnerId === learnerA.id);
    rowB = roster.find((r) => r.learnerId === learnerB.id);
    expect(rowA.attendance.present).toBe(1);
    expect(rowA.attendance.absent).toBe(0);
    expect(rowA.attendance.rate).toBe(100);
    expect(rowB.attendance.absent).toBe(1);
    expect(rowB.attendance.rate).toBe(0);

    // Session 2 completes with nobody marked: both learners gain one
    // unmarked absence and the denominator grows to two.
    session2Id = await createCompletedSession(cohortId, 'B19 session two', 2);
    roster = await getRoster(cohortId);
    rowA = roster.find((r) => r.learnerId === learnerA.id);
    rowB = roster.find((r) => r.learnerId === learnerB.id);
    expect(rowA.attendance.sessionsTaken).toBe(2);
    expect(rowA.attendance.absent).toBe(1);
    expect(rowA.attendance.rate).toBe(50);
    expect(rowB.attendance.sessionsTaken).toBe(2);
    expect(rowB.attendance.absent).toBe(2);
    expect(rowB.attendance.rate).toBe(0);
  });

  // ── B12: facilitator double-booking across cohorts ───────────────
  test('B12: a facilitator cannot be double-booked across cohorts', async () => {
    const first = await auth(request(app).post(`/api/learn/admin/cohorts/${cohortId}/sessions`), adminUser)
      .send({ title: 'B12 first', scheduled_at: futureTime(5, 14), duration_minutes: 60, mode: 'online', facilitator_id: facilitator.id });
    expect(first.status).toBe(201);

    // Same facilitator, overlapping time, other cohort: refused.
    const clash = await auth(request(app).post(`/api/learn/admin/cohorts/${cohort2Id}/sessions`), adminUser)
      .send({ title: 'B12 clash', scheduled_at: futureTime(5, 14), duration_minutes: 60, mode: 'online', facilitator_id: facilitator.id });
    expect(clash.status).toBe(409);
    expect(clash.body.code).toBe('session_facilitator_overlap');

    // Same time, other cohort, no facilitator: fine.
    const free = await auth(request(app).post(`/api/learn/admin/cohorts/${cohort2Id}/sessions`), adminUser)
      .send({ title: 'B12 free', scheduled_at: futureTime(5, 14), duration_minutes: 60, mode: 'online' });
    expect(free.status).toBe(201);

    // Same facilitator, non-overlapping time, other cohort: fine.
    const later = await auth(request(app).post(`/api/learn/admin/cohorts/${cohort2Id}/sessions`), adminUser)
      .send({ title: 'B12 later', scheduled_at: futureTime(5, 16), duration_minutes: 60, mode: 'online', facilitator_id: facilitator.id });
    expect(later.status).toBe(201);
  });

  // ── B14: attendance all-or-nothing ────────────────────────────────
  test('B14: a batch with one bad learner marks the good ones and reports the bad one', async () => {
    const res = await auth(request(app).post(`/api/learn/admin/cohorts/sessions/${session1Id}/attendance`), adminUser)
      .send({ marks: [
        { learner_id: learnerB.id, status: 'late' },
        { learner_id: stranger.id, status: 'present' },
      ] });
    expect(res.status).toBe(200);
    expect(res.body.attendance).toHaveLength(1);
    expect(res.body.attendance[0].learnerId).toBe(learnerB.id);
    expect(res.body.attendance[0].status).toBe('late');
    expect(res.body.errors).toHaveLength(1);
    expect(res.body.errors[0].learnerId).toBe(stranger.id);
    expect(res.body.errors[0].code).toBe('learner_not_enrolled');

    // The good mark persisted; the bad learner has no row.
    const listed = await auth(request(app).get(`/api/learn/admin/cohorts/sessions/${session1Id}/attendance`), adminUser);
    expect(listed.status).toBe(200);
    expect(listed.body.attendance.map((a) => a.learnerId)).toContain(learnerB.id);
    expect(listed.body.attendance.map((a) => a.learnerId)).not.toContain(stranger.id);
  });

  // ── B16: cohort admin hygiene ─────────────────────────────────────
  test('B16: withdrawn members leave the admin list and roster; sessions refuse on closed cohorts and completion before time', async () => {
    // (i) B withdraws: the admin enrollments list and the roster
    // must no longer show B as a current member.
    const withdrawn = await auth(request(app).post(`/api/learn/learner/cohorts/${cohortId}/withdraw`), learnerB).send({});
    expect(withdrawn.status).toBe(200);
    const enrollments = await auth(request(app).get(`/api/learn/admin/cohorts/${cohortId}/enrollments`), adminUser);
    expect(enrollments.status).toBe(200);
    expect(enrollments.body.enrollments.map((e) => e.learnerId)).not.toContain(learnerB.id);
    const roster = await getRoster(cohortId);
    expect(roster.map((r) => r.learnerId)).not.toContain(learnerB.id);
    // B re-enrolls so later tests keep a second member.
    const back = await auth(request(app).post(`/api/learn/learner/cohorts/${cohortId}/enroll`), learnerB).send({});
    expect(back.status).toBe(201);
    await backdateEnrollment(learnerB.id, cohortId, 4);

    // (ii) A closed cohort takes no new sessions.
    const closed = await auth(request(app).post(`/api/learn/admin/cohorts/${cohort2Id}/close`), adminUser).send({});
    expect(closed.status).toBe(200);
    const refused = await auth(request(app).post(`/api/learn/admin/cohorts/${cohort2Id}/sessions`), adminUser)
      .send({ title: 'B16 closed', scheduled_at: futureTime(6, 14), duration_minutes: 60, mode: 'online' });
    expect(refused.status).toBe(409);
    expect(refused.body.code).toBe('cohort_closed');
    const reopened = await auth(request(app).post(`/api/learn/admin/cohorts/${cohort2Id}/reopen`), adminUser).send({});
    expect(reopened.status).toBe(200);

    // (iii) A session cannot complete before its scheduled time.
    const pending = await auth(request(app).post(`/api/learn/admin/cohorts/${cohortId}/sessions`), adminUser)
      .send({ title: 'B16 early', scheduled_at: futureTime(7, 14), duration_minutes: 60, mode: 'online' });
    expect(pending.status).toBe(201);
    const early = await auth(request(app).post(`/api/learn/admin/cohorts/sessions/${pending.body.session.id}/complete`), adminUser).send({});
    expect(early.status).toBe(409);
    expect(early.body.code).toBe('session_not_yet_due');
    // Once its time has arrived, completing works.
    await setSessionTime(pending.body.session.id, hoursAgoIso(1));
    const done = await auth(request(app).post(`/api/learn/admin/cohorts/sessions/${pending.body.session.id}/complete`), adminUser).send({});
    expect(done.status).toBe(200);
  });

  // ── D-992 pin (B20 parked by D-1940): past sessions stay creatable
  test('D-992: a session may still be created in the past so an admin can backfill one that already happened', async () => {
    const created = await auth(request(app).post(`/api/learn/admin/cohorts/${cohortId}/sessions`), adminUser)
      .send({ title: 'D-992 backfill', scheduled_at: hoursAgoIso(5), duration_minutes: 60, mode: 'online' });
    expect(created.status).toBe(201);
    const done = await auth(request(app).post(`/api/learn/admin/cohorts/sessions/${created.body.session.id}/complete`), adminUser).send({});
    expect(done.status).toBe(200);
  });

  // ── B15: my-attendance + download gaps ────────────────────────────
  test('B15: my-attendance surfaces the unmarked state and never counts a learner against a session from before they enrolled', async () => {
    // A has a row for session 1 (present) and no row for session 2:
    // session 2 must appear as unmarked.
    const mine = await auth(request(app).get(`/api/learn/learner/cohorts/${cohortId}/attendance/mine`), learnerA);
    expect(mine.status).toBe(200);
    const bySession = new Map(mine.body.attendance.map((a) => [a.sessionId, a]));
    expect(bySession.get(session1Id).status).toBe('present');
    const unmarked = bySession.get(session2Id);
    expect(unmarked).toBeDefined();
    expect(unmarked.status).toBe('unmarked');
    expect(unmarked.sessionTitle).toBe('B19 session two');

    // C enrolls now, after every completed session so far: no session
    // counts against C, and C has no unmarked entries either.
    const enrolledC = await auth(request(app).post(`/api/learn/learner/cohorts/${cohortId}/enroll`), learnerC).send({});
    expect(enrolledC.status).toBe(201);
    const roster = await getRoster(cohortId);
    const rowC = roster.find((r) => r.learnerId === learnerC.id);
    expect(rowC.attendance.sessionsTaken).toBe(0);
    expect(rowC.attendance.rate).toBe(null);
    expect(rowC.attendance.absent).toBe(0);
    const mineC = await auth(request(app).get(`/api/learn/learner/cohorts/${cohortId}/attendance/mine`), learnerC);
    expect(mineC.status).toBe(200);
    expect(mineC.body.attendance).toHaveLength(0);

    // Marking C on a session from before C enrolled is a per-learner
    // error, not a row: the batch still succeeds for nobody else.
    const marked = await auth(request(app).post(`/api/learn/admin/cohorts/sessions/${session1Id}/attendance`), adminUser)
      .send({ marks: [{ learner_id: learnerC.id, status: 'present' }] });
    expect(marked.status).toBe(200);
    expect(marked.body.attendance).toHaveLength(0);
    expect(marked.body.errors).toHaveLength(1);
    expect(marked.body.errors[0].learnerId).toBe(learnerC.id);
    expect(marked.body.errors[0].code).toBe('learner_not_enrolled_at_session');
    const rosterAfter = await getRoster(cohortId);
    expect(rosterAfter.find((r) => r.learnerId === learnerC.id).attendance.sessionsTaken).toBe(0);
  });

  test('B15: the learner data download includes opportunity filters and archived goals and plans', async () => {
    const filters = await auth(request(app).put('/api/learn/learner/opportunity-filters'), learnerA)
      .send({ countryCode: 'US', region: 'Ohio', city: 'Springfield', workplaceTypes: ['remote'] });
    expect(filters.status).toBe(200);

    const goal = await auth(request(app).post('/api/learn/learner/goals'), learnerA)
      .send({ kind: 'category', category: 'plumbing' });
    expect([200, 201]).toContain(goal.status);
    const goalRows = await pool.query(
      `SELECT id FROM learner_goals WHERE user_id = $1 AND status = 'active' ORDER BY created_at DESC LIMIT 1`,
      [learnerA.id],
    );
    expect(goalRows.rows).toHaveLength(1);
    const archivedGoal = await auth(request(app).post(`/api/learn/learner/goals/${goalRows.rows[0].id}/archive`), learnerA).send({});
    expect(archivedGoal.status).toBe(200);

    const growthGoal = await auth(request(app).post('/api/learn/learner/growth/goals'), learnerA)
      .send({ kind: 'complete_guides', category: 'plumbing', target_count: 2 });
    expect(growthGoal.status).toBe(201);
    const archivedGrowth = await auth(request(app).post(`/api/learn/learner/growth/goals/${growthGoal.body.goal.id}/archive`), learnerA).send({});
    expect(archivedGrowth.status).toBe(200);

    const plan = await auth(request(app).post('/api/learn/learner/growth/business-plan'), learnerA)
      .send({ business_name: 'A Plumbing Co', target_date: '2027-06-01' });
    expect(plan.status).toBe(201);
    const archivedPlan = await auth(request(app).post('/api/learn/learner/growth/business-plan/archive'), learnerA).send({});
    expect(archivedPlan.status).toBe(200);

    const download = await auth(request(app).get('/api/learn/learner/data/download'), learnerA);
    expect(download.status).toBe(200);
    expect(download.body.opportunityFilters).toBeDefined();
    expect(download.body.opportunityFilters.countryCode).toBe('US');
    expect(download.body.opportunityFilters.city).toBe('Springfield');
    expect(download.body.archivedGoals).toBeDefined();
    expect(download.body.archivedGoals.map((g) => String(g.id))).toContain(String(goalRows.rows[0].id));
    expect(download.body.goals.map((g) => String(g.id))).not.toContain(String(goalRows.rows[0].id));
    expect(download.body.archivedGrowthGoals).toBeDefined();
    expect(download.body.archivedGrowthGoals.map((g) => String(g.id))).toContain(String(growthGoal.body.goal.id));
    expect(download.body.archivedBusinessPlans).toBeDefined();
    expect(download.body.archivedBusinessPlans.map((p) => String(p.id))).toContain(String(plan.body.planId));
  });

  // ── B17: roster N+1 ───────────────────────────────────────────────
  test('B17: the roster loads completions and verified skills in batches, so the query count does not grow with the roster', async () => {
    const created = await auth(request(app).post('/api/learn/admin/cohorts'), adminUser)
      .send({ program_id: programId, name: 'G16s4 roster cohort', starts_on: '2026-12-01', ends_on: '2027-03-01', capacity: 10 });
    expect(created.status).toBe(201);
    const rosterCohortId = created.body.cohort.id;

    async function countRosterQueries() {
      const origQuery = pool.query.bind(pool);
      let count = 0;
      const spy = jest.spyOn(pool, 'query').mockImplementation((...args) => {
        count += 1;
        return origQuery(...args);
      });
      try {
        const res = await auth(request(app).get(`/api/learn/admin/cohorts/${rosterCohortId}/roster`), adminUser);
        expect(res.status).toBe(200);
        return count;
      } finally {
        spy.mockRestore();
      }
    }

    for (const learner of [learnerD, learnerE]) {
      const enrolled = await auth(request(app).post(`/api/learn/learner/cohorts/${rosterCohortId}/enroll`), learner).send({});
      expect(enrolled.status).toBe(201);
    }
    const twoCount = await countRosterQueries();
    for (const learner of [learnerF, learnerG, learnerH]) {
      const enrolled = await auth(request(app).post(`/api/learn/learner/cohorts/${rosterCohortId}/enroll`), learner).send({});
      expect(enrolled.status).toBe(201);
    }
    const fiveCount = await countRosterQueries();
    expect(fiveCount).toBe(twoCount);
    expect(fiveCount).toBeLessThanOrEqual(12);
  });

  // ── B21: withdrawing keeps read access to your own history ────────
  test('B21: a withdrawn member can still read their cohort history but cannot write to it', async () => {
    const posted = await auth(request(app).post(`/api/learn/admin/cohorts/${cohortId}/announcements`), adminUser)
      .send({ title: 'B21 notice', body: 'Read this after you leave.' });
    expect(posted.status).toBe(201);

    const withdrawn = await auth(request(app).post(`/api/learn/learner/cohorts/${cohortId}/withdraw`), learnerA).send({});
    expect(withdrawn.status).toBe(200);

    const sessions = await auth(request(app).get(`/api/learn/learner/cohorts/${cohortId}/sessions`), learnerA);
    expect(sessions.status).toBe(200);
    const announcements = await auth(request(app).get(`/api/learn/learner/cohorts/${cohortId}/announcements`), learnerA);
    expect(announcements.status).toBe(200);
    expect(announcements.body.announcements.map((a) => a.id)).toContain(posted.body.announcement.id);
    const attendance = await auth(request(app).get(`/api/learn/learner/cohorts/${cohortId}/attendance/mine`), learnerA);
    expect(attendance.status).toBe(200);
    expect(attendance.body.attendance.length).toBeGreaterThan(0);
    const rosterMine = await auth(request(app).get(`/api/learn/learner/cohorts/${cohortId}/roster/mine`), learnerA);
    expect(rosterMine.status).toBe(200);
    expect(rosterMine.body.row.learnerId).toBe(learnerA.id);

    // The withdrawn cohort still surfaces in my cohorts, as a past one.
    const mine = await auth(request(app).get('/api/learn/learner/cohorts/mine'), learnerA);
    expect(mine.status).toBe(200);
    const past = mine.body.cohorts.find((c) => c.cohort.id === cohortId);
    expect(past).toBeDefined();
    expect(past.status).toBe('withdrawn');

    // Writes still refuse: withdrawing again finds no enrollment.
    const again = await auth(request(app).post(`/api/learn/learner/cohorts/${cohortId}/withdraw`), learnerA).send({});
    expect(again.status).toBe(404);

    // A stranger still reads nothing.
    const strangerRead = await auth(request(app).get(`/api/learn/learner/cohorts/${cohortId}/sessions`), stranger);
    expect(strangerRead.status).toBe(404);

    // Restore A for the shared-program cleanup expectations.
    const back = await auth(request(app).post(`/api/learn/learner/cohorts/${cohortId}/enroll`), learnerA).send({});
    expect(back.status).toBe(201);
  });
});
