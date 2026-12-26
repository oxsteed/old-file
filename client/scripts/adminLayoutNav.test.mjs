import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import {
  GROUP_ORDER,
  isAdminNavItemVisible,
  isNavGroupExpanded,
  itemGrantList,
  mergeNavGroups,
  modifierHotkeyLabel,
  nextOpenGroups,
} from '../src/admin/layouts/adminNavUtils.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => readFileSync(path.join(root, rel), 'utf8');

test('mergeNavGroups merges the same group, keeps regular items first, and follows GROUP_ORDER', () => {
  const merged = mergeNavGroups(
    [
      { group: 'money', items: [{ to: '/admin/payments' }] },
      { group: 'trust', items: [{ to: '/admin/moderation' }] },
    ],
    [
      { group: 'money', items: [{ to: '/admin/super/money' }] },
      { group: 'overview', items: [{ to: '/admin/super' }] },
    ],
  );
  assert.deepEqual(merged.map((entry) => entry.group), ['overview', 'trust', 'money']);
  assert.deepEqual(merged.find((entry) => entry.group === 'money').items.map((item) => item.to), [
    '/admin/payments',
    '/admin/super/money',
  ]);
  assert.ok(GROUP_ORDER.indexOf('overview') < GROUP_ORDER.indexOf('money'));
});

test('mergeNavGroups joins a group that arrives split and puts unknown groups last', () => {
  const merged = mergeNavGroups(
    [
      { group: 'trust', items: [{ to: '/a' }] },
      { group: 'money', items: [{ to: '/b' }] },
      { group: 'trust', items: [{ to: '/c' }] },
      { group: 'custom', items: [{ to: '/z' }] },
    ],
    [],
  );
  assert.deepEqual(merged.map((entry) => entry.group), ['trust', 'money', 'custom']);
  assert.deepEqual(merged[0].items.map((item) => item.to), ['/a', '/c']);
});

test('nextOpenGroups toggles default-open groups and isNavGroupExpanded honors search', () => {
  const collapsed = nextOpenGroups({}, 'money');
  assert.equal(collapsed.money, false);
  assert.equal(isNavGroupExpanded(collapsed, 'money', ''), false);
  assert.equal(isNavGroupExpanded(collapsed, 'money', 'pay'), true);
  const reopened = nextOpenGroups(collapsed, 'money');
  assert.equal(reopened.money, true);
  assert.equal(isNavGroupExpanded(reopened, 'money', ''), true);
  assert.equal(isNavGroupExpanded({}, 'money', ''), true);
});

test('isAdminNavItemVisible honors any-of grants, investigation grants, and super-only entries', () => {
  const invest = { grants: ['review_invest_participation', 'review_invest_close'] };
  const money = { grants: ['manage_financials', 'issue_refunds'] };
  const oneTruth = { investigationGrant: true };
  const franchiseFailures = {};

  assert.equal(isAdminNavItemVisible(invest, { isSuper: false, scopes: [] }), false);
  assert.equal(isAdminNavItemVisible(invest, { isSuper: false, scopes: ['review_invest_close'] }), true);
  assert.equal(isAdminNavItemVisible(invest, { isSuper: true, scopes: [] }), true);

  assert.equal(isAdminNavItemVisible(money, { isSuper: false, scopes: ['issue_refunds'], superSection: true }), true);
  assert.equal(isAdminNavItemVisible(money, { isSuper: false, scopes: ['manage_users'], superSection: true }), false);

  assert.equal(isAdminNavItemVisible(oneTruth, { isSuper: false, hasOneTruthAccess: false }), false);
  assert.equal(isAdminNavItemVisible(oneTruth, { isSuper: false, hasOneTruthAccess: true }), true);
  assert.equal(isAdminNavItemVisible(oneTruth, { isSuper: true, hasOneTruthAccess: false }), true);

  assert.equal(isAdminNavItemVisible(franchiseFailures, { isSuper: false, scopes: ['manage_settings'], superSection: true }), false);
  assert.equal(isAdminNavItemVisible(franchiseFailures, { isSuper: true, superSection: true }), true);
  assert.equal(isAdminNavItemVisible({ grant: 'manage_disputes' }, { isSuper: false, scopes: ['manage_disputes'] }), true);
  assert.deepEqual(itemGrantList(invest), invest.grants);
});

