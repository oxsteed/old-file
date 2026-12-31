'use strict';

// Actual createJob handler, synthetic transaction/query/storage/notification
// boundaries. The transaction fixture serializes only the actor+request
// advisory lock used by the handler; ledger and job writes stage until commit.
const { mockQuery, resetMocks } = require('./setup');
jest.mock('../utils/transaction', () => ({ ...jest.requireActual('../utils/transaction'), withTransaction: jest.fn() }));
jest.mock('../services/matchService', () => ({ scoreAndMatch: jest.fn().mockResolvedValue({ total: 3, notified: 2 }) }));
jest.mock('../utils/storage', () => ({
  uploadFile: jest.fn(), getPublicUrl: jest.fn(key => `https://oxsteed.com/api/storage/public/${key}`), deleteFile: jest.fn().mockResolvedValue(undefined),
}));
jest.mock('../controllers/customer360Controller', () => ({ notifyWatchers: jest.fn().mockResolvedValue(undefined) }));
jest.mock('../growth/emit', () => ({ emitDomainEvent: jest.fn().mockResolvedValue(undefined) }));

const controller = require('../controllers/jobController');
const storage = require('../utils/storage');
const { withTransaction } = require('../utils/transaction');
const { scoreAndMatch } = require('../services/matchService');
const { notifyWatchers } = require('../controllers/customer360Controller');
const { emitDomainEvent } = require('../growth/emit');

const ACTOR = '11111111-1111-4111-8111-111111111111';
const OTHER = '22222222-2222-4222-8222-222222222222';
const KEY = 'a3333333-3333-4333-8333-333333333333';
const BODY = {
  title: 'Repair a broken garden fence',
  description: 'The garden fence needs replacement of a broken section, including matching existing timber and fittings.',
  location_city: 'Austin', location_country: 'US',
  budget_type: 'fixed', currency_code: 'USD', budget_min_cents: 10000, budget_max_cents: 10000,
};
const photo = data => ({ buffer: Buffer.from(data), originalname: 'sample.jpg', mimetype: 'image/jpeg' });
let jobs, ledger, outbox, lockTails, calls, sequence, failOutbox, failCommitAfterWrite, failCommitBeforeWrite, deletedDrafts;

function rowKey(actor, key) { return `${String(actor).toLowerCase()}:${String(key).toLowerCase()}`; }

async function lock(key) {
  const prior = lockTails.get(key) || Promise.resolve();
  let release;
  const tail = new Promise(resolve => { release = resolve; });
  lockTails.set(key, tail);
  await prior;
  return () => { release(); };
}

beforeEach(() => {
  resetMocks();
  jest.clearAllMocks();
  jobs = new Map(); ledger = new Map(); outbox = []; lockTails = new Map(); calls = []; sequence = 0;
  failOutbox = false; failCommitAfterWrite = false; failCommitBeforeWrite = false; deletedDrafts = [];
  storage.uploadFile.mockImplementation(async () => `jobs/test-${storage.uploadFile.mock.calls.length}.jpg`);
  withTransaction.mockImplementation(async (_pool, operation) => {
    const stagedJobs = new Map(); const stagedLedger = new Map(); const stagedOutbox = [];
    let release;
    const client = { query: async (sql, args = []) => {
      calls.push({ sql, args });
      if (sql.includes('pg_advisory_xact_lock')) { release = await lock(args[0]); return { rows: [] }; }
      if (sql.startsWith('SET LOCAL')) return { rows: [] };
      if (sql.includes('FROM job_creation_requests')) {
        const row = ledger.get(rowKey(args[0], args[1]));
        return { rows: row ? [row] : [] };
      }
      if (sql.includes('SELECT * FROM jobs WHERE id =') && sql.includes('client_id =')) {
        const row = jobs.get(args[0]);
        return { rows: row?.client_id === args[1] && !row.deleted_at ? [row] : [] };
      }
      if (sql.includes('INSERT INTO jobs')) {
        const id = `00000000-0000-4000-8000-${String(++sequence).padStart(12, '0')}`;
        const row = { id, client_id: args[0], title: args[1], description: args[2], status: 'published', version: 1, revision: 1,
          currency_code: args[32], budget_min_cents: args[33], budget_max_cents: args[34], media_urls: args[23] };
        stagedJobs.set(id, row);
        return { rows: [row] };
      }
      if (sql.includes('INSERT INTO job_event_outbox')) {
        if (failOutbox) throw new Error('synthetic outbox write failure');
        stagedOutbox.push(args);
        return { rows: [{ id: 1 }] };
      }
      if (sql.includes('INSERT INTO job_creation_requests')) {
        const key = rowKey(args[0], args[1]);
        if (ledger.has(key)) throw new Error('duplicate actor/request');
        stagedLedger.set(key, { request_hash: args[2], job_id: args[3], match_count: null, notify_count: null });
        return { rows: [] };
      }
      throw new Error('Unexpected tx query: ' + sql);
    } };
    try {
      const result = await operation(client);
      if (failCommitBeforeWrite && stagedJobs.size) { failCommitBeforeWrite = false; throw new Error('synthetic commit rejected'); }
      for (const [key, row] of stagedJobs) jobs.set(key, row);
      for (const [key, row] of stagedLedger) ledger.set(key, row);
      outbox.push(...stagedOutbox);
      if (failCommitAfterWrite && stagedJobs.size) { failCommitAfterWrite = false; throw new Error('synthetic uncertain commit acknowledgement'); }
      return result;
    } finally { release?.(); }
  });
  mockQuery.mockImplementation(async (sql, args = []) => {
    calls.push({ sql, args });
    if (sql.includes('DELETE FROM job_drafts')) { deletedDrafts.push(args[0]); return { rows: [] }; }
    if (sql.includes('UPDATE job_creation_requests')) {
      const row = ledger.get(rowKey(args[0], args[1]));
      if (row && row.job_id === args[2]) { row.match_count = args[3]; row.notify_count = args[4]; }
      return { rows: [] };
    }
    throw new Error('Unexpected postcommit query: ' + sql);
  });
});

