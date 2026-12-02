'use strict';

/**
 * Dec 2 audit batch (C9): the A5 work-review release path had no test —
 * neither the controller queueing a `release` as a pending Credit action
 * (202 + pendingAction, nothing released yet), nor the executor that a
 * distinct second admin runs. The generic same-admin refusal lives in
 * the Credit decision path and is already pinned by
 * creditParticipantPhase1.test.js (credit_self_approval_forbidden); this
 * suite pins the A5 wiring around it.
 */

jest.mock('../services/oxsteedCreditPendingActionService', () => ({
  requestPendingAction: jest.fn(),
}));
jest.mock('../services/auditService', () => ({ logAdminAction: jest.fn().mockResolvedValue(undefined) }));

const { mockQuery, resetMocks } = require('./setup');
const { requestPendingAction } = require('../services/oxsteedCreditPendingActionService');
const audit = require('../services/auditService');
const admin = require('../controllers/mediaCreatorWorkAdminController');
const { executeWorkReviewRelease } = require('../services/mediaCreatorWorkReviewService');

const REVIEW_ID = 'review-1';
const SPONSORSHIP_ID = 's-1';
const RESERVATION_ROW = {
  id: 'hold-1',
  account_id: 'acct-1',
  reservation_type: 'hold',
  reference_type: 'media_creator_sponsorship',
  reference_id: SPONSORSHIP_ID,
  amount_cents: 5000,
  status: 'active',
};
const WORK_ROW = {
  id: SPONSORSHIP_ID,
  status: 'delivered',
  credit_transaction_id: null,
  credit_reservation_id: 'hold-1',
  amount_cents: 5000,
};
const REVIEW_ROW = {
  id: REVIEW_ID,
  kind: 'sponsorship',
  reference_id: SPONSORSHIP_ID,
  status: 'open',
  payer_user_id: 'payer',
  creator_user_id: 'creator',
};

function response() {
  return { status: jest.fn().mockReturnThis(), json: jest.fn() };
}

describe('resolveWorkReview release queues instead of releasing (Dec 2 C9, A5)', () => {
  beforeEach(() => {
    resetMocks();
    jest.clearAllMocks();
    requestPendingAction.mockResolvedValue({
      pendingAction: { id: 'pa-1', actionType: 'media_creator_work_release', status: 'pending' },
      replayed: false,
    });
    mockQuery.mockImplementation(async (sql) => {
      const q = String(sql);
      if (q.includes('SELECT kind, reference_id FROM media_creator_work_reviews')) {
        return { rows: [{ kind: 'sponsorship', reference_id: SPONSORSHIP_ID }] };
      }
      if (q.includes('SELECT * FROM media_creator_sponsorships')) return { rows: [WORK_ROW] };
      if (q.includes('SELECT * FROM media_creator_work_reviews')) return { rows: [REVIEW_ROW] };
      if (q.includes('FROM oxsteed_credit_reservations')) return { rows: [RESERVATION_ROW] };
      return { rows: [], rowCount: 0 };
    });
  });

  test('a release decision returns 202 with the pending action and moves no money', async () => {
    const res = response();
    const next = jest.fn();
    await admin.resolveWorkReview(
      {
        user: { id: 'admin-1' },
        params: { reviewId: REVIEW_ID },
        body: { decision: 'release', reason: 'Release agreed.' },
        ip: '127.0.0.1',
        get: () => undefined,
      },
      res,
      next,
    );

    expect(next).not.toHaveBeenCalled();
    expect(res.status).toHaveBeenCalledWith(202);
    expect(res.json).toHaveBeenCalledWith({
      pendingAction: { id: 'pa-1', actionType: 'media_creator_work_release', status: 'pending' },
      replayed: false,
    });
    expect(requestPendingAction).toHaveBeenCalledWith(expect.objectContaining({
      actionType: 'media_creator_work_release',
      requestedBy: 'admin-1',
      payload: { reviewId: REVIEW_ID, reason: 'Release agreed.', amountCents: 5000 },
    }));
    expect(requestPendingAction.mock.calls[0][0].idempotencyKey)
      .toMatch(/^media-creator-work-release:review-1:[0-9a-f]{16}$/);
    // Nothing is released, cancelled, or resolved by the request itself.
    expect(mockQuery.mock.calls.some(([sql]) => String(sql).includes('UPDATE oxsteed_credit_reservations'))).toBe(false);
    expect(mockQuery.mock.calls.some(([sql]) => String(sql).includes("SET status = 'cancelled'"))).toBe(false);
    expect(mockQuery.mock.calls.some(([sql]) => String(sql).includes('UPDATE media_creator_work_reviews'))).toBe(false);
  });

  test('a resolved review cannot queue a second release', async () => {
    mockQuery.mockImplementation(async (sql) => {
      const q = String(sql);
      if (q.includes('SELECT kind, reference_id FROM media_creator_work_reviews')) {
        return { rows: [{ kind: 'sponsorship', reference_id: SPONSORSHIP_ID }] };
      }
      if (q.includes('SELECT * FROM media_creator_sponsorships')) return { rows: [WORK_ROW] };
      if (q.includes('SELECT * FROM media_creator_work_reviews')) {
        return { rows: [{ ...REVIEW_ROW, status: 'released' }] };
      }
      if (q.includes('FROM oxsteed_credit_reservations')) return { rows: [RESERVATION_ROW] };
      return { rows: [], rowCount: 0 };
    });
    const res = response();
    const next = jest.fn();
    await admin.resolveWorkReview(
      {
        user: { id: 'admin-1' },
        params: { reviewId: REVIEW_ID },
        body: { decision: 'release', reason: 'Release agreed.' },
        ip: '127.0.0.1',
        get: () => undefined,
      },
      res,
      next,
    );

    expect(next).toHaveBeenCalledWith(expect.objectContaining({ code: 'media_creator_work_review_conflict' }));
    expect(requestPendingAction).not.toHaveBeenCalled();
  });
});

