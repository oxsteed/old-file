'use strict';
const { fixtureContactParams } = require('./helpers/canonicalFixtureContact');

// Group 16 Slice 8i (841-845, D-990..D-994): Run cohorts — real
// database execution tests.
//
// Verify-first: no cohort model exists anywhere. This suite builds
// cohorts on the existing program model (a program is a bundle of
// one guide category; a cohort binds to one program) and exercises
// the full loop: admin creates a cohort, learners enroll (with the
// program enrollment made in the same transaction), sessions are
// scheduled/completed/cancelled, attendance is marked on completed
// sessions only, announcements are member-only in-app records, and
// the roster derives live from enrollments, guide completions,
// verified skills, and attendance. The program slug is distinct
// from every other learner suite, so rows never collide on the
// shared test database.
//
// Explicit opt-in to the shared disposable synthetic database; never
// load .env. The real learn router is mounted (supertest + real auth
// tokens), the same pattern as learnerTransitionToWork.db.test.js.
jest.unmock('pg');
// G16-B6: the shared setup mocks ../utils/transaction so
// withTransaction runs without BEGIN/COMMIT, which releases a FOR
// UPDATE lock at the end of each statement instead of holding it
// across the capacity count and the insert. This real-database
// suite needs real transactions, so unmock it here too.
jest.unmock('../utils/transaction');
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

const PROGRAM_SLUG = 'cohort-test-plumbing';
const PROGRAM_CATEGORY = 'plumbing';
const FAUCET_GUIDE = 'fix-leaky-faucet';

function futureDate(days) {
  const d = new Date(Date.now() + days * 86400000);
  return d.toISOString().slice(0, 10);
}

function futureTime(days, hourUtc) {
  const d = new Date(Date.now() + days * 86400000);
  d.setUTCHours(hourUtc, 0, 0, 0);
  return d.toISOString();
}

test('learner run cohorts DB suite requires explicit synthetic disposable database opt-in', () => {
  expect(permitted).toBe(Boolean(databaseUrl && permitted));
});

