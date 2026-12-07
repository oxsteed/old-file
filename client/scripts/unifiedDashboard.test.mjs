import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { ADMIN_ROUTE_MANIFEST } from '../src/admin/adminRouteManifest.js';
import {
  DASHBOARD_GROUPS,
  GROUP_DETAIL_ROUTES,
  UNMAPPED_ROUTE_KEYS,
  allMappedRouteKeys,
  buildPriorityQueue,
  filterSearchIndex,
  healthFromSources,
  heldFeatures,
} from '../src/admin/lib/unifiedDashboardModel.js';

const root = process.cwd();
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');
const dashboardSource = read('src/admin/pages/UnifiedDashboard.jsx');
const accessSource = read('src/admin/pages/UnifiedDashboardAccess.jsx');
const modelSource = read('src/admin/lib/unifiedDashboardModel.js');

// ── Group map: every manifest route is accounted for (D-1264) ───────────
test('dashboard group map covers every manifest route except the documented exclusions', () => {
  const manifestKeys = Object.keys(ADMIN_ROUTE_MANIFEST);
  const mapped = allMappedRouteKeys();
  const expected = new Set(manifestKeys.filter((key) => !UNMAPPED_ROUTE_KEYS.includes(key)));
  assert.deepEqual([...mapped].sort(), [...expected].sort());
  // Ten groups, in mockup order; every section key exists in the manifest.
  assert.equal(DASHBOARD_GROUPS.length, 10);
  assert.deepEqual(DASHBOARD_GROUPS.map((g) => g.key), [
    'access', 'people', 'businesses', 'jobs', 'money',
    'safety', 'support', 'content', 'growth', 'settings',
  ]);
  for (const group of DASHBOARD_GROUPS) {
    for (const section of group.sections) {
      assert.ok(ADMIN_ROUTE_MANIFEST[section.routeKey], `${section.routeKey} must be a manifest route`);
    }
  }
  for (const key of Object.keys(GROUP_DETAIL_ROUTES)) {
    assert.ok(ADMIN_ROUTE_MANIFEST[key], `${key} must be a manifest route`);
  }
});

// ── Priority queue: severity first, oldest first (mockup 2.2) ───────────
test('priority queue orders by severity then oldest first', () => {
  const items = [
    { id: 'a', severity: 'medium', createdAt: '2026-12-01T00:00:00Z' },
    { id: 'b', severity: 'critical', createdAt: '2026-12-04T00:00:00Z' },
    { id: 'c', severity: 'high', createdAt: '2026-12-03T00:00:00Z' },
    { id: 'd', severity: 'high', createdAt: '2026-12-02T00:00:00Z' },
    { id: 'e', severity: 'high', createdAt: null },
  ];
  assert.deepEqual(buildPriorityQueue(items).map((i) => i.id), ['b', 'd', 'c', 'e', 'a']);
});

// ── Search index: two characters minimum, case-insensitive, capped ──────
test('search filters the index case-insensitively and needs two characters', () => {
  const index = [
    { label: 'Access control', kind: 'Admin section', to: '/admin/unified-dashboard/access' },
    { label: 'Maya Chen', kind: 'Access approval', to: '/admin/unified-dashboard/access' },
    { label: 'Payments', kind: 'Money', to: '/admin/payments' },
  ];
  assert.deepEqual(filterSearchIndex(index, 'a'), []);
  assert.deepEqual(filterSearchIndex(index, 'ACCESS').map((i) => i.label), ['Access control', 'Maya Chen']);
  const big = Array.from({ length: 12 }, (_, i) => ({ label: `Item ${i} access`, kind: 'x', to: '/x' }));
  assert.equal(filterSearchIndex(big, 'access').length, 8);
});

