'use strict';

// G18R2 LOW batch (2026-12-13 audit): A2 sender_email leak, A3 party
// resolution summary, A4 callback truncation signal, B2 QA review
// history, C-N1 impossible cursor dates, C-N3 guide deleted
// mid-transaction. C-N2 is a client label fix pinned by source check.

const fs = require('fs');
const path = require('path');
const { mockQuery, resetMocks } = require('./setup');

const supportController = require('../controllers/supportController');
const supportCallbackController = require('../controllers/supportCallbackController');
const supportQualityController = require('../controllers/supportQualityController');
const learnerController = require('../controllers/learnerController');
const { presentDisputeRow } = require('../utils/disputeView');
const reviewService = require('../services/access/reviewService');

const USER_ID = '00000000-0000-4000-8000-000000000123';

function resDouble() {
  return {
    statusCode: null,
    payload: null,
    status(code) { this.statusCode = code; return this; },
    json(body) { this.payload = body; return this; },
  };
}

beforeEach(() => {
  resetMocks();
});

describe('G18R2-A2 customer ticket read does not leak admin sender_email', () => {
  test('message select omits sender_email', async () => {
    mockQuery
      .mockResolvedValueOnce({ rows: [{ id: 9, subject: 'Help' }] })
      .mockResolvedValueOnce({ rows: [{ id: 1, sender_name: 'Agent', content: 'Hi', is_from_admin: true }] });
    const res = resDouble();
    await supportController.getMyTicket(
      { params: { ticketId: 9 }, user: { id: USER_ID } },
      res,
      (err) => { throw err; },
    );
    const messageSql = mockQuery.mock.calls[1][0];
    expect(messageSql).not.toContain('sender_email');
    expect(res.payload.messages[0]).not.toHaveProperty('sender_email');
  });
});

describe('G18R2-A4 callback queue truncation is signalled', () => {
  test('listCallbacks returns total and truncated, rows carry no total_count', async () => {
    mockQuery.mockResolvedValueOnce({
      rows: [
        { id: 1, status: 'pending', total_count: '150' },
        { id: 2, status: 'pending', total_count: '150' },
      ],
    });
    const res = resDouble();
    await supportCallbackController.listCallbacks({ query: { status: 'pending' } }, res);
    expect(res.payload.total).toBe(150);
    expect(res.payload.truncated).toBe(true);
    expect(res.payload.callbacks[0]).not.toHaveProperty('total_count');
    expect(mockQuery.mock.calls[0][0]).toContain('COUNT(*) OVER()');
  });

  test('not truncated when total fits', async () => {
    mockQuery.mockResolvedValueOnce({ rows: [{ id: 1, status: 'pending', total_count: '1' }] });
    const res = resDouble();
    await supportCallbackController.listCallbacks({ query: {} }, res);
    expect(res.payload).toMatchObject({ total: 1, truncated: false });
  });
});

describe('G18R2-B2 QA re-review keeps history', () => {
  test('saveReview upserts current verdict and appends history in one transaction', async () => {
    const conversationId = '00000000-0000-4000-8000-000000000999';
    mockQuery.mockImplementation(async (sql) => {
      const text = String(sql);
      if (text.includes('FROM support_conversations sc')) {
        return { rows: [{ id: conversationId, business_id: null, status: 'closed', agent_user_id: null }] };
      }
      if (text.includes('INSERT INTO support_conversation_qa_reviews')) {
        return { rows: [{ id: 'qa-1', conversation_id: conversationId, reviewer_id: USER_ID, score: 80, notes: 'ok' }] };
      }
      return { rows: [] };
    });
    const res = resDouble();
    await supportQualityController.saveReview(
      { params: { conversationId }, body: { score: 80, notes: 'ok' }, user: { id: USER_ID, role: 'admin' } },
      res,
    );
    expect(res.statusCode).toBe(201);
    const sqls = mockQuery.mock.calls.map(([sql]) => String(sql));
    expect(sqls.some((s) => s.includes('INSERT INTO support_conversation_qa_review_history'))).toBe(true);
    const upsertAt = sqls.findIndex((x) => x.includes('INSERT INTO support_conversation_qa_reviews'));
    const historyAt = sqls.findIndex((x) => x.includes('INSERT INTO support_conversation_qa_review_history'));
    expect(historyAt).toBeGreaterThan(upsertAt);
  });
});

