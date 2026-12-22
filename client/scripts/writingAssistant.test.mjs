import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');

const SURFACES = [
  ['src/components/messaging/ConversationComposer.jsx', 'messages'],
  ['src/components/businessHub/ProductManagement.jsx', 'listings'],
  ['src/pages/food/RestaurantMenuManager.jsx', 'menus'],
  ['src/components/SupportWidget.jsx', 'support'],
  ['src/pages/LearnModePage.jsx', 'learn'],
  ['src/components/EditProfileTab.jsx', 'profiles'],
  ['src/pages/PostJobPage.jsx', 'jobs'],
];

test('every writing surface uses the one shared component', () => {
  for (const [file, surface] of SURFACES) {
    const source = read(file);
    assert.match(source, /from '[^']*writing\/WritingAssistant'/, file);
    assert.ok(source.includes(`surface="${surface}"`), `${file} surface=${surface}`);
  }
});

test('component honesty: opt-in first, AI hidden when unavailable, no dead upsell', () => {
  const source = read('src/components/writing/WritingAssistant.jsx');
  assert.match(source, /if \(!status\?\.available\) return null/);
  assert.match(source, /status\.optedIn/);
  assert.match(source, /writingAssistant\.privacy/);
  assert.match(source, /aiAvailable && text\.trim\(\)/);
  assert.match(source, /isAvailable\('aiSupport'\)/);
  assert.match(source, /status\.styleGuideEntitled/);
  // No purchase/checkout path is promised from the free surface.
  assert.doesNotMatch(source, /checkout|upgrade|subscribe/i);
});

test('five locales carry the full writing assistant namespace', () => {
  const flatten = (obj, prefix = '', out = []) => {
    for (const [key, value] of Object.entries(obj)) {
      const name = prefix ? `${prefix}.${key}` : key;
      if (value && typeof value === 'object') flatten(value, name, out);
      else out.push(name);
    }
    return out.sort();
  };
  let expected = null;
  for (const locale of ['en', 'es', 'fr', 'ht', 'ar']) {
    const catalog = JSON.parse(read(`src/locales/${locale}.json`));
    assert.ok(catalog.writingAssistant, locale);
    assert.ok(catalog.adminWritingAssistant, locale);
    assert.ok(catalog.adminNav.writingAssistant, locale);
    const keys = [
      ...flatten(catalog.writingAssistant, 'writingAssistant'),
      ...flatten(catalog.adminWritingAssistant, 'adminWritingAssistant'),
    ];
    if (!expected) expected = keys;
    assert.deepEqual(keys, expected, locale);
  }
});

test('admin page is routed, in nav, and in the server SPA allowlist', () => {
  assert.match(read('src/admin/adminRouteManifest.js'),
    /writingAssistant: defineRoute\('\/admin\/writing-assistant', \{ grant: 'manage_operations' \}\)/);
  assert.match(read('src/admin/AdminApp.jsx'), /WritingAssistantAdmin/);
  assert.match(read('src/admin/layouts/AdminLayout.jsx'), /adminNav\.writingAssistant/);
  const spa = fs.readFileSync(
    path.join(root, '../server/utils/adminSpaRoutes.js'), 'utf8');
  assert.ok(spa.includes("'/admin/writing-assistant'"));
  const admin = read('src/admin/pages/WritingAssistantAdmin.jsx');
  assert.match(admin, /\/admin\/writing-assistant/);
  assert.doesNotMatch(admin, /defaultValue/);
});