// ── Health strip: real sources only, media has no admin health endpoint ─
test('health strip maps real sources and reports media as unavailable', () => {
  const health = healthFromSources({
    health: { status: 'ok' },
    deep: { checks: { database: { ok: true } } },
    heartbeats: [{ stale: false }],
    overview: {
      sections: {
        integrations: { pendingWebhooks: { count: 0 } },
        observability: { failedWebhooks: { count: 0 }, openIncidents: { count: 0 } },
        payments: { available: true },
      },
    },
  });
  const byKey = Object.fromEntries(health.map((h) => [h.key, h.status]));
  assert.equal(byKey.api, 'ok');
  assert.equal(byKey.database, 'ok');
  assert.equal(byKey.workers, 'ok');
  assert.equal(byKey.webhooks, 'ok');
  assert.equal(byKey.payments, 'ok');
  assert.equal(byKey.media, 'unavailable');
  const delayed = healthFromSources({
    health: { status: 'ok' }, deep: { checks: { database: { ok: true } } }, heartbeats: [],
    overview: { sections: { integrations: { pendingWebhooks: { count: 3 } }, observability: { failedWebhooks: { count: 0 }, openIncidents: { count: 1 } }, payments: { available: true } } },
  });
  assert.equal(Object.fromEntries(delayed.map((h) => [h.key, h.status])).webhooks, 'warn');
  assert.equal(Object.fromEntries(delayed.map((h) => [h.key, h.status])).incidents, 'warn');
});

test('heldFeatures returns only legal-held features', () => {
  const features = [
    { key: 'a', legalHold: { held: true, reason: 'r' } },
    { key: 'b', legalHold: { held: false, reason: null } },
    { key: 'c' },
  ];
  assert.deepEqual(heldFeatures(features).map((f) => f.key), ['a']);
});

// ── Wiring: every Home widget calls a real existing endpoint ────────────
test('home wires each widget to a real existing endpoint', () => {
  for (const endpoint of [
    '/admin/operations/overview',
    '/health',
    '/health/deep',
    '/admin/operations/fleet-worker-heartbeats',
    '/monitoring/incident-summary',
    '/disputes/admin/all',
    '/admin/money-approvals',
    '/admin/reconciliation',
    '/admin/media/flags',
    '/learn/admin/submissions',
    '/admin/audit-log',
    '/admin/signup-provisioning-requests',
    '/admin/search',
    '/admin/businesses',
  ]) {
    assert.ok(dashboardSource.includes(`'${endpoint}'`), `home must fetch ${endpoint}`);
  }
  // Access group consumes the slice 1-4 APIs plus the G-4 provisioning queue (D-1340).
  for (const fn of [
    'fetchAccessFeatures', 'fetchInviteRequests', 'fetchFeatureInvites',
    'createFeatureInvites', 'revokeFeatureInvite', 'fetchIdentitySummary',
    'fetchAccessAudit', 'approveInviteRequest', 'denyInviteRequest',
    'setAccessLevel', 'approveAccessChange', 'rejectAccessChange',
    'setLegalHold', 'proposeLegalHoldClear', 'approveLegalHoldClear', 'rejectLegalHoldClear',
    'adminListProvisioningRequests',
  ]) {
    assert.ok(accessSource.includes(fn), `access group must use ${fn}`);
  }
  // "Not available" is the fallback for metrics with no verified source.
  assert.ok(dashboardSource.includes("t(`${K}.notAvailable`)"), 'home must show Not available, never a fabricated number');
  assert.ok(!dashboardSource.includes('48,210') && !dashboardSource.includes('18,420'), 'no mockup sample figures on the page');
});

// ── G-4 (D-1340): staff/device signup intents in the Access group ──────
test('staff and device signup intents surface in the home queue and the Access group', () => {
  assert.ok(dashboardSource.includes("provisioning-${p.id}"), 'home queue must carry provisioning rows');
  assert.ok(dashboardSource.includes("'/admin/access-requests'"), 'provisioning rows must link to the access requests page');
  assert.ok(dashboardSource.includes("status: 'pending'"), 'home must fetch the pending provisioning queue');
  assert.ok(accessSource.includes('adminListProvisioningRequests'), 'access group must list pending provisioning requests');
  assert.ok(accessSource.includes('provisioning.title'), 'access group must carry the provisioning section');
  assert.ok(accessSource.includes('provisioning.review'), 'provisioning section must link to the access requests page');
});

