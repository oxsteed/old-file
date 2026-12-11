'use strict';

// Settings Access consolidation: /settings/access is a non-admin SPA route,
// so direct GET/HEAD loads serve the main shell through the generic SPA
// fallback. There is no settings allowlist to register (adminSpaRoutes is
// admin-only); this pins that contract so the new route cannot 404 on a
// fresh load, and the legacy applications path serves the shell too (the
// client redirect preserves ?apply= / ?request=).
const fs = require('fs');
const os = require('os');
const path = require('path');
const express = require('express');
const request = require('supertest');
const { resetMocks } = require('./setup');
const { createSpaFallback } = require('../middleware/spaFallback');

describe('settings access direct load', () => {
  let dist;
  let app;

  beforeAll(() => {
    dist = fs.mkdtempSync(path.join(os.tmpdir(), 'settings-access-dist-'));
    fs.writeFileSync(path.join(dist, 'index.html'), '<!doctype html><title>OxSteed</title>');
    fs.writeFileSync(path.join(dist, 'admin.html'), '<!doctype html><title>Admin</title>');
  });

  afterAll(() => {
    fs.rmSync(dist, { recursive: true, force: true });
  });

  beforeEach(() => {
    resetMocks();
    app = express();
    app.use(createSpaFallback(dist));
  });

  test('GET /settings/access serves the main shell', async () => {
    const res = await request(app).get('/settings/access').set('Accept', 'text/html');
    expect(res.status).toBe(200);
    expect(res.text).toContain('<title>OxSteed</title>');
  });

  test('GET /settings/applications?request=42 serves the shell for the client redirect', async () => {
    const res = await request(app).get('/settings/applications?request=42').set('Accept', 'text/html');
    expect(res.status).toBe(200);
    expect(res.text).toContain('<title>OxSteed</title>');
  });

  test('HEAD /settings/access serves the shell headers', async () => {
    const res = await request(app).head('/settings/access').set('Accept', 'text/html');
    expect(res.status).toBe(200);
  });
});
