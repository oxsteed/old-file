import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

// Email-audit batch C10 (D-1025): sidebar grouped by job function, ticket
// + report detail routes, a real admin 404, a server bulk-ban endpoint, and
// the unused requireAdmin2FA helper deleted. Wiring assertions on the
// client + route source.
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => readFileSync(path.join(root, rel), 'utf8');

test('every sidebar entry carries a group, and the sidebar renders group headers', () => {
  const layout = read('src/admin/layouts/AdminLayout.jsx');
  const entries = layout.match(/\{ group: '[^']+', tabKey: '[^']+'/g) || [];
  // 123: 121 at the approved-calls batch (D-1276..D-1348) plus 1 from the
  // Group 19 batch: serviceAccounts (slice 4, D-1371..D-1377), plus 1 from
  // Page Visibility: pageVisibility (D-1756..D-1764), plus 1 from item 28:
  // countryAccess (D-2104), plus 1 from G5 BO-B3/BO-A6:
  // businessReviews (D-2166), plus 2 from the 2026-12-16 cons/driver
  // batch: oxsteedVerify + oxsteedLogistics (D-2290), plus 1 from Local
  // Economy P1: localEconomy (D-2496), plus 1 from the 2026-12-22
  // Writing Assistant batch: writingAssistant, plus 1 from the promo
  // lifecycle remainder: promoLifecycle (D-2583).
  assert.equal(entries.length, 129);
  const groups = new Set(entries.map((e) => e.match(/group: '([^']+)'/)[1]));
  assert.deepEqual([...groups].sort(), ['growth', 'learn', 'money', 'operations', 'overview', 'people', 'platform', 'support', 'trust', 'work']);
  assert.match(layout, /groupNavItems\(visibleRegularNav\)/);
  assert.match(layout, /groupNavItems\(visibleSuperNav\)/);
  assert.match(layout, /t\(`adminNavGroups\.\$\{group\}`\)/);
  for (const lang of ['en', 'es', 'fr', 'ht', 'ar']) {
    const locale = JSON.parse(read(`src/locales/${lang}.json`));
    for (const group of groups) {
      assert.equal(typeof locale.adminNavGroups[group], 'string', `${lang}.${group}`);
    }
  }
});

test('ticket and report detail routes exist in the manifest, AdminApp, and the SPA allowlist', () => {
  const manifest = read('src/admin/adminRouteManifest.js');
  assert.match(manifest, /supportTicketDetail: defineRoute\('\/admin\/support\/tickets\/:id', \{ grant: 'manage_support' \}\)/);
  assert.match(manifest, /reportDetail: defineRoute\('\/admin\/reviews\/reports\/:id', \{ grant: 'manage_operations' \}\)/);
  const app = read('src/admin/AdminApp.jsx');
  assert.match(app, /adminRoute\('supportTicketDetail'\)\.relative/);
  assert.match(app, /adminRoute\('reportDetail'\)\.relative/);
  assert.match(app, /<SupportTicketDetailPage \/>/);
  assert.match(app, /<ReportDetailPage \/>/);
  assert.match(app, /<Route path="\*" element=\{<AdminNotFound \/>} \/>/);
  assert.doesNotMatch(app, /<Route path="\*" element=\{<Navigate to="\/admin\/dashboard"/);
  const allowlist = read('../server/utils/adminSpaRoutes.js');
  assert.match(allowlist, /'\/admin\/support\/tickets\/:id'/);
  assert.match(allowlist, /'\/admin\/reviews\/reports\/:id'/);
  const tickets = read('src/admin/pages/SupportTickets.jsx');
  assert.match(tickets, /export function TicketDetail/);
  const detail = read('src/admin/pages/SupportTicketDetailPage.jsx');
  assert.match(detail, /TicketDetail/);
  const report = read('src/admin/pages/ReportDetailPage.jsx');
  assert.match(report, /\/admin\/reports\/\$\{id\}/);
  const notFound = read('src/admin/pages/AdminNotFound.jsx');
  assert.match(notFound, /t\('adminNotFound\.title'\)/);
  for (const lang of ['en', 'es', 'fr', 'ht', 'ar']) {
    const locale = JSON.parse(read(`src/locales/${lang}.json`));
    assert.equal(typeof locale.adminNotFound.title, 'string', lang);
    assert.equal(typeof locale.adminReports.viewDetails, 'string', lang);
    assert.equal(typeof locale.adminReports.reviewedBy, 'string', lang);
  }
});

test('bulk ban is one server call with an explicit desired state', () => {
  const routes = read('../server/routes/admin.js');
  assert.match(routes, /router\.post\('\/users\/bulk-ban',\s*requireAdmin, rejectImpersonated, requirePermission\('manage_users'\), strictLimiter, superCtrl\.bulkToggleUserBan\)/);
  const list = read('src/admin/pages/UsersList.jsx');
  assert.match(list, /adminApi\.post\('\/admin\/users\/bulk-ban', \{ userIds: ids, is_active: !suspend, reason: bulkBanReason\.trim\(\) \}\)/);
  assert.doesNotMatch(list, /\/admin\/users\/\$\{id\}\/ban/);
});

test('requireAdmin2FA is deleted', () => {
  assert.equal(existsSync(path.join(root, '../server/middleware/adminAuth2FA.js')), false);
  const ctrl = read('../server/controllers/superAdminController.js');
  assert.match(ctrl, /bulkToggleUserBan/);
});
