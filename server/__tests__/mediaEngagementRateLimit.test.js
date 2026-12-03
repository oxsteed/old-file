'use strict';

// Dec 2 audit batch (C4, P3-17): guest view/share counts key on a hash of
// IP + user-agent, which is trivially rotatable — a new UA mints a new
// count. The hash cannot be hardened server-side without a client device
// id, so the count is bounded by a dedicated limiter instead: it keys by
// verified user id when signed in and by IP otherwise, so rotating the UA
// does not buy a new budget. This test probes the real limiter and pins
// its wiring onto both count endpoints.
jest.mock('../utils/redis', () => null);

const fs = require('fs');
const path = require('path');
const express = require('express');
const request = require('supertest');
const { mediaEngagementLimiter } = require('../middleware/rateLimiter');

function buildApp() {
  const app = express();
  app.set('trust proxy', 1);
  // The real media routes sit behind optionalAuth, which populates req.user
  // for signed-in callers; the limiter reads req.user?.id the same way.
  app.use((req, _res, next) => {
    if (req.headers['x-test-user']) req.user = { id: req.headers['x-test-user'] };
    next();
  });
  app.post('/media/posts/:id/view', mediaEngagementLimiter, (_req, res) => res.json({ ok: true }));
  app.post('/media/posts/:id/share', mediaEngagementLimiter, (_req, res) => res.json({ ok: true }));
  return app;
}

test('one IP gets 60 view/share recordings per 15 minutes, then 429', async () => {
  const app = buildApp();
  const ip = '192.0.2.10';
  for (let i = 0; i < 60; i++) {
    const res = await request(app).post('/media/posts/post-1/view').set('X-Forwarded-For', ip);
    expect(res.status).toBe(200);
  }
  const blocked = await request(app).post('/media/posts/post-1/share').set('X-Forwarded-For', ip);
  expect(blocked.status).toBe(429);
  expect(blocked.body.code).toBe('media_engagement_rate_limited');
  expect(Number(blocked.headers['retry-after'])).toBeGreaterThan(0);
});

test('the budget is per actor: another IP and a signed-in user are unaffected', async () => {
  const app = buildApp();
  const ip = '192.0.2.11';
  for (let i = 0; i < 60; i++) {
    await request(app).post('/media/posts/post-1/view').set('X-Forwarded-For', ip);
  }
  expect((await request(app).post('/media/posts/post-1/view').set('X-Forwarded-For', '192.0.2.12')).status).toBe(200);
  expect((await request(app).post('/media/posts/post-1/view').set('X-Forwarded-For', ip).set('X-Test-User', 'user-1')).status).toBe(200);
});

test('both count routes carry the engagement limiter in routes/media.js', () => {
  const source = fs.readFileSync(path.join(__dirname, '..', 'routes', 'media.js'), 'utf8');
  expect(source).toMatch(/router\.post\('\/posts\/:id\/share', mediaEngagementLimiter, ctrl\.recordShare\)/);
  expect(source).toMatch(/router\.post\('\/posts\/:id\/view', mediaEngagementLimiter, ctrl\.recordView\)/);
});

test('recordUniqueCountedEvent no longer re-increments after 24h', () => {
  const source = fs.readFileSync(path.join(__dirname, '..', 'controllers', 'mediaController.js'), 'utf8');
  const start = source.indexOf('async function recordUniqueCountedEvent');
  expect(start).toBeGreaterThan(-1);
  const body = source.slice(start, source.indexOf('\n}\n', start));
  expect(body).not.toMatch(/INTERVAL '24 hours'/);
  expect(body).not.toMatch(/view_count = view_count \+ 1/);
});
