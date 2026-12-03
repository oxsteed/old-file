'use strict';

const { mockQuery, resetMocks } = require('./setup');
const { dualWriteToMedia } = require('../controllers/restaurantMediaController');

const client = { query: (...args) => mockQuery(...args) };

beforeEach(() => resetMocks());

describe('restaurant Media federation', () => {
  test('reuses a source post and never duplicates the federated row', async () => {
    mockQuery.mockResolvedValueOnce({ rows: [{ id: 'post-existing' }] });

    const postId = await dualWriteToMedia(client, {
      restaurantId: 42,
      userId: 'customer-poster',
      ownerUserId: 'restaurant-owner',
      caption: 'Already copied',
      dishRows: [],
      restaurantName: 'Noodle House',
      sourceRestaurantMediaId: 'source-1',
      asset: { assetType: 'video_link', provider: 'youtube', externalUrl: 'https://youtu.be/abc' },
    });

    expect(postId).toBe('post-existing');
    expect(mockQuery).toHaveBeenCalledTimes(1);
  });

  test('anchors a new restaurant actor to the restaurant owner', async () => {
    mockQuery
      .mockResolvedValueOnce({ rows: [] }) // source lookup
      .mockResolvedValueOnce({ rows: [{ is_verified: true }] }) // Dec 2 A9: restaurant verification for the actor badge
      .mockResolvedValueOnce({ rows: [] }) // actor lookup
      .mockResolvedValueOnce({ rows: [{ id: 'actor-1' }] }) // actor insert
      .mockResolvedValueOnce({ rows: [{ id: 'post-1' }] }) // post insert
      .mockResolvedValueOnce({ rows: [] }) // asset insert
      .mockResolvedValueOnce({ rows: [] }); // restaurant link

    const postId = await dualWriteToMedia(client, {
      restaurantId: 42,
      userId: 'customer-poster',
      ownerUserId: 'restaurant-owner',
      caption: 'Fresh noodles',
      dishRows: [],
      restaurantName: 'Noodle House',
      sourceRestaurantMediaId: 'source-2',
      asset: { assetType: 'video_link', provider: 'youtube', externalUrl: 'https://youtu.be/abc' },
    });

    expect(postId).toBe('post-1');
    const actorInsert = mockQuery.mock.calls.find(([sql]) => sql.includes('INSERT INTO media_actors'));
    expect(actorInsert[1][0]).toBe('restaurant-owner');
    expect(actorInsert[1][0]).not.toBe('customer-poster');
    // A verified restaurant carries the restaurant badge.
    expect(actorInsert[1][4]).toBe('restaurant');
  });

  test('an unscanned external link is never stamped passed (Dec 2 A8)', async () => {
    mockQuery
      .mockResolvedValueOnce({ rows: [] }) // source lookup
      .mockResolvedValueOnce({ rows: [{ is_verified: true }] }) // Dec 2 A9: restaurant verification for the actor badge
      .mockResolvedValueOnce({ rows: [] }) // actor lookup
      .mockResolvedValueOnce({ rows: [{ id: 'actor-1' }] }) // actor insert
      .mockResolvedValueOnce({ rows: [{ id: 'post-1' }] }) // post insert
      .mockResolvedValueOnce({ rows: [] }) // asset insert
      .mockResolvedValueOnce({ rows: [] }); // restaurant link

    await dualWriteToMedia(client, {
      restaurantId: 42,
      userId: 'customer-poster',
      ownerUserId: 'restaurant-owner',
      caption: 'Fresh noodles',
      dishRows: [],
      restaurantName: 'Noodle House',
      sourceRestaurantMediaId: 'source-4',
      asset: { assetType: 'video_link', provider: 'youtube', externalUrl: 'https://youtu.be/abc' },
    });

    const postInsert = mockQuery.mock.calls.find(([sql]) => sql.includes('INSERT INTO media_posts'));
    // params: actor, body, visibility, processing_status, csam_status, source id
    expect(postInsert[1][4]).toBe('not_required');
    expect(postInsert[1][4]).not.toBe('passed');
  });

  test('an unverified restaurant gets no restaurant badge, and a stale badge is repaired (Dec 2 A9, P3-20)', async () => {
    mockQuery
      .mockResolvedValueOnce({ rows: [] }) // source lookup
      .mockResolvedValueOnce({ rows: [{ is_verified: false }] }) // restaurant NOT verified
      .mockResolvedValueOnce({ rows: [{ id: 'actor-1', owner_user_id: 'restaurant-owner', verified_kind: 'restaurant' }] }) // actor lookup (stale badge)
      .mockResolvedValueOnce({ rows: [] }) // badge repair
      .mockResolvedValueOnce({ rows: [{ id: 'post-1' }] }) // post insert
      .mockResolvedValueOnce({ rows: [] }) // asset insert
      .mockResolvedValueOnce({ rows: [] }); // restaurant link

    await dualWriteToMedia(client, {
      restaurantId: 42,
      userId: 'customer-poster',
      ownerUserId: 'restaurant-owner',
      caption: 'Fresh noodles',
      dishRows: [],
      restaurantName: 'Noodle House',
      sourceRestaurantMediaId: 'source-5',
      asset: { assetType: 'video_link', provider: 'youtube', externalUrl: 'https://youtu.be/abc' },
    });

    const repair = mockQuery.mock.calls.find(([sql]) => sql.includes('UPDATE media_actors SET verified_kind'));
    expect(repair).toBeDefined();
    expect(repair[1]).toEqual(['none', 'actor-1']);
  });

  test('a ready source video federates public immediately with no second screening pass (Dec 2 A9, P3-18)', async () => {
    mockQuery
      .mockResolvedValueOnce({ rows: [] }) // source lookup
      .mockResolvedValueOnce({ rows: [{ is_verified: true }] }) // restaurant verification
      .mockResolvedValueOnce({ rows: [{ processing_status: 'ready', csam_status: 'pass' }] }) // source row: finished
      .mockResolvedValueOnce({ rows: [] }) // actor lookup
      .mockResolvedValueOnce({ rows: [{ id: 'actor-1' }] }) // actor insert
      .mockResolvedValueOnce({ rows: [{ id: 'post-1' }] }) // post insert
      .mockResolvedValueOnce({ rows: [] }) // asset insert
      .mockResolvedValueOnce({ rows: [] }); // restaurant link

    const postId = await dualWriteToMedia(client, {
      restaurantId: 42,
      userId: 'customer-poster',
      ownerUserId: 'restaurant-owner',
      caption: 'Ready video',
      dishRows: [],
      restaurantName: 'Noodle House',
      sourceRestaurantMediaId: 'source-6',
      asset: { assetType: 'video', provider: 'upload', storageKey: 'restaurant-media/videos/abc.mp4' },
    });

    expect(postId).toBe('post-1');
    const postInsert = mockQuery.mock.calls.find(([sql]) => sql.includes('INSERT INTO media_posts'));
    expect(postInsert[1].slice(2, 5)).toEqual(['public', 'ready', 'passed']);
    expect(mockQuery.mock.calls.some(([sql]) => sql.includes('INSERT INTO media_processing_jobs'))).toBe(false);
  });

  test('a quarantined source video federates unlisted and enqueues the Media-side gates (Dec 2 A9, P3-18)', async () => {
    mockQuery
      .mockResolvedValueOnce({ rows: [] }) // source lookup
      .mockResolvedValueOnce({ rows: [{ is_verified: true }] }) // restaurant verification
      .mockResolvedValueOnce({ rows: [{ processing_status: 'quarantine', csam_status: 'pending' }] }) // source row: still processing
      .mockResolvedValueOnce({ rows: [] }) // actor lookup
      .mockResolvedValueOnce({ rows: [{ id: 'actor-1' }] }) // actor insert
      .mockResolvedValueOnce({ rows: [{ id: 'post-1' }] }) // post insert
      .mockResolvedValueOnce({ rows: [] }) // asset insert
      .mockResolvedValueOnce({ rows: [{ id: 'asset-1' }] }) // asset lookup for the jobs insert
      .mockResolvedValueOnce({ rows: [] }) // media_processing_jobs insert
      .mockResolvedValueOnce({ rows: [] }); // restaurant link

    const postId = await dualWriteToMedia(client, {
      restaurantId: 42,
      userId: 'customer-poster',
      ownerUserId: 'restaurant-owner',
      caption: 'Processing video',
      dishRows: [],
      restaurantName: 'Noodle House',
      sourceRestaurantMediaId: 'source-7',
      asset: { assetType: 'video', provider: 'upload', storageKey: 'restaurant-media/videos/abc.mp4' },
    });

    expect(postId).toBe('post-1');
    const postInsert = mockQuery.mock.calls.find(([sql]) => sql.includes('INSERT INTO media_posts'));
    expect(postInsert[1].slice(2, 5)).toEqual(['unlisted', 'quarantine', 'pending']);
    expect(mockQuery.mock.calls.some(([sql]) => sql.includes('INSERT INTO media_processing_jobs'))).toBe(true);
  });

  test('repairs historical actor ownership when the restaurant owner changes', async () => {
    mockQuery
      .mockResolvedValueOnce({ rows: [] }) // source lookup
      .mockResolvedValueOnce({ rows: [{ is_verified: true }] }) // Dec 2 A9: restaurant verification for the actor badge
      .mockResolvedValueOnce({ rows: [{ id: 'actor-1', owner_user_id: 'old-owner', verified_kind: 'restaurant' }] }) // actor lookup
      .mockResolvedValueOnce({ rows: [] }) // ownership repair
      .mockResolvedValueOnce({ rows: [{ id: 'post-2' }] }) // post insert
      .mockResolvedValueOnce({ rows: [] }) // asset insert
      .mockResolvedValueOnce({ rows: [] }); // restaurant link

    await dualWriteToMedia(client, {
      restaurantId: 42,
      userId: 'customer-poster',
      ownerUserId: 'new-owner',
      caption: 'Ownership changed',
      dishRows: [],
      restaurantName: 'Noodle House',
      sourceRestaurantMediaId: 'source-3',
      asset: { assetType: 'video_link', provider: 'youtube', externalUrl: 'https://youtu.be/abc' },
    });

    const repair = mockQuery.mock.calls.find(([sql]) => sql.includes('UPDATE media_actors SET owner_user_id'));
    expect(repair[1]).toEqual(['new-owner', 'actor-1']);
  });
});