dbDescribe('run cohorts against the real database', () => {
  let pool;
  let app;

  async function makeUser(firstName = 'Test', role = 'customer') {
    const id = crypto.randomUUID();
    const email = `learn8i-${id}@example.invalid`;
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
  let learner2User;
  let stranger;
  let adminUser;
  const users = [];
  let programId;
  let cohortId;
  let smallCohortId;
  let sessionId;

  beforeAll(async () => {
    pool = require('../db');
    app = express();
    app.use(express.json());
    app.use('/api/learn', require('../routes/learn'));
    app.use(require('../middleware/errorHandler').errorHandler);
    learnerUser = await makeUser('Learner');
    learner2User = await makeUser('Second');
    stranger = await makeUser('Stranger');
    adminUser = await makeUser('Admin', 'super_admin');
    users.push(learnerUser.id, learner2User.id, stranger.id, adminUser.id);
    const { rows } = await pool.query(
      `INSERT INTO learn_programs (slug, category) VALUES ($1, $2)
       ON CONFLICT (slug) DO UPDATE SET category = EXCLUDED.category
       RETURNING id`,
      [PROGRAM_SLUG, PROGRAM_CATEGORY],
    );
    programId = rows[0].id;
  });

  afterAll(async () => {
    if (!pool) return;
    // Clean only this suite's rows; the synthetic users stay (514 RULE).
    await pool.query(`DELETE FROM learner_cohort_announcements WHERE cohort_id IN (SELECT id FROM learner_cohorts WHERE program_id = $1)`, [programId]);
    await pool.query(`DELETE FROM learner_cohort_attendance WHERE session_id IN (SELECT id FROM learner_cohort_sessions WHERE cohort_id IN (SELECT id FROM learner_cohorts WHERE program_id = $1))`, [programId]);
    await pool.query(`DELETE FROM learner_cohort_sessions WHERE cohort_id IN (SELECT id FROM learner_cohorts WHERE program_id = $1)`, [programId]);
    await pool.query(`DELETE FROM learner_cohort_enrollments WHERE learner_id = ANY($1)`, [users]);
    await pool.query(`DELETE FROM learner_cohorts WHERE program_id = $1`, [programId]);
    await pool.query(`DELETE FROM learn_enrollments WHERE user_id = ANY($1) AND program_id = $2`, [users, programId]);
    await pool.query(`DELETE FROM user_guide_completions WHERE user_id = ANY($1)`, [users]);
    await pool.query(`DELETE FROM learn_programs WHERE id = $1`, [programId]);
    await pool.end();
  });

  // ── 841: Cohort enrollment ────────────────────────────────────────
  test('841: an admin creates a cohort; bad inputs fail; a non-admin is refused; learners enroll with the program joined in the same transaction', async () => {
    // A non-admin cannot create a cohort.
    const forbidden = await auth(request(app).post('/api/learn/admin/cohorts'), learnerUser)
      .send({ program_id: programId, name: 'Plumbing cohort', starts_on: futureDate(1), ends_on: futureDate(30), capacity: 10 });
    expect([401, 403]).toContain(forbidden.status);

    // Bad inputs fail.
    for (const body of [
      { program_id: programId, name: 'x', starts_on: futureDate(30), ends_on: futureDate(1), capacity: 10 },
      { program_id: programId, name: 'Plumbing cohort', starts_on: futureDate(1), ends_on: futureDate(30), capacity: 0 },
      { program_id: programId, name: 'Plumbing cohort', starts_on: 'not-a-date', ends_on: futureDate(30), capacity: 10 },
      { program_id: crypto.randomUUID(), name: 'Plumbing cohort', starts_on: futureDate(1), ends_on: futureDate(30), capacity: 10 },
    ]) {
      const bad = await auth(request(app).post('/api/learn/admin/cohorts'), adminUser).send(body);
      expect([400, 404]).toContain(bad.status);
    }

    const created = await auth(request(app).post('/api/learn/admin/cohorts'), adminUser)
      .send({ program_id: programId, name: 'Plumbing cohort', description: 'First plumbing cohort.', starts_on: futureDate(1), ends_on: futureDate(30), capacity: 10 });
    expect(created.status).toBe(201);
    cohortId = created.body.cohort.id;
    expect(created.body.cohort.status).toBe('open');
    expect(created.body.cohort.seatsLeft).toBe(10);

    // The learner enrolls; the program enrollment lands in the same
    // transaction, so the learner is never stranded outside the
    // program the cohort teaches.
    const enrolled = await auth(request(app).post(`/api/learn/learner/cohorts/${cohortId}/enroll`), learnerUser).send({});
    expect(enrolled.status).toBe(201);
    expect(enrolled.body.alreadyEnrolled).toBe(false);
    const programRow = await pool.query(
      'SELECT status FROM learn_enrollments WHERE user_id = $1 AND program_id = $2',
      [learnerUser.id, programId],
    );
    expect(programRow.rows).toHaveLength(1);
    expect(programRow.rows[0].status).toBe('enrolled');

    // Re-enrolling is idempotent.
    const again = await auth(request(app).post(`/api/learn/learner/cohorts/${cohortId}/enroll`), learnerUser).send({});
    expect(again.status).toBe(200);
    expect(again.body.alreadyEnrolled).toBe(true);

    // The open list shows seats left and my status.
    const list = await auth(request(app).get('/api/learn/learner/cohorts'), learnerUser);
    expect(list.status).toBe(200);
    const mine = list.body.cohorts.find((c) => c.id === cohortId);
    expect(mine.seatsLeft).toBe(9);
    expect(mine.myStatus).toBe('enrolled');
  });

  test('841: capacity, closed, and ended cohorts take no new enrollments; withdrawing keeps history read access and re-enrolling opens a new row', async () => {
    const created = await auth(request(app).post('/api/learn/admin/cohorts'), adminUser)
      .send({ program_id: programId, name: 'Tiny cohort', starts_on: futureDate(1), ends_on: futureDate(30), capacity: 1 });
    expect(created.status).toBe(201);
    smallCohortId = created.body.cohort.id;
    const first = await auth(request(app).post(`/api/learn/learner/cohorts/${smallCohortId}/enroll`), learnerUser).send({});
    expect(first.status).toBe(201);
    const full = await auth(request(app).post(`/api/learn/learner/cohorts/${smallCohortId}/enroll`), learner2User).send({});
    expect(full.status).toBe(409);
    expect(full.body.code).toBe('cohort_full');

    // A closed cohort refuses new enrollments.
    const closed = await auth(request(app).post(`/api/learn/admin/cohorts/${smallCohortId}/close`), adminUser).send({});
    expect(closed.status).toBe(200);
    expect(closed.body.cohort.status).toBe('closed');
    const refused = await auth(request(app).post(`/api/learn/learner/cohorts/${smallCohortId}/enroll`), learner2User).send({});
    expect(refused.status).toBe(409);
    expect(refused.body.code).toBe('cohort_closed');
    const reopened = await auth(request(app).post(`/api/learn/admin/cohorts/${smallCohortId}/reopen`), adminUser).send({});
    expect(reopened.body.cohort.status).toBe('open');

    // Withdrawing ends membership but keeps read access to the
    // learner's own history (G16-B21): the sessions still read 200,
    // while a second withdrawal finds no enrollment.
    const withdrawn = await auth(request(app).post(`/api/learn/learner/cohorts/${smallCohortId}/withdraw`), learnerUser).send({});
    expect(withdrawn.status).toBe(200);
    expect(withdrawn.body.enrollment.status).toBe('withdrawn');
    const kept = await auth(request(app).get(`/api/learn/learner/cohorts/${smallCohortId}/sessions`), learnerUser);
    expect(kept.status).toBe(200);
    const again = await auth(request(app).post(`/api/learn/learner/cohorts/${smallCohortId}/withdraw`), learnerUser).send({});
    expect(again.status).toBe(404);
    // Re-enrolling opens a new row.
    const back = await auth(request(app).post(`/api/learn/learner/cohorts/${smallCohortId}/enroll`), learnerUser).send({});
    expect(back.status).toBe(201);
    expect(back.body.alreadyEnrolled).toBe(false);

    // A cohort past its end date takes no new enrollments.
    const past = await auth(request(app).post('/api/learn/admin/cohorts'), adminUser)
      .send({ program_id: programId, name: 'Ended cohort', starts_on: futureDate(-30), ends_on: futureDate(-1), capacity: 10 });
    expect(past.status).toBe(201);
    const ended = await auth(request(app).post(`/api/learn/learner/cohorts/${past.body.cohort.id}/enroll`), learner2User).send({});
    expect(ended.status).toBe(409);
    expect(ended.body.code).toBe('cohort_ended');
  });

  // ── 843: Group schedule ───────────────────────────────────────────
  test('843: an admin schedules sessions; overlaps are refused; a session completes or cancels by admin action only', async () => {
    const created = await auth(request(app).post(`/api/learn/admin/cohorts/${cohortId}/sessions`), adminUser)
      .send({ title: 'Week 1: washers', scheduled_at: futureTime(2, 14), duration_minutes: 60, mode: 'online' });
    expect(created.status).toBe(201);
    sessionId = created.body.session.id;
    expect(created.body.session.status).toBe('scheduled');

    // An overlapping session in the same cohort is refused.
    const overlap = await auth(request(app).post(`/api/learn/admin/cohorts/${cohortId}/sessions`), adminUser)
      .send({ title: 'Overlap', scheduled_at: futureTime(2, 14), duration_minutes: 30, mode: 'online' });
    expect(overlap.status).toBe(409);
    expect(overlap.body.code).toBe('session_overlap');

    // An in-person session needs a location.
    const noLocation = await auth(request(app).post(`/api/learn/admin/cohorts/${cohortId}/sessions`), adminUser)
      .send({ title: 'Shop day', scheduled_at: futureTime(3, 14), duration_minutes: 60, mode: 'in-person' });
    expect(noLocation.status).toBe(400);

    // The member reads the schedule; a stranger reads 404.
    const mine = await auth(request(app).get(`/api/learn/learner/cohorts/${cohortId}/sessions`), learnerUser);
    expect(mine.status).toBe(200);
    expect(mine.body.sessions).toHaveLength(1);
    const strangerRead = await auth(request(app).get(`/api/learn/learner/cohorts/${cohortId}/sessions`), stranger);
    expect(strangerRead.status).toBe(404);

    // Completing before the scheduled time refuses (G16-B16(iii)).
    const early = await auth(request(app).post(`/api/learn/admin/cohorts/sessions/${sessionId}/complete`), adminUser).send({});
    expect(early.status).toBe(409);
    expect(early.body.code).toBe('session_not_yet_due');
    // Once its time has arrived, completing works; completing again refuses.
    // The enrollments predate the session (G16-B15(ii)): members
    // enrolled after a session never count against it, so the fixture
    // enrollments move back with the session time.
    await pool.query(`UPDATE learner_cohort_enrollments SET enrolled_at = NOW() - interval '2 hours' WHERE cohort_id = $1`, [cohortId]);
    await pool.query(`UPDATE learner_cohort_sessions SET scheduled_at = NOW() - interval '1 hour' WHERE id = $1`, [sessionId]);
    const done = await auth(request(app).post(`/api/learn/admin/cohorts/sessions/${sessionId}/complete`), adminUser).send({});
    expect(done.status).toBe(200);
    expect(done.body.session.status).toBe('completed');
    const again = await auth(request(app).post(`/api/learn/admin/cohorts/sessions/${sessionId}/complete`), adminUser).send({});
    expect(again.status).toBe(409);

    // A scheduled session cancels with a reason; a completed one cannot.
    const second = await auth(request(app).post(`/api/learn/admin/cohorts/${cohortId}/sessions`), adminUser)
      .send({ title: 'Week 2: traps', scheduled_at: futureTime(9, 14), duration_minutes: 60, mode: 'online' });
    expect(second.status).toBe(201);
    const noReason = await auth(request(app).post(`/api/learn/admin/cohorts/sessions/${second.body.session.id}/cancel`), adminUser).send({});
    expect(noReason.status).toBe(400);
    const cancelled = await auth(request(app).post(`/api/learn/admin/cohorts/sessions/${second.body.session.id}/cancel`), adminUser)
      .send({ cancelled_reason: 'Mentor is away that week.' });
    expect(cancelled.status).toBe(200);
    expect(cancelled.body.session.status).toBe('cancelled');
    const cancelDone = await auth(request(app).post(`/api/learn/admin/cohorts/sessions/${sessionId}/cancel`), adminUser)
      .send({ cancelled_reason: 'Too late.' });
    expect(cancelDone.status).toBe(409);
  });

  // ── 842: Attendance tracker ───────────────────────────────────────
  test('842: attendance is marked only on a completed session, only for enrolled learners; re-marking updates the row', async () => {
    // A fresh scheduled session takes no attendance.
    const pending = await auth(request(app).post(`/api/learn/admin/cohorts/${cohortId}/sessions`), adminUser)
      .send({ title: 'Week 3: valves', scheduled_at: futureTime(16, 14), duration_minutes: 60, mode: 'online' });
    expect(pending.status).toBe(201);
    const early = await auth(request(app).post(`/api/learn/admin/cohorts/sessions/${pending.body.session.id}/attendance`), adminUser)
      .send({ marks: [{ learner_id: learnerUser.id, status: 'present' }] });
    expect(early.status).toBe(409);
    expect(early.body.code).toBe('session_not_completed');

    // Marking a learner who is not enrolled is a per-learner error
    // (G16-B14): the batch succeeds with no rows and reports the bad
    // learner instead of failing the whole batch.
    const outsider = await auth(request(app).post(`/api/learn/admin/cohorts/sessions/${sessionId}/attendance`), adminUser)
      .send({ marks: [{ learner_id: stranger.id, status: 'present' }] });
    expect(outsider.status).toBe(200);
    expect(outsider.body.attendance).toHaveLength(0);
    expect(outsider.body.errors).toHaveLength(1);
    expect(outsider.body.errors[0].learnerId).toBe(stranger.id);
    expect(outsider.body.errors[0].code).toBe('learner_not_enrolled');

    // Marking works on the completed session; re-marking updates it.
    const marked = await auth(request(app).post(`/api/learn/admin/cohorts/sessions/${sessionId}/attendance`), adminUser)
      .send({ marks: [{ learner_id: learnerUser.id, status: 'present', note: 'On time.' }] });
    expect(marked.status).toBe(200);
    expect(marked.body.attendance).toHaveLength(1);
    expect(marked.body.attendance[0].status).toBe('present');
    const remarked = await auth(request(app).post(`/api/learn/admin/cohorts/sessions/${sessionId}/attendance`), adminUser)
      .send({ marks: [{ learner_id: learnerUser.id, status: 'late', note: 'Ten minutes late.' }] });
    expect(remarked.status).toBe(200);
    expect(remarked.body.attendance[0].status).toBe('late');

    // The learner reads their own attendance; a stranger reads 404.
    const mine = await auth(request(app).get(`/api/learn/learner/cohorts/${cohortId}/attendance/mine`), learnerUser);
    expect(mine.status).toBe(200);
    expect(mine.body.attendance).toHaveLength(1);
    expect(mine.body.attendance[0].status).toBe('late');
    const strangerRead = await auth(request(app).get(`/api/learn/learner/cohorts/${cohortId}/attendance/mine`), stranger);
    expect(strangerRead.status).toBe(404);
  });

  // ── 844: Cohort announcement feed ─────────────────────────────────
  test('844: an admin posts announcements; only enrolled members read them; an admin can delete a wrong notice', async () => {
    const posted = await auth(request(app).post(`/api/learn/admin/cohorts/${cohortId}/announcements`), adminUser)
      .send({ title: 'Welcome', body: 'Bring your own washers on week one.' });
    expect(posted.status).toBe(201);
    expect(posted.body.announcement.title).toBe('Welcome');

    const mine = await auth(request(app).get(`/api/learn/learner/cohorts/${cohortId}/announcements`), learnerUser);
    expect(mine.status).toBe(200);
    expect(mine.body.announcements).toHaveLength(1);
    const strangerRead = await auth(request(app).get(`/api/learn/learner/cohorts/${cohortId}/announcements`), stranger);
    expect(strangerRead.status).toBe(404);

    const deleted = await auth(request(app).delete(`/api/learn/admin/cohorts/${cohortId}/announcements/${posted.body.announcement.id}`), adminUser).send();
    expect(deleted.status).toBe(200);
    const after = await auth(request(app).get(`/api/learn/learner/cohorts/${cohortId}/announcements`), learnerUser);
    expect(after.body.announcements).toHaveLength(0);
  });

  // ── 845: Completion roster ────────────────────────────────────────
  test('845: the roster derives live from enrollments, guide completions, and attendance; a learner reads only their own row', async () => {
    // The second learner joins the cohort; the stranger does not.
    const joined = await auth(request(app).post(`/api/learn/learner/cohorts/${cohortId}/enroll`), learner2User).send({});
    expect(joined.status).toBe(201);

    // The learner completes one plumbing guide.
    const completed = await auth(request(app).post('/api/learn/completions'), learnerUser)
      .send({ guide_id: FAUCET_GUIDE, difficulty: 'Easy' });
    expect([200, 201]).toContain(completed.status);

    const roster = await auth(request(app).get(`/api/learn/admin/cohorts/${cohortId}/roster`), adminUser);
    expect(roster.status).toBe(200);
    expect(roster.body.roster).toHaveLength(2);
    const learnerRow = roster.body.roster.find((r) => r.learnerId === learnerUser.id);
    const secondRow = roster.body.roster.find((r) => r.learnerId === learner2User.id);
    expect(learnerRow.guidesCompleted).toBeGreaterThanOrEqual(1);
    expect(learnerRow.guidesTotal).toBeGreaterThanOrEqual(learnerRow.guidesCompleted);
    expect(learnerRow.verifiedSkills).toBe(0);
    // One session was completed and attendance was taken on it: the
    // learner was marked late (counts as attended). The second
    // learner enrolled after the session took place, so the session
    // never counts against them (G16-B15(ii)): zero taken, no rate.
    expect(learnerRow.attendance.sessionsTaken).toBe(1);
    expect(learnerRow.attendance.rate).toBe(100);
    expect(secondRow.attendance.sessionsTaken).toBe(0);
    expect(secondRow.attendance.rate).toBe(null);
    expect(learnerRow.completed).toBe(false);

    // A learner reads only their own row; a stranger reads 404.
    const mine = await auth(request(app).get(`/api/learn/learner/cohorts/${cohortId}/roster/mine`), learnerUser);
    expect(mine.status).toBe(200);
    expect(mine.body.row.learnerId).toBe(learnerUser.id);
    const strangerRead = await auth(request(app).get(`/api/learn/learner/cohorts/${cohortId}/roster/mine`), stranger);
    expect(strangerRead.status).toBe(404);
  });

  // ── G16-B6 (841): cohort capacity holds under concurrent enrolls ──
  test('G16-B6: two concurrent enrolls against one remaining seat yield exactly one enrollment', async () => {
    // Three rounds, three fresh one-seat cohorts: a single pair can
    // serialize by luck, but three independent races must all hold.
    for (let round = 0; round < 3; round += 1) {
      const created = await auth(request(app).post('/api/learn/admin/cohorts'), adminUser)
        .send({ program_id: programId, name: `Race cohort ${round}`, starts_on: futureDate(1), ends_on: futureDate(30), capacity: 1 });
      expect(created.status).toBe(201);
      const raceCohortId = created.body.cohort.id;
      const [first, second] = await Promise.all([
        auth(request(app).post(`/api/learn/learner/cohorts/${raceCohortId}/enroll`), learnerUser).send({}),
        auth(request(app).post(`/api/learn/learner/cohorts/${raceCohortId}/enroll`), learner2User).send({}),
      ]);
      const statuses = [first.status, second.status].sort();
      expect(statuses).toEqual([201, 409]);
      const refused = first.status === 409 ? first : second;
      expect(refused.body.code).toBe('cohort_full');
      const { rows } = await pool.query(
        `SELECT COUNT(*)::int AS n FROM learner_cohort_enrollments
          WHERE cohort_id = $1 AND status = 'enrolled'`,
        [raceCohortId],
      );
      expect(rows[0].n).toBe(1);
    }
  });
});
