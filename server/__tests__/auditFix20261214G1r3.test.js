'use strict';

// Audit fix 2026-12-14 slice G1R3 (Group 1 Customer re-audit):
// B1 complete published need, A1/A2 cancellation modal currency + notice,
// A3 MyQuotes status/money, B2 expired planned-need job sweep,
// B3 warranty honesty, B4 timeline completeness, B5 dead keys + Unicode
// norm, B6 party-only job timestamps.

const fs = require('node:fs');
const path = require('node:path');
const { mockQuery, resetMocks } = require('./setup');

const root = path.join(__dirname, '..', '..');
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');

beforeEach(() => {
  resetMocks();
  mockQuery.mockImplementation(async () => ({ rows: [], rowCount: 0 }));
});

function mockNeed(status) {
  const calls = [];
  mockQuery.mockImplementation(async (sql, params) => {
    calls.push({ sql, params });
    if (/FROM planned_needs WHERE id = \$1 AND user_id = \$2 FOR UPDATE/.test(sql)) {
      return {
        rows: [{
          id: 'need-1', user_id: 'user-1', status,
          published_job_id: status === 'published' ? 'job-1' : null,
          recurrence_type: 'none', recurrence_interval_days: null,
          estimated_cost: 100, due_date: '2027-06-01', lead_time_days: 7,
        }],
      };
    }
    if (/UPDATE planned_needs/.test(sql)) {
      return { rows: [{ id: 'need-1', status: params[2], actual_cost: params[3] }] };
    }
    return { rows: [], rowCount: 0 };
  });
  return calls;
}

async function completeNeed(body = {}) {
  const { completePlannedNeed } = require('../controllers/plannedNeedsController');
  const req = { user: { id: 'user-1' }, params: { id: 'need-1' }, body };
  const res = { json: jest.fn() };
  const next = jest.fn();
  await completePlannedNeed(req, res, next);
  return { res, next };
}

describe('G1R3-B1 completing a published need is refused', () => {
  test('published need gets 409 and no update or hold release runs', async () => {
    const calls = mockNeed('published');
    const { res, next } = await completeNeed({ actual_cost: 90 });
    expect(res.json).not.toHaveBeenCalled();
    expect(next).toHaveBeenCalledTimes(1);
    const err = next.mock.calls[0][0];
    expect(err.statusCode || err.status).toBe(409);
    expect(err.code).toBe('invalid_state');
    expect(calls.some((c) => /UPDATE planned_needs/.test(c.sql))).toBe(false);
    expect(calls.some((c) => /oxsteed_credit_reservations/.test(c.sql))).toBe(false);
  });

  test.each([-1, 'abc', NaN, Infinity, {}, []])(
    'actual_cost %p is refused with 400 before any update',
    async (actual_cost) => {
      const calls = mockNeed('funding');
      const { res, next } = await completeNeed({ actual_cost });
      expect(res.json).not.toHaveBeenCalled();
      const err = next.mock.calls[0][0];
      expect(err.statusCode || err.status).toBe(400);
      expect(calls.some((c) => /UPDATE planned_needs/.test(c.sql))).toBe(false);
    },
  );

  test('valid actual_cost including 0 still completes', async () => {
    mockNeed('funding');
    const { res, next } = await completeNeed({ actual_cost: 0 });
    expect(next).not.toHaveBeenCalled();
    expect(res.json).toHaveBeenCalledTimes(1);
    expect(res.json.mock.calls[0][0].completed.actual_cost).toBe(0);
  });

  test('omitted actual_cost still completes', async () => {
    mockNeed('planned');
    const { res, next } = await completeNeed({});
    expect(next).not.toHaveBeenCalled();
    expect(res.json).toHaveBeenCalledTimes(1);
  });
});