describe('G18R2-A3 party resolution summary', () => {
  test('party row keeps resolution_summary and strips private notes', () => {
    const party = presentDisputeRow({
      id: 41,
      admin_notes: 'private',
      resolution_notes: 'private',
      opened_by_email: 'a@example.com',
      resolution_summary: 'We reviewed the photos and refunded the deposit.',
    });
    expect(party.resolution_summary).toContain('refunded the deposit');
    expect(party.admin_notes).toBeUndefined();
    expect(party.resolution_notes).toBeUndefined();
    expect(party.opened_by_email).toBeUndefined();
  });

  test('resolve path writes resolution_summary and admin UI collects it', () => {
    const root = path.resolve(__dirname, '../..');
    const controller = fs.readFileSync(path.join(root, 'server/controllers/disputeAdminController.js'), 'utf8');
    expect(controller).toContain('resolution_summary = $7');
    const ui = fs.readFileSync(path.join(root, 'client/src/admin/pages/DisputeResolve.jsx'), 'utf8');
    expect(ui).toContain('resolution_summary: summary.trim()');
    const detail = fs.readFileSync(path.join(root, 'client/src/pages/disputes/DisputeDetail.jsx'), 'utf8');
    expect(detail).toContain('dispute.resolution_summary');
  });
});

describe('C-N1 priority cursor date validation', () => {
  const { isValidCursorTimestamp } = reviewService._internal;
  test.each([
    '2026-12-13 20:00:00.123456+00',
    '2026-02-28 23:59:59Z',
    '2024-02-29 00:00:00+05:30',
    '2026-12-13T20:00:00',
  ])('accepts real timestamp %s', (value) => {
    expect(isValidCursorTimestamp(value)).toBe(true);
  });
  test.each([
    '2026-13-99 99:99:99',
    '2026-02-30 10:00:00+00',
    '2023-02-29 10:00:00+00',
    '2026-12-13 24:00:00+00',
    '2026-12-13 20:60:00+00',
    '2026-12-13 20:00:60+00',
    '2026-12-13 20:00:00+99',
    'not-a-date',
    42,
    null,
  ])('rejects impossible timestamp %s', (value) => {
    expect(isValidCursorTimestamp(value)).toBe(false);
  });
});

describe('C-N3 guide deleted mid-transaction', () => {
  test('missing prerequisite row at share lock is validation, not FK 500', async () => {
    mockQuery.mockImplementation(async (sql) => {
      const text = String(sql);
      if (text.includes("WHERE status = 'published'")) {
        return { rows: [
          { id: 'guide-a', title: 'A', category: 'x', difficulty: 'beginner', minutes: 5, skills: [], xp: 10 },
          { id: 'guide-b', title: 'B', category: 'x', difficulty: 'beginner', minutes: 5, skills: [], xp: 10 },
        ] };
      }
      if (text.includes('FOR SHARE')) {
        // guide-b was deleted after the published check.
        return { rows: [{ id: 'guide-a', status: 'published' }] };
      }
      return { rows: [] };
    });
    const res = resDouble();
    const next = jest.fn();
    await learnerController.addGuidePrerequisite(
      { params: { id: 'guide-a' }, body: { prerequisite_guide_id: 'guide-b' }, user: { id: USER_ID } },
      res,
      next,
    );
    expect(res.statusCode).toBe(400);
    expect(res.payload.code).toBe('validation_failed');
    const sqls = mockQuery.mock.calls.map(([sql]) => String(sql));
    expect(sqls.some((s) => s.includes('INSERT INTO learn_guide_prerequisites'))).toBe(false);
  });
});

describe('C-N2 tracker truncation label counts filtered rows', () => {
  test('shown uses filtered tracker lists', () => {
    const root = path.resolve(__dirname, '../..');
    const ui = fs.readFileSync(path.join(root, 'client/src/admin/pages/AccessRequestsQueue.jsx'), 'utf8');
    expect(ui).toContain('shown: trackerExceptions.length');
    expect(ui).toContain('shown: trackerStalled.length');
    expect(ui).not.toContain('shown: provTracker.exceptions.length');
    expect(ui).not.toContain('shown: provTracker.stalled.length');
  });
});