// ── Same frame: no new-tab links anywhere in the dashboard shell ────────
test('dashboard shell never opens a new tab', () => {
  for (const [name, source] of [['home', dashboardSource], ['access', accessSource]]) {
    assert.doesNotMatch(source, /target="_blank"/, `${name} must not open a new tab`);
    assert.doesNotMatch(source, /window\.open/, `${name} must not open a new tab`);
    assert.doesNotMatch(source, /rel="noopener/, `${name} must not open a new tab`);
  }
  assert.match(dashboardSource, /from 'react-router-dom'/);
  assert.match(accessSource, /from 'react-router-dom'/);
});

// ── Legal-clearance visibility (D-1232/D-1270) ───────────────────────────
test('legal holds are visible on Home and in full in the Access group', () => {
  assert.ok(dashboardSource.includes('legalHoldTitle'), 'home must carry the legal-hold summary');
  assert.ok(dashboardSource.includes('heldFeatures(features)'), 'home must list held features from the real features load');
  assert.ok(accessSource.includes('legalHold.title'), 'access group must carry the full held list');
  assert.ok(accessSource.includes('legalHold.reason'), 'held features must show their hold reason');
  assert.ok(accessSource.includes('heldBlocksGraduation'), 'graduation of a held feature must be blocked in the UI');
  assert.ok(modelSource.includes('legalHold?.held'), 'heldFeatures must read the slice-4 legalHold marker');
});

// ── Minimal Didit visibility + re-verification offer (D-1239/D-1275) ────
test('access queue shows a minimal Didit summary and offers re-verification for granted-but-unverified rows', () => {
  assert.ok(accessSource.includes('didit.minimalVisibility'), 'Didit card must carry the minimal-visibility line');
  for (const forbidden of ['documentNumber', 'nationalId', 'documentImage', 'identity_hash', 'didit_identity_hash', 'mrz', 'MRZ']) {
    assert.doesNotMatch(accessSource, new RegExp(forbidden), `dashboard must never render ${forbidden}`);
  }
  assert.ok(accessSource.includes('has_active_grant'), 'queue must read the slice-5 has_active_grant flag');
  assert.ok(accessSource.includes('reverifyCallout'), 'granted-but-unverified rows must offer re-verification');
  assert.ok(accessSource.includes("`/admin/users/${r.user_id}`"), 're-verification must link in-frame to the user detail page');
  assert.match(accessSource, /fetchIdentitySummary\(userId\)/, 'Didit summary must come from the slice-2 endpoint');
});

// ── i18n: no static-key defaultValue fallbacks in the new pages ─────────
test('new pages use t() with no defaultValue fallback except dynamic keys', () => {
  const fallbacks = [...accessSource.matchAll(/defaultValue/g)].map((m) => m[0]);
  assert.equal(fallbacks.length, 3, 'only the three dynamic-key fallbacks (feature name, invite status, audit action) may use defaultValue');
  assert.equal([...dashboardSource.matchAll(/defaultValue/g)].length, 0);
});

// ── i18n: namespace parity across all five locales, no em dashes ───────
test('unifiedDashboard namespace is complete in all five locales with no em dashes', () => {
  const languages = ['en', 'es', 'fr', 'ht', 'ar'];
  const catalogs = Object.fromEntries(languages.map((lang) => [
    lang, JSON.parse(read(`src/locales/${lang}.json`)),
  ]));
  const leaves = (object, prefix = '') => Object.entries(object).flatMap(([key, value]) => {
    const dotted = prefix ? `${prefix}.${key}` : key;
    return typeof value === 'string' ? [[dotted, value]] : leaves(value, dotted);
  });
  const enKeys = leaves(catalogs.en.unifiedDashboard).map(([k]) => k).sort();
  assert.ok(enKeys.length > 100, 'namespace must cover the dashboard copy');
  for (const lang of languages) {
    assert.deepEqual(leaves(catalogs[lang].unifiedDashboard).map(([k]) => k).sort(), enKeys, lang);
    assert.ok(catalogs[lang].adminNav.unifiedDashboard, `${lang} adminNav.unifiedDashboard`);
    for (const [, value] of leaves(catalogs[lang].unifiedDashboard)) {
      assert.doesNotMatch(value, /—/, `${lang} unifiedDashboard must not use em dashes`);
    }
  }
  // Every static t() key the pages use exists in the en catalog.
  const en = catalogs.en.unifiedDashboard;
  const get = (object, key) => key.split('.').reduce((value, part) => value?.[part], object);
  const staticKeys = new Set();
  for (const [source, base] of [[dashboardSource, ''], [accessSource, 'access.']]) {
    // Only fully-static keys (the template ends right after the key).
    for (const [, key] of source.matchAll(/t\(`\$\{K\}\.([A-Za-z0-9_.]+)`[,})]/g)) staticKeys.add(base + key);
  }
  for (const key of staticKeys) {
    assert.ok(get(en, key) !== undefined, `unifiedDashboard.${key} must exist in en`);
  }
  // Group titles/subtitles/sections are addressed dynamically; check each.
  for (const group of DASHBOARD_GROUPS) {
    assert.ok(get(en, `groups.${group.key}.title`), `groups.${group.key}.title`);
    assert.ok(get(en, `groups.${group.key}.subtitle`), `groups.${group.key}.subtitle`);
    assert.ok(get(en, `groups.${group.key}.openSection`), `groups.${group.key}.openSection`);
    for (const section of group.sections) {
      assert.ok(get(en, section.labelKey.replace('unifiedDashboard.', '')), section.labelKey);
    }
  }
});