test('modifierHotkeyLabel is platform-aware', () => {
  assert.equal(modifierHotkeyLabel('K', 'MacIntel'), '⌘K');
  assert.equal(modifierHotkeyLabel('K', 'iPhone'), '⌘K');
  assert.equal(modifierHotkeyLabel('K', 'Win32'), 'Ctrl+K');
  assert.equal(modifierHotkeyLabel('K', 'Linux x86_64'), 'Ctrl+K');
  assert.equal(modifierHotkeyLabel('K', ''), 'Ctrl+K');
});

test('AdminLayout does not register a Cmd+K listener; CommandPalette remains the single handler', () => {
  const layout = read('src/admin/layouts/AdminLayout.jsx');
  assert.doesNotMatch(layout, /addEventListener\(\s*['"]keydown['"]/);
  assert.doesNotMatch(layout, /event\.key\.toLowerCase\(\)\s*===\s*['"]k['"]/);
  assert.match(layout, /oxsteed:open-command-palette/);
  assert.match(layout, /modifierHotkeyLabel/);
  assert.match(layout, /adminNav\.collapseGroup/);
  assert.match(layout, /adminNav\.expandGroup/);
  assert.match(layout, /adminNav\.superTag/);
  assert.match(layout, /bg-solid-purple text-on-solid/);

  const palette = read('src/components/CommandPaletteExperience.jsx');
  assert.match(palette, /function usePaletteHotkey/);
  assert.match(palette, /event\.key\.toLowerCase\(\) === 'k'/);
  const app = read('src/admin/AdminApp.jsx');
  const paletteMounts = app.match(/<CommandPalette\b/g) || [];
  assert.equal(paletteMounts.length, 1);
});

test('sidebar includes the previously missing pages and grant-aligned entries', () => {
  const layout = read('src/admin/layouts/AdminLayout.jsx');
  const app = read('src/admin/AdminApp.jsx');
  for (const tabKey of [
    'lenderOversight',
    'disputeList',
    'learnAssessments',
    'learnCohorts',
    'learnCorrections',
    'affiliateQueues',
    'franchiseRoyaltyFailures',
    'oneTruth',
  ]) {
    assert.match(layout, new RegExp(`tabKey: '${tabKey}'`));
  }
  assert.match(layout, /grants: INVEST_REVIEW_GRANTS/);
  assert.match(layout, /grants: LENDER_OVERSIGHT_GRANTS/);
  assert.match(layout, /grants: MONEY_APPROVAL_GRANTS/);
  assert.match(app, /GrantGuard grant=\{adminRoute\('featuredPlacements'\)\.grant\}/);
  // One Truth lives in regular nav so investigation grants can see it.
  const regular = layout.slice(layout.indexOf('export const REGULAR_NAV'), layout.indexOf('export const SUPER_NAV'));
  assert.match(regular, /tabKey: 'oneTruth'[^}]*investigationGrant: true/);
});

test('new admin nav copy exists in en, fr, es, ht, and ar', () => {
  const keys = [
    'disputes',
    'learnAssessments',
    'learnCohorts',
    'learnCorrections',
    'franchiseRoyaltyFailures',
    'superTag',
    'collapseGroup',
    'expandGroup',
    'openCommandPalette',
  ];
  for (const lang of ['en', 'fr', 'es', 'ht', 'ar']) {
    const locale = JSON.parse(read(`src/locales/${lang}.json`));
    for (const key of keys) {
      assert.equal(typeof locale.adminNav[key], 'string', `${lang}.adminNav.${key}`);
    }
    assert.match(locale.adminNav.collapseGroup, /\{\{group\}\}/);
    assert.match(locale.adminNav.expandGroup, /\{\{group\}\}/);
    assert.match(locale.adminNav.openCommandPalette, /\{\{shortcut\}\}/);
  }
});
