'use strict';

// Sweep #9 item 3 (D-1987): the recurring scheduler must never spawn a
// duplicate chain. The parent_job_id link plus its partial unique index
// is the fence; these tests pin the scheduler side: the selection query
// excludes parents that already have a successor (linked, or a legacy
// same-title successor in any status), the insert records the parent
// link with ON CONFLICT DO NOTHING, and a conflicted insert sends no
// notification and spawns nothing.

jest.mock('../services/notificationService', () => ({
  sendNotification: jest.fn().mockResolvedValue({ success: true }),
}));
jest.mock('../jobs/jobLockingService', () => ({
  withFencedJobLock: jest.fn(async (_name, fn) => fn(null)),
}));

const { sendNotification } = require('../services/notificationService');
const { spawnRecurringJobsLocked } = require('../jobs/recurringJobScheduler');

const parentJob = {
  id: '11111111-1111-4111-8111-111111111111',
  client_id: '22222222-2222-4222-8222-222222222222',
  title: 'Weekly clean',
  description: 'desc',
  category_id: 1,
  job_type: 'standard',
  budget_min: 50,
  budget_max: 80,
  budget_type: 'fixed',
  location_address: null,
  location_city: 'Springfield',
  location_state: null,
  location_zip: null,
  location_point: null,
  location_lat: null,
  location_lng: null,
  requirements: null,
  urgency: 'normal',
  recurrence: 'weekly',
  preferred_helper_id: null,
  preferred_helper_name: null,
  completed_at: new Date('2026-12-01T00:00:00Z'),
};

function fakeFence({ parents, insertRows }) {
  const calls = [];
  const query = jest.fn(async (sql, params) => {
    calls.push({ sql: String(sql), params });
    if (String(sql).includes('INSERT INTO jobs')) return { rows: insertRows };
    return { rows: parents };
  });
  return { fence: { db: { query } }, calls };
}

beforeEach(() => jest.clearAllMocks());

describe('recurringJobScheduler duplicate-chain fence', () => {
  test('selection excludes parents with a linked or legacy successor and is bounded', async () => {
    const { fence, calls } = fakeFence({ parents: [], insertRows: [] });
    await spawnRecurringJobsLocked(fence);
    const select = calls[0].sql;
    expect(select).toContain('successor.parent_job_id = j.id');
    expect(select).toContain('successor.parent_job_id IS NULL');
    // Legacy guard counts successors in ANY status: a completed legacy
    // successor must not let its parent respawn next to its own chain.
    expect(select).not.toContain("successor.status NOT IN ('completed', 'cancelled', 'closed')");
    expect(select).toContain('LIMIT 500');
  });

  test('spawn records the parent link and conflicts to a no-op', async () => {
    const { fence, calls } = fakeFence({
      parents: [parentJob],
      insertRows: [{ id: '33333333-3333-4333-8333-333333333333' }],
    });
    const result = await spawnRecurringJobsLocked(fence);
    expect(result.spawned).toBe(1);
    const insert = calls.find((c) => c.sql.includes('INSERT INTO jobs'));
    expect(insert.sql).toContain('parent_job_id');
    expect(insert.sql).toContain('ON CONFLICT (parent_job_id) WHERE parent_job_id IS NOT NULL DO NOTHING');
    expect(insert.params).toContain(parentJob.id);
    expect(sendNotification).toHaveBeenCalledTimes(1);
  });

  test('a conflicted insert (successor already exists) spawns nothing and notifies nobody', async () => {
    const { fence } = fakeFence({ parents: [parentJob], insertRows: [] });
    await spawnRecurringJobsLocked(fence);
    expect(sendNotification).not.toHaveBeenCalled();
  });
});
