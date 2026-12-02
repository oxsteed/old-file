'use strict';

/**
 * ADM-028: media flag removal (incl. DMCA) was one-click with no confirmation
 * and no restore path — restorePost refused dmca_removed outright.
 *
 * Dec 2 audit batch (B12, P2-14): restore is now a two-admin oversight
 * action. restorePost only REQUESTS the restore and queues a
 * `media_post_restore` pending action; a second, distinct admin applies it
 * from the approvals queue (see mediaPostRestore.test.js for the executor).
 * A DMCA restore additionally requires the counter-notice reference to
 * match a counter-notice recorded for the post in media_counter_notices —
 * any unrecorded string fails closed instead of lifting a legal takedown.
 * - restorePost still 400s on a DMCA restore without a counter-notice ref,
 *   and still 409s on safety_blocked / csam-flagged posts (pre-checks run
 *   at request time; the executor re-checks at decision time).
 */

const { mockQuery, resetMocks } = require('./setup');
const express = require('express');
const request = require('supertest');

jest.mock('../middleware/adminAuth', () => ({
  requireAdmin: (req, _res, next) => { req.user = { id: 'admin-1' }; next(); },
  requirePermission: () => (_req, _res, next) => next(),
}));
jest.mock('../services/auditService', () => ({
  logAdminAction: jest.fn().mockResolvedValue({}),
}));
jest.mock('../services/mediaSafetyPolicy', () => ({
  postVerdictAllowed: jest.fn(() => true),
  assetReady: jest.fn(() => true),
}));
jest.mock('../services/oxsteedCreditPendingActionService', () => ({
  requestPendingAction: jest.fn().mockResolvedValue({ executed: false, pendingAction: { id: 'pa-1' }, replayed: false }),
}));

const mediaAdminCtrl = require('../controllers/mediaAdminController');
const { requestPendingAction } = require('../services/oxsteedCreditPendingActionService');

function buildApp() {
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => { req.user = { id: 'admin-1' }; next(); });
  app.post('/api/admin/media/posts/:id/restore', mediaAdminCtrl.restorePost);
  return app;
}
const app = buildApp();

function mockPostRow(overrides = {}) {
  return {
    id: 'post-1',
    visibility: 'removed',
    moderation_state: 'admin_removed',
    moderation_updated_by: 'admin-0',
    csam_status: 'passed',
    processing_status: 'ready',
    current_actor_verified: true,
    actor_type: 'creator',
    ...overrides,
  };
}

function mockRestoreDb(postOverrides = {}, recordedRefs = []) {
  mockQuery.mockImplementation(async (text, params) => {
    const t = String(text || '');
    if (t.includes('FROM media_posts p JOIN media_actors a')) {
      return { rows: [mockPostRow(postOverrides)], rowCount: 1 };
    }
    if (t.includes('FROM media_counter_notices')) {
      const ref = params?.[1];
      return { rows: recordedRefs.includes(ref) ? [{ id: 'notice-1' }] : [], rowCount: recordedRefs.includes(ref) ? 1 : 0 };
    }
    if (t.includes('FROM media_post_assets WHERE post_id')) {
      return { rows: [], rowCount: 0 };
    }
    return { rows: [], rowCount: 0 };
  });
}

beforeEach(() => {
  resetMocks();
  jest.clearAllMocks();
  requestPendingAction.mockResolvedValue({ executed: false, pendingAction: { id: 'pa-1' }, replayed: false });
});

test('admin_removed restore request queues a second-admin approval (202)', async () => {
  mockRestoreDb({ moderation_state: 'admin_removed' });
  const res = await request(app).post('/api/admin/media/posts/post-1/restore').send({ reason: 'Takedown was a mistake' });
  expect(res.status).toBe(202);
  expect(res.body.pendingAction).toEqual({ id: 'pa-1' });
  expect(requestPendingAction).toHaveBeenCalledWith(expect.objectContaining({
    actionType: 'media_post_restore',
    requestedBy: 'admin-1',
    payload: expect.objectContaining({
      postId: 'post-1', reason: 'Takedown was a mistake',
      requesterUserId: 'admin-1', removedBy: 'admin-0', moderationState: 'admin_removed',
    }),
  }));
  // Nothing is applied at request time: no post update, no audit yet.
  expect(mockQuery.mock.calls.some(([text]) => String(text).includes('UPDATE media_posts'))).toBe(false);
});

test('dmca_removed restore with a RECORDED counter-notice reference queues (202)', async () => {
  mockRestoreDb({ moderation_state: 'dmca_removed' }, ['CN-2026-10-14-001']);
  const res = await request(app)
    .post('/api/admin/media/posts/post-1/restore')
    .send({ reason: 'Counter-notice received and verified', counterNoticeRef: 'CN-2026-10-14-001' });
  expect(res.status).toBe(202);
  expect(requestPendingAction).toHaveBeenCalledWith(expect.objectContaining({
    payload: expect.objectContaining({ counterNoticeRef: 'CN-2026-10-14-001' }),
  }));
});

test('dmca_removed restore with an UNRECORDED reference is rejected (400)', async () => {
  mockRestoreDb({ moderation_state: 'dmca_removed' }, ['CN-2026-10-14-001']);
  const res = await request(app)
    .post('/api/admin/media/posts/post-1/restore')
    .send({ reason: 'Looks fine to me', counterNoticeRef: 'CN-2026-99-999' });
  expect(res.status).toBe(400);
  expect(res.body.code).toBe('media_restore_dmca_ref_unknown');
  expect(requestPendingAction).not.toHaveBeenCalled();
});

