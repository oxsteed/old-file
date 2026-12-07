'use strict';

// G10-4 residual: cancelling from the admin status dropdown (PATCH
// /consulting/admin/sessions/:id) used to mirror the cancel to the
// scheduled row silently — no notification, no refund_requested on
// record. The mirror now records both and notifies both parties.
// G10-26: the manual follow-up email carries the one-click feedback link.

const { mockQuery, resetMocks } = require('./setup');

jest.mock('../utils/emailTemplate', () => ({
  renderOxSteedEmail: jest.fn(({ intro }) => ({
    html: `<p>${intro || ''}</p>`,
    text: intro || '',
  })),
}));
jest.mock('../services/notificationService', () => ({
  sendNotification: jest.fn().mockResolvedValue({ success: true }),
}));

const { sendEmail } = require('../utils/email');
const { sendNotification } = require('../services/notificationService');
const {
  updateSessionDetails,
  sendSessionFollowUp,
} = require('../controllers/adminConsultingController');

beforeEach(() => {
  resetMocks();
  jest.clearAllMocks();
});

function resMock() {
  return { status: jest.fn().mockReturnThis(), json: jest.fn() };
}

test('dropdown cancel records reason + refund and notifies both parties', async () => {
  mockQuery.mockImplementation(async (sql) => {
    const t = String(sql);
    if (t.includes('SELECT id, status, user_id, email, first_name, consultant_assigned_id FROM consulting_sessions')) {
      return { rows: [{
        id: 55, status: 'scheduled', user_id: 'client-1',
        email: 'client@example.invalid', first_name: 'Clara',
        consultant_assigned_id: 'consultant-1',
      }] };
    }
    if (t.includes('UPDATE consulting_sessions') && t.includes('RETURNING *')) {
      return { rows: [{ id: 55, status: 'cancelled' }] };
    }
    if (t.includes('UPDATE consulting_sessions_scheduled')) {
      return { rows: [{ id: 7 }] };
    }
    if (t.includes('SELECT email, first_name FROM users')) {
      return { rows: [{ email: 'consultant@example.invalid', first_name: 'Carmen' }] };
    }
    return { rows: [] };
  });

  const res = resMock();
  await updateSessionDetails(
    {
      params: { id: '55' },
      body: { status: 'cancelled', reason: 'Client asked to cancel', refund_requested: true },
      user: { id: 'admin-1' },
    },
    res,
  );
  expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ status: 'cancelled' }));

  const mirror = mockQuery.mock.calls.find(([sql]) => sql.includes('UPDATE consulting_sessions_scheduled'));
  expect(mirror).toBeDefined();
  expect(mirror[1]).toEqual(['Client asked to cancel', true, 'admin-1', '55']);

  expect(sendNotification).toHaveBeenCalledTimes(2);
  expect(sendNotification).toHaveBeenCalledWith(expect.objectContaining({
    userId: 'client-1',
    type: 'consulting_session_cancelled',
    action_url: '/consulting/portal',
  }));
  expect(sendNotification).toHaveBeenCalledWith(expect.objectContaining({
    userId: 'consultant-1',
    type: 'consulting_session_cancelled',
    action_url: '/consulting/contractor-dashboard',
  }));
  const notifiedData = sendNotification.mock.calls[0][0].data;
  expect(notifiedData).toMatchObject({ session_id: '55', refund_requested: true });

  const emailed = sendEmail.mock.calls.map(([arg]) => arg.to);
  expect(emailed).toContain('client@example.invalid');
  expect(emailed).toContain('consultant@example.invalid');
});

test('re-cancelling an already-cancelled session notifies nobody', async () => {
  mockQuery.mockImplementation(async (sql) => {
    const t = String(sql);
    if (t.includes('SELECT id, status, user_id, email, first_name, consultant_assigned_id FROM consulting_sessions')) {
      return { rows: [{
        id: 55, status: 'cancelled', user_id: 'client-1',
        email: 'client@example.invalid', first_name: 'Clara',
        consultant_assigned_id: 'consultant-1',
      }] };
    }
    if (t.includes('UPDATE consulting_sessions') && t.includes('RETURNING *')) {
      return { rows: [{ id: 55, status: 'cancelled' }] };
    }
    return { rows: [] };
  });

  const res = resMock();
  await updateSessionDetails(
    { params: { id: '55' }, body: { status: 'cancelled' }, user: { id: 'admin-1' } },
    res,
  );
  expect(sendNotification).not.toHaveBeenCalled();
  expect(sendEmail).not.toHaveBeenCalled();
});

test('manual follow-up email carries the feedback link and records the send', async () => {
  mockQuery.mockImplementation(async (sql, params) => {
    const t = String(sql);
    if (t.includes('SELECT * FROM consulting_sessions WHERE id')) {
      return { rows: [{
        id: 56, status: 'completed', email: 'client@example.invalid', first_name: 'Alex',
      }] };
    }
    if (t.includes('SELECT css.id AS scheduled_id')) {
      return { rows: [{ scheduled_id: null }] };
    }
    if (t.includes('UPDATE consulting_sessions')) return { rows: [] };
    if (t.includes('INSERT INTO consulting_session_followups')) return { rows: [] };
    return { rows: [] };
  });

  const res = resMock();
  await sendSessionFollowUp({ params: { id: '56' } }, res);
  expect(res.json).toHaveBeenCalledWith({ message: 'Follow-up email sent' });

  expect(sendEmail).toHaveBeenCalledTimes(1);
  const sent = sendEmail.mock.calls[0][0];
  expect(sent.to).toBe('client@example.invalid');
  expect(sent.text).toContain('/consulting/feedback/56/');

  // A completed session records 'post_session', so the cron skips it.
  expect(mockQuery).toHaveBeenCalledWith(
    expect.stringContaining('INSERT INTO consulting_session_followups (session_id'),
    [56, 'post_session'],
  );
});
