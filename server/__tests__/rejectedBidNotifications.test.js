'use strict';

// G4R-A1 (D-2015): losing bidders get a persistent, idempotent-per-bid
// notification on hire and on pre-acceptance cancel.
jest.mock('../services/notificationService', () => ({
  sendNotification: jest.fn().mockResolvedValue({ success: true }),
}));
jest.mock('../db', () => ({ query: jest.fn() }));
jest.mock('../utils/transaction', () => ({ withJobTransaction: jest.fn() }));
jest.mock('../services/auditService', () => ({ logAdminAction: jest.fn() }));
jest.mock('../services/socketService', () => ({ broadcastToUser: jest.fn() }));

const { sendNotification } = require('../services/notificationService');
const { broadcastToUser } = require('../services/socketService');
const { notifyRejectedBidders } = require('../services/rejectedBidNotifications');
const { finalizeJobCancellation } = require('../services/jobCancellationService');
const { tNotif } = require('../utils/i18n');

beforeEach(() => jest.clearAllMocks());

test('hire notifies every rejected bidder once, keyed per bid', async () => {
  const out = await notifyRejectedBidders({
    rejectedBids: [
      { id: 'bid-1', helper_id: 'helper-1' },
      { id: 'bid-2', helper_id: 'helper-2' },
      { id: 'bid-1', helper_id: 'helper-1' },
      { id: null, helper_id: 'helper-3' },
      { id: 'bid-3', helper_id: null },
    ],
    jobId: 'job-1',
    jobTitle: 'Fix the sink',
    reason: 'hire',
  });
  expect(out).toEqual({ attempted: 2, delivered: 2 });
  expect(sendNotification).toHaveBeenCalledTimes(2);
  expect(sendNotification).toHaveBeenCalledWith(expect.objectContaining({
    userId: 'helper-1',
    type: 'bid_not_selected',
    action_url: '/my-bids',
    idempotencyKey: 'bid-rejected:bid-1',
    data: expect.objectContaining({ job_id: 'job-1', bid_id: 'bid-1', reason: 'hire' }),
  }));
});

test('cancel uses the cancelled type with the same per-bid key', async () => {
  await notifyRejectedBidders({
    rejectedBids: [{ id: 'bid-9', helper_id: 'helper-9' }],
    jobId: 'job-9',
    reason: 'cancelled',
  });
  expect(sendNotification).toHaveBeenCalledWith(expect.objectContaining({
    type: 'bid_job_cancelled',
    idempotencyKey: 'bid-rejected:bid-9',
  }));
});

test('one failed send does not block the rest of the fan-out', async () => {
  sendNotification
    .mockRejectedValueOnce(new Error('push down'))
    .mockResolvedValueOnce({ success: true });
  const out = await notifyRejectedBidders({
    rejectedBids: [
      { id: 'bid-1', helper_id: 'helper-1' },
      { id: 'bid-2', helper_id: 'helper-2' },
    ],
    jobId: 'job-1',
    reason: 'hire',
  });
  expect(out).toEqual({ attempted: 2, delivered: 1 });
});

test('pre-acceptance cancel finalize nudges and persistently notifies bidders', async () => {
  await finalizeJobCancellation({
    type: 'pre_acceptance',
    job: { id: 'job-1', title: 'Fix the sink' },
    rejectedBids: [{ id: 'bid-1', helper_id: 'helper-1' }],
  });
  expect(broadcastToUser).toHaveBeenCalledWith('helper-1', 'bid:updated', {
    bidId: 'bid-1', jobId: 'job-1', status: 'rejected',
  });
  expect(sendNotification).toHaveBeenCalledWith(expect.objectContaining({
    userId: 'helper-1',
    type: 'bid_job_cancelled',
    idempotencyKey: 'bid-rejected:bid-1',
  }));
});

test('both types have localized copy in all five locales', () => {
  for (const type of ['bid_not_selected', 'bid_job_cancelled']) {
    for (const lang of ['en', 'es', 'fr', 'ht', 'ar']) {
      const { title, body } = tNotif(type, lang);
      expect(title.length).toBeGreaterThan(0);
      expect(body.length).toBeGreaterThan(0);
      expect(title).not.toContain('—');
      expect(body).not.toContain('—');
    }
  }
});