// ── Routes: manifest + AdminApp + allowlist + nav, all aligned ──────────
test('dashboard routes are registered in the manifest, AdminApp, allowlist and nav', () => {
  assert.match(read('src/admin/adminRouteManifest.js'), /unifiedDashboard: defineRoute\('\/admin\/unified-dashboard', \{ grant: 'manage_operations' \}\)/);
  assert.match(read('src/admin/adminRouteManifest.js'), /unifiedDashboardGroup: defineRoute\('\/admin\/unified-dashboard\/:group', \{ grant: 'manage_operations' \}\)/);
  const app = read('src/admin/AdminApp.jsx');
  assert.match(app, /path=\{adminRoute\('unifiedDashboard'\)\.relative\}.*<UnifiedDashboard \/>/s);
  assert.match(app, /path=\{adminRoute\('unifiedDashboardGroup'\)\.relative\}.*<UnifiedDashboard \/>/s);
  assert.match(app, /<GrantGuard grant=\{adminRoute\('unifiedDashboard'\)\.grant\}>/);
  const allowlist = read('../server/utils/adminSpaRoutes.js');
  assert.ok(allowlist.includes("'/admin/unified-dashboard',"), 'allowlist must contain the dashboard home');
  assert.ok(allowlist.includes("'/admin/unified-dashboard/:group',"), 'allowlist must contain the group route');
  assert.match(read('src/admin/layouts/AdminLayout.jsx'), /tabKey: 'unifiedDashboard'.*labelKey: 'adminNav\.unifiedDashboard'/);
});

// ── Ctrl+K focuses the dashboard search ─────────────────────────────────
test('dashboard search answers Ctrl+K and searches people, businesses and jobs', () => {
  assert.match(dashboardSource, /event\.key\.toLowerCase\(\) === 'k'/);
  assert.match(dashboardSource, /inputRef\.current\?\.focus\(\)/);
  assert.match(dashboardSource, /types: 'users,jobs'/);
  assert.match(dashboardSource, /search: q/);
});
