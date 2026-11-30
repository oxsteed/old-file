'use strict';

// G4-20 (D-941, D-964): the grow-into-ownership slice (196-200) was built
// on 2026-11-23 — service, routes, client components, wizard handoff,
// and a route-level DB test — but server/index.js never mounted the
// helperWork router, so every /helpers/me/* endpoint 404d in production
// and both components rendered nothing. This test pins the production
// mount the same way apiVersion.test.js pins /api/version: from the
// server/index.js source, because the route-level test mounts the router
// manually and cannot catch a missing production mount.
//
// The order is load-bearing: helpers.js has GET /:id/status, which would
// swallow GET /api/helpers/me/business-transition as id='me' if /api/helpers
// were mounted first. /api/helpers/me must come first.
const fs = require('fs');
const path = require('path');

describe('helper work router mount (grow into ownership, 196-200)', () => {
  test('server/index.js mounts helperWork at /api/helpers/me before /api/helpers', () => {
    const source = fs.readFileSync(path.join(__dirname, '..', 'index.js'), 'utf8');
    expect(source).toMatch(/require\('\.\/routes\/helperWork'\)/);
    const mount = source.indexOf("app.use('/api/helpers/me'");
    expect(mount).toBeGreaterThan(-1);
    expect(source.slice(mount)).toMatch(/helperWorkRoutes/);
    const helpersMount = source.indexOf("app.use('/api/helpers'");
    expect(helpersMount).toBeGreaterThan(-1);
    expect(mount).toBeLessThan(helpersMount);
  });

  test('helperWork.js still carries the five business-transition routes', () => {
    const source = fs.readFileSync(path.join(__dirname, '..', 'routes', 'helperWork.js'), 'utf8');
    expect(source).toMatch(/router\.get\('\/business-transition'/);
    expect(source).toMatch(/router\.post\('\/business-transition\/records\/:businessId'/);
    expect(source).toMatch(/router\.get\('\/business-transition\/records\/:businessId'/);
    expect(source).toMatch(/router\.delete\('\/business-transition\/records\/:businessId'/);
    expect(source).toMatch(/router\.post\('\/business-transition\/records\/:businessId\/dismiss-intro'/);
  });

  // G4-21 (D-942): endorsements ride the same mount — the client calls
  // them under /helpers/me/endorsements, so the mount test pins them
  // too rather than letting a future unmount silently break item 194.
  test('helperWork.js still carries the four endorsement routes', () => {
    const source = fs.readFileSync(path.join(__dirname, '..', 'routes', 'helperWork.js'), 'utf8');
    expect(source).toMatch(/router\.get\('\/endorsements'/);
    expect(source).toMatch(/router\.get\('\/endorsements\/jobs\/:jobId'/);
    expect(source).toMatch(/router\.post\('\/endorsements\/jobs\/:jobId'/);
    expect(source).toMatch(/router\.delete\('\/endorsements\/:id'/);
  });

  // G4-33 (D-943): the per-helper travel gap is set through the capacity
  // routes on the same mount; pin them so a future unmount cannot
  // silently take the travel setting away from helpers.
  test('helperWork.js still carries the capacity routes', () => {
    const source = fs.readFileSync(path.join(__dirname, '..', 'routes', 'helperWork.js'), 'utf8');
    expect(source).toMatch(/router\.get\('\/capacity'/);
    expect(source).toMatch(/router\.put\('\/capacity'/);
  });
});
