'use strict';

// Dec 2 audit batch (C3, P3-16): GET /api/admin/media/flags/:id/evidence
// takes a FLAG id, but the post lookup used it as a POST id and 404d unless
// the two UUIDs happened to match. The endpoint now resolves the flag to
// its post_id first, then loads that post's evidence.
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

const mediaAdminCtrl = require('../controllers/mediaAdminController');

function buildApp() {
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => { req.user = { id: 'admin-1' }; next(); });
  app.get('/api/admin/media/flags/:id/evidence', mediaAdminCtrl.getFlagEvidence);
  return app;
}

const evidenceRow = {
  id: 'post-1',
  body: 'flagged post',
  visibility: 'removed',
  moderation_state: 'admin_removed',
  actor: { id: 'actor-1', handle: 'alice', actor_type: 'user' },
  assets: [],
  flags: [{ id: 'flag-1', post_id: 'post-1', reason: 'spam' }],
};

beforeEach(() => {
  resetMocks();
});

test('resolves the flag to its post and returns the post evidence', async () => {
  const seenPostIds = [];
  mockQuery.mockImplementation(async (text, params) => {
    const t = String(text || '');
    if (t.includes('FROM media_post_flags WHERE id')) {
      expect(params).toEqual(['flag-1']);
      return { rows: [{ post_id: 'post-1' }] };
    }
    if (t.includes('FROM media_posts p JOIN')) {
      seenPostIds.push(params[0]);
      return { rows: [evidenceRow] };
    }
    return { rows: [] };
  });
  const res = await request(buildApp()).get('/api/admin/media/flags/flag-1/evidence');
  expect(res.status).toBe(200);
  expect(res.body.evidence.id).toBe('post-1');
  expect(res.body.evidence.flags).toHaveLength(1);
  // The post lookup must use the flag's post_id, never the flag id itself.
  expect(seenPostIds).toEqual(['post-1']);
});

test('unknown flag id is a 404 naming the flag', async () => {
  mockQuery.mockImplementation(async () => ({ rows: [] }));
  const res = await request(buildApp()).get('/api/admin/media/flags/nope/evidence');
  expect(res.status).toBe(404);
  expect(res.body.error).toBe('Flag not found');
});

test('flag whose post is gone is a 404 naming the post', async () => {
  mockQuery.mockImplementation(async (text) => {
    const t = String(text || '');
    if (t.includes('FROM media_post_flags WHERE id')) return { rows: [{ post_id: 'post-1' }] };
    return { rows: [] };
  });
  const res = await request(buildApp()).get('/api/admin/media/flags/flag-1/evidence');
  expect(res.status).toBe(404);
  expect(res.body.error).toBe('Post not found');
});