test('dmca_removed post without a counter-notice reference is rejected (400)', async () => {
  mockRestoreDb({ moderation_state: 'dmca_removed' });
  const res = await request(app)
    .post('/api/admin/media/posts/post-1/restore')
    .send({ reason: 'Looks fine to me' });
  expect(res.status).toBe(400);
  expect(res.body.code).toBe('media_restore_dmca_ref_required');
  expect(requestPendingAction).not.toHaveBeenCalled();
});

test('dmca_removed post with a too-short counter-notice reference is rejected (400)', async () => {
  mockRestoreDb({ moderation_state: 'dmca_removed' });
  const res = await request(app)
    .post('/api/admin/media/posts/post-1/restore')
    .send({ reason: 'Looks fine to me', counterNoticeRef: 'abc' });
  expect(res.status).toBe(400);
  expect(res.body.code).toBe('media_restore_dmca_ref_required');
});

test('safety_blocked post still cannot be restored (409)', async () => {
  mockRestoreDb({ moderation_state: 'safety_blocked' });
  const res = await request(app)
    .post('/api/admin/media/posts/post-1/restore')
    .send({ reason: 'Admin override attempt', counterNoticeRef: 'CN-2026-10-14-001' });
  expect(res.status).toBe(409);
  expect(res.body.code).toBe('media_restore_safety_blocked');
  expect(requestPendingAction).not.toHaveBeenCalled();
});

test('csam-flagged post still cannot be restored (409)', async () => {
  mockRestoreDb({ moderation_state: 'admin_removed', csam_status: 'flagged' });
  const res = await request(app)
    .post('/api/admin/media/posts/post-1/restore')
    .send({ reason: 'Admin override attempt' });
  expect(res.status).toBe(409);
  expect(res.body.code).toBe('media_restore_safety_blocked');
  expect(requestPendingAction).not.toHaveBeenCalled();
});

test('an already-public post cannot be restore-queued (409)', async () => {
  mockRestoreDb({ moderation_state: 'clear', visibility: 'public' });
  const res = await request(app)
    .post('/api/admin/media/posts/post-1/restore')
    .send({ reason: 'Nothing to restore' });
  expect(res.status).toBe(409);
  expect(res.body.code).toBe('media_restore_not_removed');
  expect(requestPendingAction).not.toHaveBeenCalled();
});

describe('counter-notice recording (Dec 2 B12)', () => {
  function buildCounterApp() {
    const counterApp = express();
    counterApp.use(express.json());
    counterApp.use((req, _res, next) => { req.user = { id: 'admin-1' }; next(); });
    counterApp.post('/api/admin/media/posts/:id/counter-notices', mediaAdminCtrl.recordCounterNotice);
    counterApp.get('/api/admin/media/posts/:id/counter-notices', mediaAdminCtrl.listCounterNotices);
    return counterApp;
  }

  test('records a counter-notice and lists it back', async () => {
    const counterApp = buildCounterApp();
    mockQuery.mockImplementation(async (text) => {
      const t = String(text || '');
      if (t.includes('FROM media_posts WHERE id')) return { rows: [{ id: 'post-1', moderation_state: 'dmca_removed' }] };
      if (t.includes('INSERT INTO media_counter_notices')) {
        return { rows: [{ id: 'notice-1', post_id: 'post-1', reference: 'CN-2026-10-14-001', statement: 'I own this.', recorded_by: 'admin-1', recorded_at: new Date().toISOString() }] };
      }
      if (t.includes('FROM media_counter_notices n')) {
        return { rows: [{ id: 'notice-1', post_id: 'post-1', reference: 'CN-2026-10-14-001', statement: 'I own this.', recorded_by: 'admin-1', recorded_at: new Date().toISOString(), recorded_by_name: 'Admin One' }] };
      }
      return { rows: [] };
    });
    const recorded = await request(counterApp)
      .post('/api/admin/media/posts/post-1/counter-notices')
      .send({ reference: 'CN-2026-10-14-001', statement: 'I own this.' });
    expect(recorded.status).toBe(201);
    expect(recorded.body.notice.reference).toBe('CN-2026-10-14-001');
    const listed = await request(counterApp).get('/api/admin/media/posts/post-1/counter-notices');
    expect(listed.status).toBe(200);
    expect(listed.body.notices).toHaveLength(1);
    expect(listed.body.notices[0].recorded_by_name).toBe('Admin One');
  });

  test('a duplicate reference for the same post is rejected (409)', async () => {
    const counterApp = buildCounterApp();
    mockQuery.mockImplementation(async (text) => {
      const t = String(text || '');
      if (t.includes('FROM media_posts WHERE id')) return { rows: [{ id: 'post-1', moderation_state: 'dmca_removed' }] };
      if (t.includes('INSERT INTO media_counter_notices')) return { rows: [] }; // ON CONFLICT DO NOTHING
      return { rows: [] };
    });
    const res = await request(counterApp)
      .post('/api/admin/media/posts/post-1/counter-notices')
      .send({ reference: 'CN-2026-10-14-001' });
    expect(res.status).toBe(409);
    expect(res.body.code).toBe('media_counter_notice_duplicate');
  });

  test('recording against a missing post is a 404', async () => {
    const counterApp = buildCounterApp();
    mockQuery.mockImplementation(async () => ({ rows: [] }));
    const res = await request(counterApp)
      .post('/api/admin/media/posts/post-1/counter-notices')
      .send({ reference: 'CN-2026-10-14-001' });
    expect(res.status).toBe(404);
  });
});
