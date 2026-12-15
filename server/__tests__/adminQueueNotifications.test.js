'use strict';
// BO-A6: listing claim submit must notify exactly the admins who can
// decide it (super-admins plus global manage_operations holders), never
// the claimant, and a notification failure must not throw into submit.
const {
  listQueueReviewers,
  notifyListingClaimSubmitted,
  QUEUE_URL,
} = require('../services/businessOwner/adminQueueNotifications');

const admins = [
  { id: 'super-1', role: 'super_admin' },
  { id: 'ops-1', role: 'admin' },
  { id: 'plain-1', role: 'admin' },
  { id: 'claimant-1', role: 'super_admin' },
];
const fakeDb = { query: jest.fn(async () => ({ rows: admins })) };
const hasGrant = jest.fn(async (userId, grant) => grant === 'manage_operations' && userId === 'ops-1');

describe('BO-A6 listing claim admin notification', () => {
  beforeEach(() => jest.clearAllMocks());

  test('reviewers are super-admins plus global manage_operations holders, claimant excluded', async () => {
    const reviewers = await listQueueReviewers({ db: fakeDb, hasGrant, excludeId: 'claimant-1' });
    expect(reviewers).toEqual(['super-1', 'ops-1']);
    expect(hasGrant).toHaveBeenCalledWith('ops-1', 'manage_operations');
    expect(hasGrant).not.toHaveBeenCalledWith('super-1', expect.anything());
  });

  test('submit notice deep-links the review queue with per-reviewer idempotency keys', async () => {
    const send = jest.fn(async () => true);
    const claim = { id: 'claim-9', business_id: 42, claimant_id: 'claimant-1' };
    const result = await notifyListingClaimSubmitted(
      { claim, businessName: 'Acme Tile', listingName: 'Acme Tile LLC' },
      { db: fakeDb, hasGrant, send },
    );
    expect(result).toEqual({ notified: 2, reviewers: 2 });
    expect(send).toHaveBeenCalledTimes(2);
    expect(send).toHaveBeenCalledWith(
      'super-1',
      'business_listing_claim_submitted',
      { claim_id: 'claim-9', business_id: 42, params: { businessName: 'Acme Tile', listingName: 'Acme Tile LLC' } },
      'listing-claim-submitted:claim-9:super-1',
      QUEUE_URL,
    );
    expect(QUEUE_URL).toBe('/admin/business-reviews');
  });

  test('a lookup failure is contained and reports zero notified', async () => {
    const brokenDb = { query: jest.fn(async () => { throw new Error('db down'); }) };
    const send = jest.fn(async () => true);
    await expect(notifyListingClaimSubmitted(
      { claim: { id: 'claim-9', business_id: 42, claimant_id: 'claimant-1' } },
      { db: brokenDb, hasGrant, send },
    )).resolves.toEqual({ notified: 0 });
    expect(send).not.toHaveBeenCalled();
  });

  test('the notification type has a five-language template and a catalog entry', () => {
    const { businessTeamNotifications } = require('../utils/businessTeamNotificationTemplates');
    const entry = businessTeamNotifications.business_listing_claim_submitted;
    for (const part of ['title', 'body']) {
      for (const lang of ['en', 'es', 'fr', 'ht', 'ar']) {
        expect(typeof entry[part][lang]).toBe('string');
        expect(entry[part][lang]).not.toContain('—');
      }
    }
    expect(entry.body.en).toContain('{businessName}');
    const catalog = require('fs').readFileSync(
      require('path').join(__dirname, '..', 'utils', 'notificationTypeCatalog.js'), 'utf8',
    );
    expect(catalog).toContain("{ type: 'business_listing_claim_submitted', group: 'work' }");
  });
});
