'use strict';

// Dec 2 audit batch (C1): the PWA manifest declares POST /post-job/share-target
// as the share target. The service worker normally intercepts it; when the
// worker is absent the POST reaches the server, where the SPA fallback would
// answer a plain-text 404. The server must 303-redirect to the job form with
// ?share_error=unavailable instead (the PostJob page already renders the
// share-error state for that flag).
const path = require('path');
const express = require('express');
const request = require('supertest');
const { createSpaFallback } = require('../middleware/spaFallback');

const clientDist = path.join(__dirname, '../../client/dist');

function buildApp({ withShareTarget }) {
  const app = express();
  if (withShareTarget) {
    app.post('/post-job/share-target', (req, res) => {
      res.set('Cache-Control', 'no-store').redirect(303, '/post-job?share_error=unavailable');
    });
  }
  app.use(createSpaFallback(clientDist));
  return app;
}

describe('POST /post-job/share-target without a service worker', () => {
  test('303-redirects to the job form with the share-error flag', async () => {
    const res = await request(buildApp({ withShareTarget: true }))
      .post('/post-job/share-target')
      .set('Content-Type', 'multipart/form-data; boundary=----test')
      .send('------test--\r\n');
    expect(res.status).toBe(303);
    expect(res.headers.location).toBe('/post-job?share_error=unavailable');
    expect(res.headers['cache-control']).toBe('no-store');
  });

  test('the SPA fallback alone would plain-text 404 the share POST (the bug)', async () => {
    const res = await request(buildApp({ withShareTarget: false }))
      .post('/post-job/share-target')
      .set('Content-Type', 'multipart/form-data; boundary=----test')
      .send('------test--\r\n');
    expect(res.status).toBe(404);
    expect(res.text).toBe('Not found');
  });
});
