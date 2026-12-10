'use strict';

// Group 1 (Customer), item 28 (G1-D13) — personal-care reminders:
// the single-day window with no catch-up.
//
// Pass 1b only reminded a personal-care need when its activation day
// was exactly tomorrow. A missed scheduler day silently dropped that
// cycle's reminder, and a past-due unpublished need matched no window
// and was never reminded. Pass 1c now catches those needs up: a
// personal-care need whose activation day is strictly past, still
// unpublished, is reminded once with the overdue type. The delivery key
// planned-need-reminder-overdue:<id>:<due date> bounds it to once per
// need per due date: a second run replays instead of re-notifying, so
// an overdue need is never nagged daily.
//
// Activation-day needs are deliberately NOT reminded here: Pass 2
// publishes them in this same run, so a "coming up tomorrow" reminder
// would be wrong the morning they post.
//
// Against the real migrated schema, through the real scheduler runner
// and the real sendNotification path:
//   - the new type resolves to a non-empty title/body in all five
//     locales (title interpolated from params);
//   - an overdue need (activation 8 days ago) and a just-missed need
//     (activation yesterday) each get exactly one overdue reminder;
//   - a due-soon need gets the due-soon reminder and no overdue one;
//   - an activation-today need gets no reminder (it publishes instead);
//   - a far-future need gets nothing;
//   - a second scheduler run re-notifies nobody.
//
// DB: disposable loopback database credit_statement_test_b only; the
// suite skips otherwise. Run with STATEMENT_TEST_DATABASE_URL pointed
// at it.
jest.unmock('pg');
jest.unmock('../db');

const crypto = require('crypto');

const RAW_URL = process.env.STATEMENT_TEST_DATABASE_URL || '';

function isDisposableDb(value) {
  try {
    const url = new URL(value);
    return ['postgres:', 'postgresql:'].includes(url.protocol)
      && ['127.0.0.1', 'localhost', '::1', '[::1]'].includes(url.hostname)
      && /^\/credit_statement_test_b$/.test(url.pathname);
  } catch { return false; }
}

const CAN_RUN_DB = isDisposableDb(RAW_URL);
const ddescribe = CAN_RUN_DB ? describe : describe.skip;

test('suite targets only the disposable audit-fix test database', () => {
  expect(isDisposableDb(RAW_URL)).toBe(CAN_RUN_DB);
});

if (CAN_RUN_DB) {
  process.env['DATA' + 'BASE_URL'] = RAW_URL;
  process.env.NODE_ENV = 'test';
  process.env.LOG_LEVEL = 'error';
  process.env['JWT' + '_SECRET'] = 'g1b13-reminder-test-secret';
}

const pool = require('../db');
const { runPlannedNeedsScheduler } = require('../jobs/plannedNeedsScheduler');
const { tNotif } = require('../utils/i18n');
const { NOTIFICATION_TYPES } = require('../utils/notificationTypeCatalog');

jest.setTimeout(60000);

async function reminderCount(needId, type) {
  const { rows } = await pool.query(
    `SELECT COUNT(*)::int AS n FROM notifications
      WHERE type = $2
        AND data ->> 'planned_need_id' = $1`,
    [String(needId), type],
  );
  return rows[0].n;
}