describe('executeWorkReviewRelease executor (Dec 2 C9, A5)', () => {
  beforeEach(() => jest.clearAllMocks());

  // SQL-routed mock client: deterministic regardless of the Promise.all
  // notification order, unlike a fixed mockResolvedValueOnce queue.
  function mockClient({ work = WORK_ROW, review = REVIEW_ROW, reservation = RESERVATION_ROW } = {}) {
    const client = { query: jest.fn(), release: jest.fn() };
    client.query.mockImplementation(async (sql) => {
      const q = String(sql);
      if (q.includes('SELECT kind, reference_id FROM media_creator_work_reviews')) {
        return { rows: [{ kind: 'sponsorship', reference_id: SPONSORSHIP_ID }] };
      }
      if (q.includes('SELECT * FROM media_creator_sponsorships')) return { rows: [work] };
      if (q.includes('SELECT * FROM media_creator_work_reviews')) return { rows: [review] };
      if (q.includes('FROM oxsteed_credit_reservations') && q.includes('reference_type')) {
        return { rows: reservation ? [reservation] : [] };
      }
      if (q.includes('FROM oxsteed_credit_reservations WHERE id')) {
        return { rows: reservation ? [reservation] : [] };
      }
      if (q.includes('UPDATE oxsteed_credit_accounts')) return { rows: [{ id: 'acct-1' }] };
      if (q.includes("UPDATE oxsteed_credit_reservations")) {
        return { rows: [{ ...RESERVATION_ROW, status: 'released' }] };
      }
      if (q.includes("UPDATE media_creator_sponsorships SET status = 'cancelled'")) return { rows: [] };
      if (q.includes('UPDATE media_creator_work_reviews SET status')) {
        return { rows: [{ ...REVIEW_ROW, status: 'released', decision_reason: 'Release agreed.' }] };
      }
      if (q.includes('FROM users u')) return { rows: [{ preferred_language: 'en' }] };
      if (q.includes('INSERT INTO')) return { rows: [{ id: 'notif-1' }] };
      return { rows: [], rowCount: 0 };
    });
    return client;
  }

  test('the checker releases the reservation, cancels the work, and audits', async () => {
    const client = mockClient();
    const result = await executeWorkReviewRelease({
      client,
      reviewId: REVIEW_ID,
      reason: 'Release agreed.',
      adminId: 'admin-2',
      requestIp: '127.0.0.1',
    });

    expect(result.workReview).toEqual(expect.objectContaining({ status: 'released' }));
    expect(client.query.mock.calls.some(([sql]) => String(sql).includes("UPDATE oxsteed_credit_reservations"))).toBe(true);
    expect(client.query.mock.calls.some(([sql]) => String(sql).includes("UPDATE media_creator_sponsorships SET status = 'cancelled'"))).toBe(true);
    const reviewUpdate = client.query.mock.calls.find(([sql]) => String(sql).includes('UPDATE media_creator_work_reviews SET status'));
    expect(reviewUpdate[1]).toEqual([REVIEW_ID, 'released', 'Release agreed.', 'admin-2']);
    expect(audit.logAdminAction).toHaveBeenCalledWith(expect.objectContaining({
      adminId: 'admin-2',
      action: 'media_creator_work_released',
      client,
      throwOnError: true,
    }));
  });

  test('a reservation that no longer matches the work fails closed', async () => {
    const client = mockClient({ reservation: { ...RESERVATION_ROW, amount_cents: 4000 } });
    await expect(executeWorkReviewRelease({
      client,
      reviewId: REVIEW_ID,
      reason: 'Release agreed.',
      adminId: 'admin-2',
    })).rejects.toMatchObject({ statusCode: 409, code: 'media_creator_reservation_mismatch' });
    expect(client.query.mock.calls.some(([sql]) => String(sql).includes('UPDATE oxsteed_credit_reservations'))).toBe(false);
    expect(client.query.mock.calls.some(([sql]) => String(sql).includes('UPDATE media_creator_work_reviews'))).toBe(false);
  });

  test('an already-released review with the same reason replays without re-applying', async () => {
    const client = mockClient({
      review: { ...REVIEW_ROW, status: 'released', decision_reason: 'Release agreed.' },
    });
    const result = await executeWorkReviewRelease({
      client,
      reviewId: REVIEW_ID,
      reason: 'Release agreed.',
      adminId: 'admin-2',
    });

    expect(result).toEqual(expect.objectContaining({ replayed: true }));
    expect(client.query.mock.calls.some(([sql]) => String(sql).includes('UPDATE '))).toBe(false);
    expect(audit.logAdminAction).not.toHaveBeenCalled();
  });
});