describe('G1R3-B6 party-only job timestamps', () => {
  test('completion/accepted/started/attendance/auto-confirm stripped for public and linked, kept for parties', () => {
    const { serializeJob, PARTY_ONLY } = require('../services/jobSerializer');
    const fields = [
      'completion_requested_at', 'accepted_at', 'started_at',
      'attendance_confirmed_at', 'completion_auto_confirm_at',
      'dispute_opened_at', 'change_order_rejected_at', 'rescheduled_at',
    ];
    for (const field of fields) expect(PARTY_ONLY).toContain(field);
    const row = {
      id: 'job-1', client_id: 'owner-1', assigned_helper_id: 'helper-1',
      status: 'in_progress',
      ...Object.fromEntries(fields.map((f) => [f, '2026-01-02T00:00:00Z'])),
    };
    for (const role of ['public', 'linked']) {
      const out = serializeJob({ ...row }, { role });
      for (const field of fields) expect(out[field]).toBeUndefined();
    }
    for (const role of ['owner', 'helper', 'admin']) {
      const out = serializeJob({ ...row }, { role });
      for (const field of fields) expect(out[field]).toBe('2026-01-02T00:00:00Z');
    }
  });

  test('getMyJobs nulls party timestamps on rows the caller does not own or help on', () => {
    const controller = read('server/controllers/jobController.js');
    expect(controller).toContain('PARTY_TIMESTAMPS');
  });
});

describe('G1R3-B5 dead keys and Unicode norm', () => {
  test('pastGrants keys are gone from all five common catalogs', () => {
    for (const lang of ['en', 'es', 'fr', 'ht', 'ar']) {
      const catalog = read(`client/src/i18n/locales/${lang}/common.json`);
      expect(catalog).not.toContain('pastGrantsTitle');
      expect(catalog).not.toContain('pastGrantsDescription');
    }
  });

  test('DiyKitPicker norm keeps non-Latin letters', () => {
    const picker = read('client/src/components/DiyKitPicker.jsx');
    expect(picker).toContain('\\p{L}');
    expect(picker).not.toContain('[^a-z0-9]');
  });
});

describe('G1R3-A1/A2 cancellation modal currency and notice', () => {
  test('fee renders through shared exponent-aware formatMoney in bid/job currency', () => {
    const modal = read('client/src/components/JobCancellationConfirmation.jsx');
    expect(modal).toContain("from '../shared/money.js'");
    expect(modal).toContain('bid?.currency_code');
    expect(modal).toContain('job?.currency_code');
    expect(modal).not.toContain('`$${(cents / 100)');
    expect(modal).not.toContain('formatCurrency');
  });

  test('fee correction notice renders only before the corrected schedule', () => {
    const modal = read('client/src/components/JobCancellationConfirmation.jsx');
    expect(modal).toContain('correctedSchedule');
    expect(modal).toMatch(/!correctedSchedule[\s\S]{0,200}feeCorrectionNotice/);
  });

  test('getJobBids carries the fields the modal needs', () => {
    const bids = read('server/controllers/bidController.js');
    const getJobBids = bids.slice(bids.indexOf('exports.getJobBids'), bids.indexOf('exports.getBid'));
    expect(getJobBids).toContain('b.currency_code');
    expect(getJobBids).toContain('b.payment_method');
    expect(getJobBids).toContain('b.cancellation_policy');
  });
});

describe('G1R3-A3 MyQuotes status and money', () => {
  test('status is localized and money is exponent-aware with no USD claim', () => {
    const page = read('client/src/pages/MyQuotesPage.jsx');
    expect(page).not.toContain('{r.status}');
    expect(page).toContain('statusLabel');
    expect(page).toContain("from '../shared/money.js'");
    expect(page).not.toContain("'USD'");
    expect(page).not.toContain('/ 100');
    for (const lang of ['en', 'es', 'fr', 'ht', 'ar']) {
      const legacy = JSON.parse(read(`client/src/locales/${lang}.json`));
      for (const key of ['statusNew', 'statusReviewing', 'statusQuoted', 'statusContacted',
        'statusAccepted', 'statusScheduled', 'statusEnRoute', 'statusStarted',
        'statusWaitingCustomer', 'statusCompleted', 'statusClosed', 'statusCancelled',
        'statusUnknown']) {
        expect(legacy.myQuotes[key]).toBeTruthy();
      }
    }
  });
});

