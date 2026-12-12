'use strict';

// G4R-B4 (D-2018): the work record freezes at completion/closure except
// aftercare append; progress/material writes refuse and never re-notify.
const mockDb = { query: jest.fn() };
jest.mock('../db', () => ({ query: jest.fn() }));
jest.mock('../utils/transaction', () => ({
  withTransaction: jest.fn(async (pool, op) => op(mockDb)),
}));
jest.mock('../services/access/accessService', () => ({
  can: jest.fn().mockResolvedValue({ allowed: true }),
}));
jest.mock('../services/notificationService', () => ({
  sendNotification: jest.fn().mockResolvedValue({ success: true }),
}));

const { sendNotification } = require('../services/notificationService');
const work = require('../services/helperWorkService');

const JOB_ID = '11111111-1111-4111-8111-111111111111';
const HELPER = '44444444-4444-4444-8444-444444444444';
const CLIENT = '33333333-3333-4333-8333-333333333333';
const REQUEST_ID = '55555555-5555-4555-8555-555555555555';
const stored = {
  checklist: [{ label: 'Done thing', done: true }],
  private_notes: 'notes',
  handover: 'handover text',
  aftercare: 'water daily',
};

function scriptDb(status) {
  const calls = [];
  mockDb.query.mockImplementation(async (sql, params) => {
    calls.push({ sql, params });
    if (/FROM jobs/.test(sql)) {
      return { rows: [{ id: JOB_ID, client_id: CLIENT, assigned_helper_id: HELPER, status }] };
    }
    if (/SELECT checklist, private_notes, handover, aftercare FROM helper_job_work/.test(sql)) {
      return { rows: [{ ...stored }] };
    }
    if (/UPDATE helper_job_work SET/.test(sql)) return { rows: [{ version: 3 }] };
    if (/INSERT INTO helper_work_updates/.test(sql)) {
      return { rows: [{ id: 9, body: params[2], created_at: new Date() }] };
    }
    if (/COUNT\(\*\)/.test(sql)) return { rows: [{ n: 0 }] };
    if (/INSERT INTO helper_job_work_materials/.test(sql)) return { rows: [{ id: 4 }] };
    if (/FROM helper_job_work_materials WHERE id/.test(sql)) {
      return { rows: [{ id: 4, recorded_by: HELPER }] };
    }
    return { rows: [] };
  });
  return calls;
}

const saveBody = (overrides = {}) => ({
  expectedVersion: 2,
  checklist: stored.checklist,
  private_notes: stored.private_notes,
  handover: stored.handover,
  aftercare: stored.aftercare,
  ...overrides,
});

beforeEach(() => jest.clearAllMocks());

test.each(['completed', 'closed'])('progress publish refuses on a %s job and does not notify', async (status) => {
  scriptDb(status);
  await expect(work.publish(JOB_ID, HELPER, { body: 'late update', requestId: REQUEST_ID }))
    .rejects.toMatchObject({ statusCode: 409, code: 'work_read_only' });
  expect(sendNotification).not.toHaveBeenCalled();
});

test('handover rewrite on a completed job refuses and does not re-notify', async () => {
  scriptDb('completed');
  await expect(work.save(JOB_ID, HELPER, saveBody({ handover: 'rewritten' })))
    .rejects.toMatchObject({ statusCode: 409, code: 'work_read_only' });
  expect(sendNotification).not.toHaveBeenCalled();
});

test('checklist or notes changes on a closed job refuse', async () => {
  scriptDb('closed');
  await expect(work.save(JOB_ID, HELPER, saveBody({ checklist: [] })))
    .rejects.toMatchObject({ code: 'work_read_only' });
  scriptDb('closed');
  await expect(work.save(JOB_ID, HELPER, saveBody({ private_notes: 'edited' })))
    .rejects.toMatchObject({ code: 'work_read_only' });
});

test('aftercare edit that is not an append refuses', async () => {
  scriptDb('completed');
  await expect(work.save(JOB_ID, HELPER, saveBody({ aftercare: 'changed entirely' })))
    .rejects.toMatchObject({ code: 'work_read_only' });
  expect(sendNotification).not.toHaveBeenCalled();
});

test('aftercare append on a completed job saves and notifies once', async () => {
  scriptDb('completed');
  const out = await work.save(JOB_ID, HELPER, saveBody({ aftercare: 'water daily\nthen weekly' }));
  expect(out.version).toBe(3);
  expect(sendNotification).toHaveBeenCalledTimes(1);
  expect(sendNotification).toHaveBeenCalledWith(expect.objectContaining({
    userId: CLIENT,
    type: 'helper_aftercare_updated',
    idempotencyKey: `helper-aftercare:${JOB_ID}:3`,
  }));
});

test('materials add and remove refuse after completion', async () => {
  scriptDb('completed');
  await expect(work.addMaterial(JOB_ID, HELPER, { description: 'Pipe', quantity: 1 }))
    .rejects.toMatchObject({ code: 'work_read_only' });
  scriptDb('completed');
  await expect(work.removeMaterial(JOB_ID, HELPER, 4))
    .rejects.toMatchObject({ code: 'work_read_only' });
});

test('in-progress writes still work and notify as before', async () => {
  scriptDb('in_progress');
  const out = await work.publish(JOB_ID, HELPER, { body: 'on site', requestId: REQUEST_ID });
  expect(out.id).toBe(9);
  expect(sendNotification).toHaveBeenCalledWith(expect.objectContaining({ type: 'helper_progress_update' }));
  scriptDb('in_progress');
  await expect(work.save(JOB_ID, HELPER, saveBody({ handover: 'new handover' })))
    .resolves.toMatchObject({ version: 3 });
});