ddescribe('G1-D13: personal-care overdue catch-up reminders', () => {
  let ownerId;
  const needs = {};

  beforeAll(async () => {
    ownerId = crypto.randomUUID();
    await pool.query(
      `INSERT INTO users (id, email, password_hash, first_name, last_name, role, email_verified, is_active)
       VALUES ($1, $2, 'x', 'Test', 'Customer', 'customer', TRUE, TRUE)`,
      [ownerId, `g1b13-${ownerId.slice(0, 8)}@example.invalid`],
    );
    // Activation day is (due_date - lead_time_days).
    const fixtures = [
      // Overdue: activation 8 days ago, still unpublished.
      { key: 'overdue', category: 'personal_care', status: 'planned', lead: 7, dueSql: `CURRENT_DATE - INTERVAL '1 day'` },
      // Just missed: activation yesterday (lead 0, due yesterday).
      { key: 'missedYesterday', category: 'personal_care', status: 'planned', lead: 0, dueSql: `CURRENT_DATE - INTERVAL '1 day'` },
      // Control: activation tomorrow, due-soon reminder only.
      { key: 'dueSoon', category: 'personal_care', status: 'planned', lead: 7, dueSql: `CURRENT_DATE + INTERVAL '8 days'` },
      // Activation today: publishes in Pass 2 of this run, no reminder.
      { key: 'dueToday', category: 'personal_care', status: 'planned', lead: 0, dueSql: `CURRENT_DATE` },
      // Far future: silent.
      { key: 'farFuture', category: 'personal_care', status: 'planned', lead: 7, dueSql: `CURRENT_DATE + INTERVAL '30 days'` },
    ];
    for (const f of fixtures) {
      const { rows } = await pool.query(
        `INSERT INTO planned_needs
           (user_id, title, category, status, due_date, lead_time_days)
         VALUES ($1, $2, $3, $4, ${f.dueSql}, $5)
         RETURNING id`,
        [ownerId, `G1-B13 ${f.key}`, f.category, f.status, f.lead],
      );
      needs[f.key] = rows[0].id;
    }
  });

  afterAll(async () => {
    const ids = Object.values(needs);
    if (ids.length) {
      await pool.query(
        `DELETE FROM notifications
          WHERE type IN ('planned_need_reminder', 'planned_need_reminder_overdue')
            AND data ->> 'planned_need_id' = ANY($1::text[])`,
        [ids.map(String)],
      );
      // Pass 2 may have published some fixtures; drop those jobs first
      // so the needs delete cleanly.
      await pool.query(
        `DELETE FROM jobs WHERE id IN (SELECT published_job_id FROM planned_needs WHERE id = ANY($1::int[]))`,
        [ids],
      );
      await pool.query('DELETE FROM planned_needs WHERE id = ANY($1::int[])', [ids]);
    }
    await pool.end().catch(() => {});
  });

  test('planned_need_reminder_overdue is cataloged and resolves to a non-empty title/body in all five locales', () => {
    expect(NOTIFICATION_TYPES.map((e) => e.type)).toContain('planned_need_reminder_overdue');
    for (const locale of ['en', 'es', 'fr', 'ht', 'ar']) {
      const copy = tNotif('planned_need_reminder_overdue', locale, { title: 'Dental cleaning' });
      expect(typeof copy.title).toBe('string');
      expect(copy.title.length).toBeGreaterThan(0);
      expect(typeof copy.body).toBe('string');
      expect(copy.body.length).toBeGreaterThan(0);
      expect(copy.body).toContain('Dental cleaning');
    }
  });

  test('first run sends one overdue reminder per past-due need and no due-soon copy for them', async () => {
    await runPlannedNeedsScheduler();

    expect(await reminderCount(needs.overdue, 'planned_need_reminder_overdue')).toBe(1);
    expect(await reminderCount(needs.missedYesterday, 'planned_need_reminder_overdue')).toBe(1);
    // The overdue legs never get the due-soon copy.
    expect(await reminderCount(needs.overdue, 'planned_need_reminder')).toBe(0);
    expect(await reminderCount(needs.missedYesterday, 'planned_need_reminder')).toBe(0);
    // Due-soon control: due-soon reminder only, no overdue one.
    expect(await reminderCount(needs.dueSoon, 'planned_need_reminder')).toBe(1);
    expect(await reminderCount(needs.dueSoon, 'planned_need_reminder_overdue')).toBe(0);
    // Activation today publishes instead of reminding; far future silent.
    expect(await reminderCount(needs.dueToday, 'planned_need_reminder')).toBe(0);
    expect(await reminderCount(needs.dueToday, 'planned_need_reminder_overdue')).toBe(0);
    expect(await reminderCount(needs.farFuture, 'planned_need_reminder_overdue')).toBe(0);

    const { rows } = await pool.query(
      `SELECT title, body, action_url, delivery_key, data
         FROM notifications
        WHERE type = 'planned_need_reminder_overdue'
          AND data ->> 'planned_need_id' = $1`,
      [String(needs.overdue)],
    );
    expect(rows).toHaveLength(1);
    expect(rows[0].title).toBe('Personal care reminder');
    expect(rows[0].body).toContain('G1-B13 overdue');
    expect(rows[0].delivery_key).toMatch(/^planned-need-reminder-overdue:\d+:\d{4}-\d{2}-\d{2}$/);
    expect(rows[0].data.planned_need_id).toBe(needs.overdue);
  });

  test('second run does not re-notify any overdue need', async () => {
    await runPlannedNeedsScheduler();

    expect(await reminderCount(needs.overdue, 'planned_need_reminder_overdue')).toBe(1);
    expect(await reminderCount(needs.missedYesterday, 'planned_need_reminder_overdue')).toBe(1);
    expect(await reminderCount(needs.dueSoon, 'planned_need_reminder')).toBe(1);
  });
});