describe('G1R3-B3 warranty honesty', () => {
  test('warranty card data exists only for completed or closed jobs', () => {
    const source = read('client/src/utils/jobDetailModel.js')
      .replace(/export (function|const) /g, '$1 ');
    const model = new Function(`${source}\nreturn { buildJobWarranty };`)();
    expect(model.buildJobWarranty({ id: null }, 'accepted')).toBeNull();
    expect(model.buildJobWarranty({ id: 'a1', warrantyMonths: 12 }, 'in_progress')).toBeNull();
    expect(model.buildJobWarranty({ id: null }, 'completed')).toMatchObject({ source: 'platform_default', months: 6 });
    expect(model.buildJobWarranty({ id: 'a1', warrantyMonths: 12 }, 'closed')).toMatchObject({ source: 'agreement', months: 12 });
    const page = read('client/src/pages/JobDetailPage.jsx');
    expect(page).toContain('buildJobWarranty(agreementInfo, job.status)');
  });
});

describe('G1R3-B4 timeline completeness', () => {
  test('timeline emits attendance, rejected change order, reschedule, dispute', () => {
    const source = read('client/src/utils/jobDetailModel.js')
      .replace(/export (function|const) /g, '$1 ');
    const model = new Function(`${source}\nreturn { buildJobTimeline, JOB_TIMELINE_KEYS };`)();
    const events = model.buildJobTimeline({
      created_at: '2026-01-01T00:00:00Z',
      accepted_at: '2026-01-02T00:00:00Z',
      attendance_confirmed_at: '2026-01-03T00:00:00Z',
      started_at: '2026-01-03T01:00:00Z',
      change_order_rejected_at: '2026-01-04T00:00:00Z',
      rescheduled_at: '2026-01-05T00:00:00Z',
      dispute_opened_at: '2026-01-06T00:00:00Z',
      completed_at: '2026-01-07T00:00:00Z',
    }, []);
    expect(events.map((e) => e.key)).toEqual([
      'posted', 'accepted', 'attendanceConfirmed', 'started',
      'changeOrderRejected', 'rescheduled', 'disputeOpened', 'completed',
    ]);
    for (const key of ['attendanceConfirmed', 'changeOrderRejected', 'rescheduled', 'disputeOpened']) {
      expect(model.JOB_TIMELINE_KEYS[key]).toBeTruthy();
    }
  });

  test('getJob selects the new aggregates and labels exist in five locales', () => {
    const controller = read('server/controllers/jobController.js');
    for (const alias of ['change_order_rejected_at', 'dispute_opened_at', 'rescheduled_at']) {
      expect(controller).toContain(`AS ${alias}`);
    }
    const page = read('client/src/pages/JobDetailPage.jsx');
    for (const key of ['timelineAttendanceConfirmed', 'timelineChangeOrderRejected',
      'timelineRescheduled', 'timelineDisputeOpened']) {
      expect(page).toContain(`jobDetail.${key}`);
      for (const lang of ['en', 'es', 'fr', 'ht', 'ar']) {
        const legacy = JSON.parse(read(`client/src/locales/${lang}.json`));
        const common = JSON.parse(read(`client/src/i18n/locales/${lang}/common.json`));
        expect(legacy.jobDetail[key]).toBeTruthy();
        expect(common.jobDetail[key]).toBe(legacy.jobDetail[key]);
      }
    }
  });
});

