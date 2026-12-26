// Template-mode depth gate (D-2723/D-2724, 2026-12-22).
// Long-term system: every registry slug declares its business mode,
// route kind and CTA i18n keys; BusinessProfilePage routes by the
// declaration; admin shows the localized mode.
// Deletes guarded here: silent standard fallback for real templates,
// English-only hardcoded mode copy, dead TemplateBehaviorPanel.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const read = (rel) => readFileSync(join(root, rel), 'utf8');

const index = read('src/components/profileTemplates/index.jsx');
const behavior = read('src/components/profileTemplates/templateBehavior.js');
const profilePage = read('src/pages/BusinessProfilePage.jsx');
const admin = read('src/admin/pages/TemplateManagement.jsx');

function registrySlugs() {
  const block = index.slice(index.indexOf('export const TEMPLATE_REGISTRY'));
  return [...block.matchAll(/^\s{2}([a-z_]+):\s+\{ component:/gm)].map((m) => m[1]);
}

function modeBySlug() {
  const block = behavior.slice(
    behavior.indexOf('const MODE_BY_SLUG'),
    behavior.indexOf('export function getTemplateBehavior'),
  );
  return Object.fromEntries(
    [...block.matchAll(/^\s{2}([a-z_]+): '([a-z_]+)',/gm)].map((m) => [m[1], m[2]]),
  );
}

function modes() {
  const block = behavior.slice(behavior.indexOf('const MODES'), behavior.indexOf('// Route kinds'));
  return [...block.matchAll(/^\s{2}([a-z_]+): \{/gm)].map((m) => m[1]);
}

test('every registry slug declares an explicit mode', () => {
  const slugs = registrySlugs();
  assert.equal(slugs.length, 42, 'registry must hold 42 templates');
  const bySlug = modeBySlug();
  const knownModes = new Set(modes());
  for (const slug of slugs) {
    assert.ok(bySlug[slug], `${slug} has no explicit mode`);
    assert.ok(knownModes.has(bySlug[slug]), `${slug} mode ${bySlug[slug]} is not defined`);
  }
  // The new depth modes are actually assigned, not just defined.
  const assigned = new Set(Object.values(bySlug));
  for (const mode of ['field_service', 'event', 'showroom', 'appointment_business', 'continuity_intake', 'professional_intake']) {
    assert.ok(assigned.has(mode), `${mode} is defined but assigned to no slug`);
  }
});

test('every mode declares a completable route kind', () => {
  const kindsBlock = behavior.slice(
    behavior.indexOf('export const TEMPLATE_ROUTE_KINDS'),
    behavior.indexOf('const MODE_BY_SLUG'),
  );
  const kinds = new Set([...kindsBlock.matchAll(/'([a-zA-Z]+)'/g)].map((m) => m[1]));
  const declared = [...behavior.matchAll(/routeKind: '([a-zA-Z]+)'/g)].map((m) => m[1]);
  assert.ok(declared.length >= 13, 'each mode declares a route kind');
  for (const kind of declared) assert.ok(kinds.has(kind), `route kind ${kind} not in TEMPLATE_ROUTE_KINDS`);
  // BusinessProfilePage completes every kind: intake map, postJob, book.
  for (const kind of kinds) {
    if (kind === 'book') continue;
    assert.ok(profilePage.includes(kind), `BusinessProfilePage does not route ${kind}`);
  }
  assert.ok(profilePage.includes('behavior.routeKind'), 'page routes by declaration, not intent if-chain');
  assert.ok(!profilePage.includes("primaryIntent ==="), 'intent if-chain stays deleted');
});

test('mode label and CTA copy exist in all five locales', () => {
  for (const lang of ['en', 'es', 'fr', 'ht', 'ar']) {
    const catalog = JSON.parse(read(`src/locales/${lang}.json`));
    const modeCopy = catalog.templateBehavior?.modes;
    assert.ok(modeCopy, `${lang} missing templateBehavior.modes`);
    for (const mode of modes()) {
      assert.ok(modeCopy[mode]?.label, `${lang} missing label for ${mode}`);
      assert.ok(modeCopy[mode]?.primaryCta, `${lang} missing primaryCta for ${mode}`);
    }
    // Dead panel keys stay deleted.
    assert.equal(catalog.templateBehavior.bestSetup, undefined, `${lang} bestSetup resurrected`);
    assert.equal(catalog.templateBehavior.connectedFeatures, undefined, `${lang} connectedFeatures resurrected`);
  }
});

test('no hardcoded English mode copy or dead panel', () => {
  assert.ok(!existsSync(join(root, 'src/components/profileTemplates/TemplateBehaviorPanel.jsx')), 'panel stays deleted');
  assert.ok(!existsSync(join(root, 'src/components/profileTemplates/TemplateBehaviorPanel.css')), 'panel CSS stays deleted');
  assert.ok(!behavior.includes('primaryCta:'), 'CTA copy lives in i18n, not the behavior table');
  assert.ok(!behavior.includes('headline:'), 'invented headline copy stays deleted');
  assert.ok(profilePage.includes('t(templateBehavior.primaryCtaKey)'), 'profile CTA resolves through i18n');
  assert.ok(admin.includes('getTemplateBehavior'), 'admin shows the mode');
  assert.ok(admin.includes('labelKey'), 'admin mode label resolves through i18n');
});
