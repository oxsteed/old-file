'use strict';

// G4R-B4 (D-2018): arrival is bounded late as well as early, and a late
// arrival inside the window is flagged in the response and notification.
const { mockQuery, resetMocks } = require('./setup');

jest.mock('../utils/transaction', () => ({
  withTransaction: jest.fn(async (pool, op) => op({ query: jest.fn(async () => ({ rows: [] })) })),
  withJobTransaction: jest.fn(async (pool, op) => op({
    query: jest.fn(async (sql) => {
      if (/UPDATE jobs SET arrived_at/.test(sql)) {
        return { rows: [{ id: 'job-1', client_id: 'client-1', assigned_helper_id: 'helper-1', status: 'accepted', arrived_at: new Date() }] };
      }
      return { rows: [] };
    }),
  })),
}));
jest.mock('../services/notificationService', () => ({
  sendNotification: jest.fn().mockResolvedValue({ success: true }),
  sendBulkNotification: jest.fn().mockResolvedValue({ success: true }),
}));

const { sendNotification } = require('../services/notificationService');
const jobController = require('../controllers/jobController');

const HOUR = 3600000;
function script({ status = 'accepted', startOffsetH = -0.5, endOffsetH = 1.5 } = {}) {
  const now = new Date();
  mockQuery.mockImplementation(async (sql) => {
    if (/FROM jobs WHERE id = \$1 AND assigned_helper_id/.test(sql)) {
      return { rows: [{ id: 'job-1', client_id: 'client-1', assigned_helper_id: 'helper-1', status, arrived_at: null }] };
    }
    if (/FROM jobs WHERE id = \$1 AND deleted_at IS NULL/.test(sql)) {
      return { rows: [{ id: 'job-1', client_id: 'client-1', assigned_helper_id: 'helper-1', status, attendance_confirmed_at: null }] };
    }
    if (/AS start_at/.test(sql)) {
      return { rows: [{
        start_at: startOffsetH == null ? null : new Date(now.getTime() + startOffsetH * HOUR),
        end_at: endOffsetH == null ? null : new Date(now.getTime() + endOffsetH * HOUR),
        now_at: now,
      }] };
    }
    return { rows: [] };
  });
}
const req = () => ({ params: { id: 'job-1' }, user: { id: 'helper-1', role: 'helper' } });
const res = () => {
  const r = {};
  r.json = jest.fn((b) => { r.body = b; return r; });
  r.status = jest.fn(() => r);
  return r;
};

beforeEach(() => { resetMocks(); jest.clearAllMocks(); });

test('arrival after the scheduled window ends refuses with 409', async () => {
  script({ startOffsetH: -5, endOffsetH: -3 });
  const r = res(); const next = jest.fn();
  await jobController.markJobArrived(req(), r, next);
  expect(next).toHaveBeenCalledTimes(1);
  expect(next.mock.calls[0][0]).toMatchObject({ statusCode: 409, code: 'arrival_window_passed' });
  expect(r.json).not.toHaveBeenCalled();
  expect(sendNotification).not.toHaveBeenCalled();
});

test('arrival on a completed job refuses', async () => {
  script({ status: 'completed' });
  const r = res(); const next = jest.fn();
  await jobController.markJobArrived(req(), r, next);
  expect(next.mock.calls[0][0].code).toBe('invalid_job_state');
});

test('late arrival inside the window is flagged in response and notification', async () => {
  script({ startOffsetH: -1, endOffsetH: 1 });
  const r = res(); const next = jest.fn();
  await jobController.markJobArrived(req(), r, next);
  expect(next).not.toHaveBeenCalled();
  expect(r.body.arrival).toMatchObject({ late: true, late_by_minutes: 60 });
  expect(sendNotification).toHaveBeenCalledWith(expect.objectContaining({
    type: 'job_arrived',
    data: expect.objectContaining({ late: true, late_by_minutes: 60 }),
  }));
});

test('arrival within the grace period is not flagged late', async () => {
  script({ startOffsetH: -0.1, endOffsetH: 2 });
  const r = res(); const next = jest.fn();
  await jobController.markJobArrived(req(), r, next);
  expect(next).not.toHaveBeenCalled();
  expect(r.body.arrival.late).toBe(false);
});

test('early bound still refuses more than 2 hours before start', async () => {
  script({ startOffsetH: 3, endOffsetH: 5 });
  const r = res(); const next = jest.fn();
  await jobController.markJobArrived(req(), r, next);
  expect(next.mock.calls[0][0].code).toBe('arrival_too_early');
});

test('a job with no schedule keeps the unbounded behavior', async () => {
  script({ startOffsetH: null, endOffsetH: null });
  const r = res(); const next = jest.fn();
  await jobController.markJobArrived(req(), r, next);
  expect(next).not.toHaveBeenCalled();
  expect(r.body.arrival).toMatchObject({ late: false, scheduled_start: null });
});

test('G4R2-B3: attendance after the scheduled window ends refuses like arrival', async () => {
  script({ startOffsetH: -5, endOffsetH: -3 });
  const r = res(); const next = jest.fn();
  await jobController.confirmJobAttendance(req(), r, next);
  expect(next).toHaveBeenCalledTimes(1);
  expect(next.mock.calls[0][0]).toMatchObject({ statusCode: 409, code: 'attendance_window_passed' });
  expect(r.json).not.toHaveBeenCalled();
});