describe('G1R3-B2 expired planned-need job sweep', () => {
  test('sweep selects only expired open planned-need jobs, bounded, and cancels each once', async () => {
    const { sweepExpiredPlannedNeedJobs, BATCH_SIZE } = require('../jobs/plannedNeedJobExpiryJob');
    const queries = [];
    const db = {
      query: async (sql, params) => {
        queries.push({ sql, params });
        return {
          rows: [
            { id: 'job-1', title: 'Boiler', client_id: 'user-1', planned_need_id: 'need-1' },
            { id: 'job-2', title: 'Roof', client_id: 'user-2', planned_need_id: 'need-2' },
          ],
        };
      },
    };
    const cancelled = [];
    const notified = [];
    const result = await sweepExpiredPlannedNeedJobs(db, {
      cancelJob: async (opts) => { cancelled.push(opts); return { type: 'pre_acceptance', job: { id: opts.jobId } }; },
      finalize: async () => {},
      notifyOwner: async (job) => { notified.push(job.id); return {success:true}; },
    });
    expect(result).toMatchObject({ expired: 2, held: 0, failed: 0 });
    expect(cancelled.map((c) => c.jobId)).toEqual(['job-1', 'job-2']);
    expect(cancelled[0].actorKind).toBe('system_posting_expiry');
    expect(notified).toEqual(['job-1', 'job-2']);
    const sql = queries[0].sql;
    expect(sql).toContain("status IN ('published', 'matched', 'negotiating')");
    expect(sql).toContain('expires_at <= NOW()');
    expect(sql).toContain('assigned_helper_id IS NULL');
    expect(sql).toContain("pn.status = 'published'");
    expect(queries[0].params).toEqual([BATCH_SIZE]);
    expect(BATCH_SIZE).toBeLessThanOrEqual(200);
  });

  test('pending payments hold the job and raise an exception, state conflicts are benign', async () => {
    const { sweepExpiredPlannedNeedJobs } = require('../jobs/plannedNeedJobExpiryJob');
    const db = {
      query: async () => ({
        rows: [
          { id: 'job-1', title: 'A', client_id: 'u1' },
          { id: 'job-2', title: 'B', client_id: 'u2' },
          { id: 'job-3', title: 'C', client_id: 'u3' },
        ],
      }),
    };
    const exceptions = [];
    const result = await sweepExpiredPlannedNeedJobs(db, {
      cancelJob: async ({ jobId }) => {
        if (jobId === 'job-1') { const e = new Error('hold'); e.code = 'pending_payments'; throw e; }
        if (jobId === 'job-2') { const e = new Error('race'); e.code = 'state_conflict'; throw e; }
        return { type: 'pre_acceptance', job: { id: jobId } };
      },
      finalize: async () => {},
      notifyOwner: async () => {},
      recordException: async (opts) => { exceptions.push(opts); },
    });
    expect(result).toMatchObject({ expired: 1, held: 1, failed: 0 });
    expect(exceptions).toHaveLength(1);
    expect(exceptions[0].referenceId).toContain('job-1');
  });

  test('cancel core refuses a not-yet-expired or helper-assigned job as system_posting_expiry', async () => {
    const { cancelJobTransaction } = require('../services/jobCancellationService');
    for (const job of [
      { id: 'job-1', status: 'published', client_id: 'u1', assigned_helper_id: null, expires_at: new Date(Date.now() + 86400000).toISOString(), deleted_at: null },
      { id: 'job-1', status: 'published', client_id: 'u1', assigned_helper_id: 'h1', expires_at: new Date(Date.now() - 86400000).toISOString(), deleted_at: null },
      { id: 'job-1', status: 'accepted', client_id: 'u1', assigned_helper_id: 'h1', expires_at: new Date(Date.now() - 86400000).toISOString(), deleted_at: null },
    ]) {
      mockQuery.mockImplementation(async (sql) => {
        if (/SELECT \* FROM jobs/.test(sql)) return { rows: [job] };
        return { rows: [], rowCount: 0 };
      });
      await expect(cancelJobTransaction({
        jobId: 'job-1', actorId: null, actorKind: 'system_posting_expiry', reason: 'posting_expired',
      })).rejects.toMatchObject({ code: 'state_conflict' });
    }
  });

  test('cancel core expires the posting without deleting it and releases the need hold', async () => {
    const { cancelJobTransaction } = require('../services/jobCancellationService');
    const calls = [];
    mockQuery.mockImplementation(async (sql, params) => {
      calls.push({ sql, params });
      if (/SELECT \* FROM jobs/.test(sql)) {
        return { rows: [{ id: 'job-1', status: 'published', client_id: 'u1', assigned_helper_id: null, expires_at: new Date(Date.now() - 86400000).toISOString(), deleted_at: null, title: 'Boiler' }] };
      }
      if (/FROM planned_needs/.test(sql) && /published_job_id/.test(sql)) {
        return { rows: [{ id: 'need-1', estimated_cost: 100 }] };
      }
      if (/UPDATE jobs SET/.test(sql)) {
        return { rows: [{ id: 'job-1', status: 'cancelled', client_id: 'u1', title: 'Boiler' }] };
      }
      if (/UPDATE bids SET/.test(sql)) return { rows: [{ id: 'bid-1', helper_id: 'h1' }] };
      return { rows: [], rowCount: 0 };
    });
    const result = await cancelJobTransaction({
      jobId: 'job-1', actorId: null, actorKind: 'system_posting_expiry', reason: 'posting_expired',
    });
    expect(result.type).toBe('pre_acceptance');
    const jobUpdate = calls.find((c) => /UPDATE jobs SET/.test(c.sql));
    expect(jobUpdate.sql).toContain("status = 'cancelled'");
    expect(jobUpdate.sql).toContain('cancelled_at');
    expect(jobUpdate.sql).not.toContain('deleted_at = now()');
    expect(jobUpdate.sql).toContain('expires_at <= NOW()');
    // Hold release path ran for the linked need.
    expect(calls.some((c) => /oxsteed_credit_reservations/.test(c.sql))).toBe(true);
  });

  test('sweep is registered hourly and fenced; owner notice type is cataloged and templated', () => {
    const job = read('server/jobs/plannedNeedJobExpiryJob.js');
    expect(job).toContain('withFencedJobLock');
    expect(job).toContain('planned_need_job_expired');
    const workers = read('server/bootstrap/backgroundWorkers.js');
    expect(workers).toContain('startPlannedNeedJobExpiryJob');
    expect(read('server/utils/notificationTypeCatalog.js')).toContain("type: 'planned_need_job_expired'");
    expect(read('server/utils/i18n.js')).toContain('planned_need_job_expired:');
  });

  test('expired-cancelled posting still reads as expired with a repost path', () => {
    const source = read('client/src/utils/jobDetailModel.js')
      .replace(/export (function|const) /g, '$1 ');
    const model = new Function(`${source}\nreturn { jobPostingState };`)();
    const state = model.jobPostingState({
      status: 'cancelled', cancellation_reason: 'posting_expired',
      expires_at: '2026-01-01T00:00:00Z',
    });
    expect(state.postingExpired).toBe(true);
    expect(state.effectiveStatus).toBe('expired');
    expect(state.biddable).toBe(false);
    const plain = model.jobPostingState({
      status: 'cancelled', cancellation_reason: 'changed plans',
      expires_at: '2026-01-01T00:00:00Z',
    });
    expect(plain.postingExpired).toBe(false);
  });
});

