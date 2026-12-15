// BO-B3 + BO-A6: the business review queues page must call the admin
// routes server/routes/admin.js mounts (adminApi baseURL is /api with no
// /admin prefix), stay grant-guarded, and ship its strings in all five
// locales. The claim approval leg must keep the two-admin queue wording.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const clientRoot = new URL('..', import.meta.url).pathname;
const repoRoot = path.resolve(clientRoot, '..');
const read = (rel) => fs.readFileSync(path.join(repoRoot, rel), 'utf8');

test('business reviews page calls both admin queue APIs with decision contracts', () => {
  const page = read('client/src/admin/pages/BusinessReviews.jsx');
  assert.match(page, /adminApi\.get\('\/admin\/business-listing-claims'/);
  assert.match(page, /adminApi\.post\(\s*`\/admin\/business-listing-claims\/\$\{claim\.id\}\/decision`/);
  assert.match(page, /adminApi\.get\('\/admin\/business-ownership-transfers'/);
  assert.match(page, /adminApi\.post\(\s*`\/admin\/business-ownership-transfers\/\$\{transfer\.id\}\/decision`/);
  // Reject legs carry the reason field each server contract requires.
  assert.match(page, /\{ decision, \.\.\.\(reason \? \{ reason \} : \{\}\) \}/);
  assert.match(page, /\{ decision, \.\.\.\(reason \? \{ note: reason \} : \{\}\) \}/);
  assert.match(page, /requireReason=\{dialog\?\.decision === 'reject'\}/);
  assert.doesNotMatch(page, /defaultValue/);
  assert.match(page, /dark:/);

  const adminRoutes = read('server/routes/admin.js');
  assert.match(adminRoutes, /router\.get\('\/business-listing-claims', requireAdmin, requirePermission\('manage_operations'\)/);
  assert.match(adminRoutes, /router\.post\('\/business-listing-claims\/:claimId\/decision', requireAdmin, rejectImpersonated, requirePermission\('manage_operations'\)/);
  assert.match(adminRoutes, /router\.get\('\/business-ownership-transfers', requireAdmin, requirePermission\('manage_operations'\)/);
  assert.match(adminRoutes, /router\.post\('\/business-ownership-transfers\/:transferId\/decision', requireAdmin, rejectImpersonated, requirePermission\('manage_operations'\)/);
});

test('business reviews route is in the manifest, AdminApp, SPA allowlist, and nav', () => {
  const manifest = read('client/src/admin/adminRouteManifest.js');
  assert.match(manifest, /businessReviews: defineRoute\('\/admin\/business-reviews', \{ grant: 'manage_operations' \}\)/);

  const app = read('client/src/admin/AdminApp.jsx');
  assert.match(app, /const BusinessReviews = lazyWithRetry\(\(\) => import\('\.\/pages\/BusinessReviews'\)\)/);
  assert.match(app, /<Route path=\{adminRoute\('businessReviews'\)\.relative\} element=\{<GrantGuard grant=\{adminRoute\('businessReviews'\)\.grant\}><BusinessReviews \/><\/GrantGuard>\} \/>/);

  const allowlist = read('server/utils/adminSpaRoutes.js');
  assert.match(allowlist, /'\/admin\/business-reviews',/);

  const layout = read('client/src/admin/layouts/AdminLayout.jsx');
  assert.match(layout, /tabKey: 'businessReviews'.*labelKey: 'adminNav\.businessReviews', grant: adminRoute\('businessReviews'\)\.grant/);
});

test('business reviews strings exist in all five locales with no em dashes', () => {
  const keys = [
    'title', 'subtitle', 'loading', 'approve', 'reject', 'reasonLabel', 'submittedAt',
  ];
  const claimKeys = [
    'title', 'subtitle', 'empty', 'claimLine', 'claimant', 'contactMatch',
    'contactNoMatch', 'evidence', 'approveTitle', 'approveMessage',
    'rejectTitle', 'rejectMessage', 'reasonPlaceholder', 'queuedToast', 'rejectedToast',
  ];
  const transferKeys = [
    'title', 'subtitle', 'empty', 'fromTo', 'acceptedAt', 'expiresAt', 'note',
    'approveTitle', 'approveMessage', 'rejectTitle', 'rejectMessage',
    'reasonPlaceholder', 'approvedToast', 'rejectedToast',
  ];
  for (const locale of ['en', 'es', 'fr', 'ht', 'ar']) {
    const translations = JSON.parse(read(`client/src/locales/${locale}.json`));
    const block = translations.adminBusinessReviews;
    assert.ok(block, `${locale} adminBusinessReviews`);
    for (const key of keys) assert.equal(typeof block[key], 'string', `${locale} ${key}`);
    for (const key of claimKeys) assert.equal(typeof block.claims[key], 'string', `${locale} claims.${key}`);
    for (const key of transferKeys) assert.equal(typeof block.transfers[key], 'string', `${locale} transfers.${key}`);
    for (const rel of ['owner', 'officer', 'authorized_manager']) {
      assert.equal(typeof block.claims.relationship[rel], 'string', `${locale} relationship.${rel}`);
    }
    assert.equal(typeof translations.adminNav.businessReviews, 'string', `${locale} adminNav.businessReviews`);
    assert.ok(!JSON.stringify(block).includes('—'), `${locale} em dash`);
  }
});
