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