async function publish({ actor = ACTOR, key = KEY, body = BODY, files = [photo('image')] } = {}) {
  const res = { statusCode: 200, status(code) { this.statusCode = code; return this; }, json(v) { this.body = v; return this; }, set: jest.fn() };
  const next = jest.fn();
  await controller.createJob({ user: { id: actor }, get: name => name === 'Idempotency-Key' ? key : undefined, body, files }, res, next);
  return { res, error: next.mock.calls[0]?.[0] };
}

test('same actor and immutable request key replays the original job, no second upload/job/fanout', async () => {
  const first = await publish();
  const second = await publish();
  expect(first.error).toBeUndefined();
  expect(first.res.statusCode).toBe(201);
  expect(second.error).toBeUndefined();
  expect(second.res.body).toMatchObject({ id: first.res.body.id, replayed: true, match_count: 3, notify_count: 2 });
  expect(jobs.size).toBe(1);
  expect(outbox).toHaveLength(1);
  expect(storage.uploadFile).toHaveBeenCalledTimes(1);
  expect(scoreAndMatch).toHaveBeenCalledTimes(1);
  expect(notifyWatchers).toHaveBeenCalledTimes(1);
  expect(emitDomainEvent).toHaveBeenCalledTimes(1);
  // No proved draft revision on this legacy request: preserve any newer draft.
  expect(deletedDrafts).toHaveLength(0);
});

test('concurrent retries use same actor/key lock, only one job, and do not upload twice', async () => {
  const [first, second] = await Promise.all([publish(), publish({ key: KEY.toUpperCase() })]);
  expect(first.error).toBeUndefined();
  expect(second.error).toBeUndefined();
  expect(first.res.body.id).toBe(second.res.body.id);
  expect([first.res.body.replayed, second.res.body.replayed]).toContain(true);
  expect(jobs.size).toBe(1);
  expect(outbox).toHaveLength(1);
  expect(storage.uploadFile).toHaveBeenCalledTimes(1);
  expect(scoreAndMatch).toHaveBeenCalledTimes(1);
  const locks = calls.filter(({ sql }) => sql.includes('pg_advisory_xact_lock'));
  expect(locks).toHaveLength(2);
  expect(locks[0].args[0]).toBe(locks[1].args[0]);
});

test.each([
  [{ title: 'An intentionally different job title' }, 'image'],
  [{}, 'different-image'],
])('same key with changed body or attachment is a generic conflict', async (patch, content) => {
  await publish();
  const conflict = await publish({ body: { ...BODY, ...patch }, files: [photo(content)] });
  expect(conflict.error).toMatchObject({ status: 409, code: 'job_creation_idempotency_conflict' });
  expect(conflict.res.body).toBeUndefined();
  expect(jobs.size).toBe(1);
  expect(storage.uploadFile).toHaveBeenCalledTimes(1);
});

test('same UUID under a different actor is independent and never returns another actor job', async () => {
  const first = await publish();
  const second = await publish({ actor: OTHER });
  expect(second.res.body.id).not.toBe(first.res.body.id);
  expect(second.res.body.client_id).toBe(OTHER);
  expect(jobs.size).toBe(2);
  expect(outbox).toHaveLength(2);
});

