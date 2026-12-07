'use strict';

// Review fixes for the dispute appeal controller:
//  - a non-numeric / out-of-range dispute id is a 404, not a database 500
//  - party authorization runs before any state is revealed
//  - a failing notification after a committed decision does not 500

const { mockQuery, resetMocks } = require('./setup');
const { routeQueries } = require('./helpers/sqlRouter');

jest.mock('../utils/transaction', () => ({
  withTransaction: jest.fn(async (db, fn) => fn({ query: require('./setup').mockQuery })),
}));
jest.mock('../services/disputeNotifications', () => ({
  notifyDisputeParties: jest.fn(),
}));
jest.mock('../services/businessDisputeAccess', () => ({
  isBusinessDisputeParty: jest.fn().mockResolvedValue(false),
}));
jest.mock('../services/auditService', () => ({
  logAdminAction: jest.fn().mockResolvedValue(undefined),
}));
jest.mock('../services/notificationService', () => ({
  sendNotification: jest.fn().mockResolvedValue(undefined),
}));

const { notifyDisputeParties } = require('../services/disputeNotifications');
const { submitAppeal, decideAppeal } = require('../controllers/disputeAppealController');

const REASON = 'The evidence I uploaded was not considered in the decision.';
const UUID = '33333333-3333-4333-8333-333333333333';

function res() {
  const r = { statusCode: 200 };
  r.status = jest.fn((c) => { r.statusCode = c; return r; });
  r.json = jest.fn((b) => { r.body = b; return r; });
  return r;
}
const call = async (fn, req) => {
  const r = res();
  const next = jest.fn();
  await fn(req, r, next);
  return { r, next };
};

beforeEach(() => { resetMocks(); jest.clearAllMocks(); });

describe('submitAppeal', () => {
  test.each(['abc', '1;DROP', '99999999999', '0', '-4'])('rejects dispute id %p as not found without querying', async (id) => {
    const { next } = await call(submitAppeal, { user: { id: 'u1' }, params: { disputeId: id }, body: { reason: REASON } });
    expect(next.mock.calls[0][0]).toMatchObject({ statusCode: 404 });
    expect(mockQuery).not.toHaveBeenCalled();
  });

  test('a non-party gets 403 even when the dispute is not resolved or already has a pending appeal', async () => {
    routeQueries(mockQuery, [
      [/FROM disputes d LEFT JOIN jobs j/, { rows: [{ id: 5, status: 'under_review', client_id: 'c1', assigned_helper_id: 'h1' }] }],
      [/FROM dispute_appeals/, { rows: [{ id: 'a1' }] }],
    ]);
    const { next } = await call(submitAppeal, { user: { id: 'stranger' }, params: { disputeId: '5' }, body: { reason: REASON } });
    expect(next.mock.calls[0][0]).toMatchObject({ statusCode: 403 });
  });

  test('a party still gets the specific not-appealable error', async () => {
    routeQueries(mockQuery, [
      [/FROM disputes d LEFT JOIN jobs j/, { rows: [{ id: 5, status: 'under_review', client_id: 'c1', assigned_helper_id: 'h1' }] }],
    ]);
    const { next } = await call(submitAppeal, { user: { id: 'c1' }, params: { disputeId: '5' }, body: { reason: REASON } });
    expect(next.mock.calls[0][0]).toMatchObject({ statusCode: 409, code: 'dispute_not_appealable' });
  });
});

describe('decideAppeal', () => {
  test('a notification failure after the committed decision still returns the decision', async () => {
    notifyDisputeParties.mockRejectedValueOnce(new Error('smtp down'));
    routeQueries(mockQuery, [
      [/FROM dispute_appeals a JOIN disputes d/, { rows: [{ id: UUID, dispute_id: 5, status: 'pending', dispute_status: 'appeal_pending', resolved_by: 'other' }] }],
      [/UPDATE dispute_appeals/, { rows: [{ id: UUID, status: 'approved' }] }],
    ]);
    const { r } = await call(decideAppeal, {
      user: { id: 'admin1' }, params: { appealId: UUID }, body: { decision: 'approved', note: 'ok' },
    });
    expect(r.statusCode).toBe(200);
    expect(r.body.dispute).toEqual({ id: 5, status: 'under_review' });
  });
});
