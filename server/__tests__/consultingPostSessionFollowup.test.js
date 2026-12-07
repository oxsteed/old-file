'use strict';

// G10-26: the 18:00 post-session cron must cover admin-created sessions
// (no scheduled row), retry completions missed while workers were down
// (30-day window, not today-only), and send a feedback link that the
// manual follow-up email also carries.

const { mockQuery, resetMocks } = require('./setup');

jest.mock('../utils/emailTemplate', () => ({
  renderOxSteedEmail: jest.fn(({ intro, bodyText }) => ({
    html: `<p>${intro || ''}${bodyText || ''}</p>`,
    text: `${intro || ''}\n${bodyText || ''}`,
  })),
}));

const { sendEmailOrThrow } = require('../utils/email');
const { runConsultingPostSessionFollowup } = require('../jobs/consultingPostSessionFollowup');

beforeEach(() => {
  resetMocks();
  jest.clearAllMocks();
});

function routeCron() {
  mockQuery.mockImplementation(async (sql, params) => {
    const t = String(sql);
    if (t.includes('cs.id AS session_id')) {
      // The main scan: one scheduler-created session, one admin-created.
      return { rows: [
        {
          session_id: 55, scheduled_id: 7,
          scheduled_date: '2026-12-05', scheduled_time: '14:00', timezone: 'America/New_York',
          scheduled_at: null, email: 'scheduled@example.invalid', first_name: 'Sara',
          business_name: 'Sara Co', consultant_first_name: 'Carmen', consultant_last_name: 'Consult',
        },
        {
          session_id: 56, scheduled_id: null,
          scheduled_date: null, scheduled_time: null, timezone: null,
          scheduled_at: '2026-12-04T15:00:00.000Z', email: 'admin-created@example.invalid',
          first_name: 'Alex', business_name: 'Alex Co',
          consultant_first_name: null, consultant_last_name: null,
        },
      ] };
    }
    if (t.includes('SELECT css.id AS scheduled_id')) {
      // Token mint: the scheduled session has a row, the admin one does not.
      return { rows: [{ scheduled_id: params[0] === 55 ? 7 : null }] };
    }
    if (t.includes('UPDATE consulting_sessions_scheduled')) return { rows: [] };
    if (t.includes('UPDATE consulting_sessions')) return { rows: [] };
    if (t.includes('FROM consulting_action_items')) return { rows: [] };
    if (t.includes('INSERT INTO consulting_session_followups')) return { rows: [] };
    return { rows: [] };
  });
}

test('emails both a scheduled and an admin-created completed session', async () => {
  routeCron();
  const result = await runConsultingPostSessionFollowup();
  expect(result).toEqual({ total: 2, sent: 2, failed: 0 });
  expect(sendEmailOrThrow).toHaveBeenCalledTimes(2);

  const scheduledEmail = sendEmailOrThrow.mock.calls.find(
    ([arg]) => arg.to === 'scheduled@example.invalid',
  )[0];
  expect(scheduledEmail.idempotencyKey).toBe('consulting-post-session:7');
  expect(scheduledEmail.text).toContain('/consulting/feedback/55/');

  const adminEmail = sendEmailOrThrow.mock.calls.find(
    ([arg]) => arg.to === 'admin-created@example.invalid',
  )[0];
  // No scheduled row: the key binds to the session, never to a null row.
  expect(adminEmail.idempotencyKey).toBe('consulting-post-session:session-56');
  expect(adminEmail.text).toContain('/consulting/feedback/56/');
  expect(adminEmail.text).toContain('12/4/2026');

  // Follow-ups are recorded on the key each session actually has.
  expect(mockQuery).toHaveBeenCalledWith(
    expect.stringContaining('INSERT INTO consulting_session_followups (session_scheduled_id'),
    [7, 'post_session'],
  );
  expect(mockQuery).toHaveBeenCalledWith(
    expect.stringContaining('INSERT INTO consulting_session_followups (session_id'),
    [56, 'post_session'],
  );
});

test('the scan starts from sessions, covers 30 days, and drops the today-only join', async () => {
  routeCron();
  await runConsultingPostSessionFollowup();
  const mainQuery = mockQuery.mock.calls.find(([sql]) => sql.includes('cs.id AS session_id'))[0];
  expect(mainQuery).toContain('FROM consulting_sessions cs');
  expect(mainQuery).toContain('LEFT JOIN consulting_sessions_scheduled css');
  expect(mainQuery).toContain("INTERVAL '30 days'");
  expect(mainQuery).not.toContain('CURRENT_DATE');
  expect(mainQuery).not.toContain("css.status = 'completed'");
  expect(mainQuery).toContain("cs.status = 'completed'");
});

test('a night with nothing due sends nothing', async () => {
  mockQuery.mockImplementation(async (sql) => {
    if (String(sql).includes('cs.id AS session_id')) return { rows: [] };
    return { rows: [] };
  });
  const result = await runConsultingPostSessionFollowup();
  expect(result).toEqual({ total: 0, sent: 0, failed: 0 });
  expect(sendEmailOrThrow).not.toHaveBeenCalled();
});


test('a session with several scheduled rows gets one follow-up email', async () => {
  const row = (scheduledId) => ({
    session_id: 55, scheduled_id: scheduledId, scheduled_date: '2026-12-05', scheduled_time: '14:00',
    timezone: 'America/New_York', scheduled_at: null, email: 'dup@example.invalid', first_name: 'Sara',
    business_name: 'Sara Co', consultant_first_name: 'Carmen', consultant_last_name: 'Consult',
  });
  mockQuery.mockImplementation(async (sql, params) => {
    const t = String(sql);
    if (t.includes('cs.id AS session_id')) return { rows: [row(7), row(8)] };
    if (t.includes('SELECT css.id AS scheduled_id')) return { rows: [{ scheduled_id: 7 }] };
    return { rows: [] };
  });
  const result = await runConsultingPostSessionFollowup();
  expect(result).toEqual({ total: 1, sent: 1, failed: 0 });
  expect(sendEmailOrThrow).toHaveBeenCalledTimes(1);
});

test('a failed follow-up record after a delivered email is retried and still counts as sent', async () => {
  routeCron();
  const base = mockQuery.getMockImplementation();
  let inserts = 0;
  mockQuery.mockImplementation(async (sql, params) => {
    if (String(sql).includes('INSERT INTO consulting_session_followups') && inserts++ === 0) {
      throw new Error('db blip');
    }
    return base(sql, params);
  });
  const result = await runConsultingPostSessionFollowup();
  expect(result).toEqual({ total: 2, sent: 2, failed: 0 });
  expect(inserts).toBe(3);
});
