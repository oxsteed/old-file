// G18R-A1: the admin callback queue must call /admin/support/callbacks.
// adminApi is the shared client (baseURL /api, no /admin prefix), so a
// bare /support/callbacks call hit the user route and 404/405'd. This
// contract pins both calls to the routes server/routes/admin.js mounts.
// G18R-A6: /support/callbacks is the signed-in my-callbacks page backed
// by GET /support/callbacks/my, so the contacted notice link resolves.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const clientRoot = new URL('..', import.meta.url).pathname;
const repoRoot = path.resolve(clientRoot, '..');
const read = (rel) => fs.readFileSync(path.join(repoRoot, rel), 'utf8');

test('admin callback queue calls the admin routes', () => {
  const page = read('client/src/admin/pages/SupportCallbacks.jsx');
  assert.match(page, /adminApi\.get\('\/admin\/support\/callbacks'/);
  assert.match(page, /adminApi\.patch\(`\/admin\/support\/callbacks\/\$\{callbackId\}`/);
  assert.doesNotMatch(page, /adminApi\.(get|patch)\(\s*[`'"]\/support\/callbacks/);

  const adminRoutes = read('server/routes/admin.js');
  assert.match(adminRoutes, /router\.get\('\/support\/callbacks',\s+requireAdmin, requirePermission\('manage_support'\)/);
  assert.match(adminRoutes, /router\.patch\('\/support\/callbacks\/:id',\s+requireAdmin, rejectImpersonated, requirePermission\('manage_support'\)/);
});

test('my-callbacks page is routed lazy and reads the my endpoint', () => {
  const app = read('client/src/App.jsx');
  assert.match(app, /const MyCallbacksPage = lazyWithRetry\(\(\) => import\('\.\/pages\/MyCallbacksPage'\)\)/);
  assert.match(app, /<Route path="\/support\/callbacks" element=\{<Guarded><ProtectedRoute>/);

  const page = read('client/src/pages/MyCallbacksPage.jsx');
  assert.match(page, /api\.get\('\/support\/callbacks\/my',/);
  assert.match(page, /dark:/);
  assert.match(page, /nextBefore/);
  assert.match(page, /before \? \{before\}/);
  assert.doesNotMatch(page, /defaultValue/);

  const supportRoutes = read('server/routes/support.js');
  assert.match(supportRoutes, /router\.get\('\/callbacks\/my', supportCallbackController\.listMyCallbacks\)/);

  const controller = read('server/controllers/supportCallbackController.js');
  assert.match(controller, /action_url: '\/support\/callbacks'/);
});

test('my-callbacks and appeal-decided strings exist in all five locales', () => {
  const keys = [
    'title', 'subtitle', 'emptyTitle', 'emptyBody', 'loadFailed', 'window',
    'timezone', 'requestedOn', 'contactedOn', 'completedOn',
    'channelPhone', 'channelInApp',
  ];
  for (const locale of ['en', 'es', 'fr', 'ht', 'ar']) {
    const translations = JSON.parse(read(`client/src/locales/${locale}.json`));
    for (const key of keys) {
      assert.equal(typeof translations.myCallbacks?.[key], 'string', `${locale} myCallbacks.${key}`);
      assert.ok(!translations.myCallbacks[key].includes('—'), `${locale} myCallbacks.${key} em dash`);
    }
    for (const status of ['pending', 'contacted', 'completed', 'cancelled']) {
      assert.equal(typeof translations.myCallbacks?.status?.[status], 'string', `${locale} status.${status}`);
    }
    assert.equal(
      typeof translations.disputes?.detail?.appealAlreadyDecided, 'string',
      `${locale} disputes.detail.appealAlreadyDecided`
    );
  }
});

test('dispute detail explains a decided appeal instead of offering the form', () => {
  const page = read('client/src/pages/disputes/DisputeDetail.jsx');
  assert.match(page, /dispute\.appeal_already_decided/);
  assert.match(page, /t\('disputes\.detail\.appealAlreadyDecided'\)/);
});
