'use strict';

// G4R-B3 (D-2017): reschedule accept runs the hire availability gate under
// the appointments advisory lock; propose warns instead of refusing.
const mockDb = { query: jest.fn() };
jest.mock('../db', () => ({ query: jest.fn() }));
jest.mock('../utils/transaction', () => ({
  withTransaction: jest.fn(async (pool, op) => op(mockDb)),
}));
jest.mock('../services/notificationService', () => ({
  sendNotification: jest.fn().mockResolvedValue({ success: true }),
}));
jest.mock('../services/helperAvailabilityService', () => ({
  getHelperTimeZone: jest.fn().mockResolvedValue('UTC'),
  isSlotFree: jest.fn(),
}));

const { isSlotFree } = require('../services/helperAvailabilityService');
const service = require('../services/jobRescheduleService');

const JOB_ID = '11111111-1111-4111-8111-111111111111';
const PROPOSAL_ID = '22222222-2222-4222-8222-222222222222';
const CUSTOMER = '33333333-3333-4333-8333-333333333333';
const HELPER = '44444444-4444-4444-8444-444444444444';
const future = () => new Date(Date.now() + 3 * 86400000).toISOString();

function scriptDb({ appointment = false } = {}) {
  const calls = [];
  mockDb.query.mockImplementation(async (sql, params) => {
    calls.push({ sql, params });
    if (/FROM jobs/.test(sql)) {
      return { rows: [{ id: JOB_ID, client_id: CUSTOMER, assigned_helper_id: HELPER, status: 'accepted', scheduled_time: null }] };
    }
    if (/FROM job_reschedule_proposals/.test(sql) && /FOR UPDATE/.test(sql)) {
      return { rows: [{ id: PROPOSAL_ID, job_id: JOB_ID, proposed_by: CUSTOMER, proposed_time: future(), status: 'proposed' }] };
    }
    if (/FROM appointments/.test(sql)) return { rows: appointment ? [{ '?column?': 1 }] : [] };
    if (/FROM bids/.test(sql)) return { rows: [{ eta_hours: 2 }] };
    if (/INSERT INTO job_reschedule_proposals/.test(sql)) {
      return { rows: [{ id: PROPOSAL_ID, proposed_by: CUSTOMER, proposed_time: params[2], previous_time: null, reason: null, status: 'proposed' }] };
    }
    if (/UPDATE job_reschedule_proposals SET status/.test(sql)) {
      return { rows: [{ id: PROPOSAL_ID, proposed_by: CUSTOMER, proposed_time: future(), status: params[1] }] };
    }
    return { rows: [] };
  });
  return calls;
}

beforeEach(() => jest.clearAllMocks());

test('accept refuses a time-off conflict with 409 and leaves the job unmoved', async () => {
  const calls = scriptDb();
  isSlotFree.mockResolvedValue({ free: false, reason: 'blocked' });
  await expect(service.respond(HELPER, JOB_ID, PROPOSAL_ID, { action: 'accept' }))
    .rejects.toMatchObject({ statusCode: 409, code: 'helper_unavailable' });
  // Advisory lock taken before the check, same key as the hire path.
  const lock = calls.find((c) => /pg_advisory_xact_lock/.test(c.sql));
  expect(lock.params).toEqual([`appointments:${HELPER}`]);
  expect(calls.some((c) => /UPDATE jobs SET scheduled_time/.test(c.sql))).toBe(false);
  expect(calls.some((c) => /UPDATE job_reschedule_proposals SET status/.test(c.sql))).toBe(false);
  // Window is the accepted bid duration (2h eta).
  const [, start, end] = isSlotFree.mock.calls[0];
  expect(new Date(end) - new Date(start)).toBe(2 * 3600000);
});

test('accept refuses at the daily limit with the hire capacity code', async () => {
  scriptDb();
  isSlotFree.mockResolvedValue({ free: false, reason: 'daily_capacity' });
  await expect(service.respond(HELPER, JOB_ID, PROPOSAL_ID, { action: 'accept' }))
    .rejects.toMatchObject({ statusCode: 409, code: 'helper_daily_capacity' });
});

test('accept moves the job when the slot is free', async () => {
  const calls = scriptDb();
  isSlotFree.mockResolvedValue({ free: true });
  const out = await service.respond(HELPER, JOB_ID, PROPOSAL_ID, { action: 'accept' });
  expect(out.status).toBe('accepted');
  expect(calls.some((c) => /UPDATE jobs SET scheduled_time/.test(c.sql))).toBe(true);
});

test('accept refuses when an appointment appeared after the proposal', async () => {
  scriptDb({ appointment: true });
  isSlotFree.mockResolvedValue({ free: true });
  await expect(service.respond(HELPER, JOB_ID, PROPOSAL_ID, { action: 'accept' }))
    .rejects.toMatchObject({ statusCode: 409, code: 'use_appointment_reschedule' });
  expect(isSlotFree).not.toHaveBeenCalled();
});

test('propose warns on a conflict instead of refusing', async () => {
  scriptDb();
  isSlotFree.mockResolvedValue({ free: false, reason: 'blocked' });
  const out = await service.propose(CUSTOMER, JOB_ID, { proposedTime: future() });
  expect(out.status).toBe('proposed');
  expect(out.availabilityWarning).toBe('blocked');
});

test('propose carries no warning when the slot is free', async () => {
  scriptDb();
  isSlotFree.mockResolvedValue({ free: true });
  const out = await service.propose(CUSTOMER, JOB_ID, { proposedTime: future() });
  expect(out.availabilityWarning).toBeNull();
});

test('decline does not run the availability gate', async () => {
  scriptDb();
  const out = await service.respond(HELPER, JOB_ID, PROPOSAL_ID, { action: 'decline' });
  expect(out.status).toBe('declined');
  expect(isSlotFree).not.toHaveBeenCalled();
});

test('G4R2-B4: list surfaces the availability warning to the deciding party', async () => {
  scriptDb();
  const pool = require('../db');
  pool.query.mockImplementation(async (sql) => {
    if (/FROM jobs/.test(sql)) {
      return { rows: [{ id: JOB_ID, client_id: CUSTOMER, assigned_helper_id: HELPER, status: 'accepted', scheduled_time: null }] };
    }
    if (/FROM job_reschedule_proposals/.test(sql)) {
      return { rows: [
        { id: PROPOSAL_ID, proposed_by: CUSTOMER, proposed_time: future(), previous_time: null, reason: null, status: 'proposed' },
        { id: '55555555-5555-4555-8555-555555555555', proposed_by: CUSTOMER, proposed_time: future(), previous_time: null, reason: null, status: 'declined' },
      ] };
    }
    if (/FROM bids/.test(sql)) return { rows: [{ eta_hours: 1 }] };
    return { rows: [] };
  });
  isSlotFree.mockResolvedValue({ free: false, reason: 'conflict' });
  const out = await service.list(HELPER, JOB_ID);
  expect(out[0].availabilityWarning).toBe('conflict');
  expect(out[1].availabilityWarning).toBeNull();
  // The job being rescheduled is excluded from its own availability check.
  expect(isSlotFree.mock.calls[0][5]).toEqual({ excludeJobId: JOB_ID });
});