test('OPS028 committed expiry owner notice retries independently of open posting selection', async()=>{
  const {sweepExpiredPlannedNeedJobs}=require('../jobs/plannedNeedJobExpiryJob');
  const job={id:'synthetic-posting',title:'Fixture',client_id:'synthetic-user',planned_need_id:'synthetic-need'};
  let open=true,pending=false,attempts=0;
  const db={query:async sql=>{
    if(sql.includes('JOIN planned_needs'))return{rows:open?[job]:[]};
    if(sql.includes('WHERE planned_expiry_notice_pending'))return{rows:pending?[job]:[]};
    if(sql.includes('SET planned_expiry_notice_pending=FALSE')){pending=false;return {rows:[],rowCount:1};}
    throw Error(sql);
  }};
  const deps={cancelJob:async()=>{open=false;pending=true;return{};},finalize:async()=>{},notifyOwner:async()=>({success:++attempts>1})};
  expect(await sweepExpiredPlannedNeedJobs(db,deps)).toMatchObject({expired:1,notificationErrors:1});
  expect(pending).toBe(true);
  expect(await sweepExpiredPlannedNeedJobs(db,deps)).toMatchObject({expired:0,notificationErrors:0});
  expect(pending).toBe(false);
  expect(attempts).toBe(2);
});
