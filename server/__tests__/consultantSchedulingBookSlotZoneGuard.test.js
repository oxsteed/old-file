'use strict';

// G10-B1: bookTimeSlot's past/future guard must compare the slot's instant
// in its zone, not `new Date(`${date}T${startTime}`)` in the server's
// local zone. At 11:00 UTC a 09:00 America/New_York slot is 3 hours in
// the future (14:00 UTC) but reads as 09:00 UTC to the naive parse, so
// the old guard 400'd it; a 09:00 Pacific/Auckland slot is already past
// (20:00 UTC the day before) but reads as future to a US-local parse.
// The two cases together discriminate in any server zone: the New York
// case catches a UTC server, the Auckland case catches a US server.

const { mockQuery, resetMocks } = require('./setup');

jest.mock('../services/consultingPaymentService', () => ({
  isScheduledSessionPaid: jest.fn().mockResolvedValue(true),
}));
jest.mock('../utils/email', () => ({
  sendEmailOrThrow: jest.fn().mockResolvedValue({}),
}));
jest.mock('../utils/emailTemplate', () => ({
  renderOxSteedEmail: jest.fn().mockReturnValue({ html: '<p>hi</p>', text: 'hi' }),
}));
jest.mock('../services/notificationService', () => ({
  sendNotification: jest.fn().mockResolvedValue({ success: true }),
}));
jest.mock('../services/access/flags', () => ({
  consultantEnforcement: jest.fn().mockReturnValue('off'),
}));
jest.mock('../services/access/consultantGate', () => ({
  checkPayingAccess: jest.fn().mockResolvedValue({ allowed: true }),
  bookingDenial: jest.fn((decision) => ({ error: 'denied', decision })),
}));

const { bookTimeSlot } = require('../controllers/consultantSchedulingController');

beforeEach(() => {
  resetMocks();
  jest.clearAllMocks();
  jest.useFakeTimers();
  jest.setSystemTime(new Date('2026-12-07T11:00:00Z'));
});

afterEach(() => {
  jest.useRealTimers();
});

function routeBookSlot(date, profileZone) {
  mockQuery.mockImplementation(async (sql) => {
    const t = String(sql);
    if (t.includes('FROM consulting_sessions_scheduled css')) {
      return { rows: [{
        id: 'sched-1', session_id: 55, consultant_assigned_id: 'consultant-1',
        user_id: 'client-1', email: 'client@example.invalid', first_name: 'Clara',
      }] };
    }
    // F1b: the eligibility gate query carries approval_status; the
    // guard-zone lookup does not.
    if (t.includes('approval_status')) {
      return { rows: [{ user_id: 'consultant-1', approval_status: 'approved', is_active: true }] };
    }
    if (t.includes('FROM consultant_contractor_profiles')) {
      return { rows: profileZone ? [{ timezone: profileZone }] : [] };
    }
    if (t.includes('get_consultant_available_slots')) return { rows: [{ '1': 1 }] };
    if (t.includes('UPDATE consulting_sessions_scheduled css_target')) {
      return { rows: [{ id: 'sched-1', session_id: 55, scheduled_date: date, scheduled_time: '09:00', status: 'confirmed' }] };
    }
    if (t.includes('SELECT first_name, last_name, email FROM users')) {
      return { rows: [{ first_name: 'Carmen', last_name: 'Consult', email: 'consultant@example.invalid' }] };
    }
    return { rows: [] };
  });
}

function bookReq(overrides) {
  return {
    params: { sessionId: 'sched-1' },
    body: {
      consultantId: 'consultant-1',
      date: '2026-12-07',
      startTime: '09:00',
      timezone: 'America/New_York',
      durationMinutes: 60,
      ...overrides,
    },
    user: { id: 'client-1', role: 'customer' },
  };
}

test('a 09:00 New York slot booked at 06:00 ET is in the future, not the past', async () => {
  routeBookSlot('2026-12-07');
  const res = { status: jest.fn().mockReturnThis(), json: jest.fn() };
  await bookTimeSlot(bookReq({}), res);
  expect(res.status).not.toHaveBeenCalledWith(400);
  expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ id: 'sched-1', status: 'confirmed' }));
  await jest.runAllTimersAsync();
});

test('a 05:00 New York slot booked at 06:00 ET is in the past', async () => {
  routeBookSlot('2026-12-07');
  const res = { status: jest.fn().mockReturnThis(), json: jest.fn() };
  await bookTimeSlot(bookReq({ startTime: '05:00' }), res);
  expect(res.status).toHaveBeenCalledWith(400);
  expect(res.json).toHaveBeenCalledWith({ error: 'Cannot book sessions in the past' });
});

test('without a posted zone the consultant canonical zone decides the guard', async () => {
  // 09:00 Auckland on Dec 7 is 20:00 UTC on Dec 6 — already past at
  // 11:00 UTC — while a US-local parse of 09:00 would read as future.
  routeBookSlot('2026-12-07', 'Pacific/Auckland');
  const res = { status: jest.fn().mockReturnThis(), json: jest.fn() };
  const req = bookReq({});
  delete req.body.timezone;
  await bookTimeSlot(req, res);
  expect(res.status).toHaveBeenCalledWith(400);
  expect(res.json).toHaveBeenCalledWith({ error: 'Cannot book sessions in the past' });
});