test('failure before commit rolls back job and ledger, cleans uploads, and same-key retry succeeds', async () => {
  failOutbox = true;
  const failed = await publish();
  expect(failed.error).toBeTruthy();
  expect(jobs.size).toBe(0);
  expect(ledger.size).toBe(0);
  expect(storage.deleteFile).toHaveBeenCalledWith('jobs/test-1.jpg');
  failOutbox = false;
  const retried = await publish();
  expect(retried.error).toBeUndefined();
  expect(jobs.size).toBe(1);
  expect(outbox).toHaveLength(1);
  expect(scoreAndMatch).toHaveBeenCalledTimes(1);
});

test('uncertain commit acknowledgement retains committed media and same-key retry finds original job', async () => {
  failCommitAfterWrite = true;
  const failed = await publish();
  expect(failed.error).toBeTruthy();
  expect(jobs.size).toBe(1);
  expect(storage.deleteFile).not.toHaveBeenCalled();
  const retried = await publish();
  expect(retried.res.body).toMatchObject({ id: [...jobs.keys()][0], replayed: true });
  expect(storage.uploadFile).toHaveBeenCalledTimes(1);
  expect(outbox).toHaveLength(1);
  // Matching/watch are best-effort after commit and must not be replayed.
  expect(scoreAndMatch).not.toHaveBeenCalled();
});

test('deleted original job is not recreated under the same key', async () => {
  const first = await publish();
  jobs.get(first.res.body.id).deleted_at = new Date();
  const retry = await publish();
  expect(retry.error).toMatchObject({ status: 409, code: 'job_creation_result_unavailable' });
  expect(jobs.size).toBe(1);
  expect(storage.uploadFile).toHaveBeenCalledTimes(1);
});

test('no key preserves old create behavior; malformed supplied key fails without write', async () => {
  const first = await publish({ key: null });
  const second = await publish({ key: null });
  expect(first.res.body.id).not.toBe(second.res.body.id);
  expect(ledger.size).toBe(0);
  const invalid = await publish({ key: 'bad-key' });
  expect(invalid.error).toMatchObject({ status: 400, code: 'validation_failed' });
  expect(jobs.size).toBe(2);
});


test('UUID body alias and header replay same fingerprint with reordered object keys', async () => {
  const first = await publish({ key: null, body: { ...BODY, clientRequestId: KEY } });
  expect(first.error).toBeUndefined();
  const reversed = Object.fromEntries(Object.entries(BODY).reverse());
  const replay = await publish({ key: KEY, body: reversed });
  expect(replay.res.body).toMatchObject({ id: first.res.body.id, replayed: true });
  expect(storage.uploadFile).toHaveBeenCalledTimes(1);
});

test('replay resolves committed identity before time-sensitive creation validation', async () => {
  const time = Date.now();
  const scheduled = new Date(time + 24 * 3600 * 1000).toISOString();
  const body = { ...BODY, scheduled_date: scheduled };
  const first = await publish({ body });
  expect(first.error).toBeUndefined();
  const clock = jest.spyOn(Date, 'now').mockReturnValue(time + 48 * 3600 * 1000);
  try {
    const replay = await publish({ body });
    expect(replay.res.body).toMatchObject({ id: first.res.body.id, replayed: true });
    expect(storage.uploadFile).toHaveBeenCalledTimes(1);
  } finally { clock.mockRestore(); }
});

test('rejected commit after ledger staging verifies absence under lock, cleans upload, retries safely', async () => {
  failCommitBeforeWrite = true;
  const failed = await publish();
  expect(failed.error).toBeTruthy();
  expect(jobs.size).toBe(0);
  expect(ledger.size).toBe(0);
  expect(storage.deleteFile).toHaveBeenCalledWith('jobs/test-1.jpg');
  const retry = await publish();
  expect(retry.error).toBeUndefined();
  expect(jobs.size).toBe(1);
  expect(outbox).toHaveLength(1);
});


test('concurrent retry wins after a rejected commit while cleanup waits on the same lock; retain uncertain old media', async () => {
  failCommitBeforeWrite = true;
  const [first, second] = await Promise.all([publish(), publish()]);
  const failed = first.error ? first : second;
  const succeeded = first.error ? second : first;
  expect(failed.error).toBeTruthy();
  expect(succeeded.error).toBeUndefined();
  expect(jobs.size).toBe(1);
  expect(ledger.size).toBe(1);
  expect(outbox).toHaveLength(1);
  expect(storage.uploadFile).toHaveBeenCalledTimes(2);
  // First attempt's media is now an orphan, but an uncertain retry must
  // never delete an object that the committed winner could reference.
  expect(storage.deleteFile).not.toHaveBeenCalled();
  expect(scoreAndMatch).toHaveBeenCalledTimes(1);
});
